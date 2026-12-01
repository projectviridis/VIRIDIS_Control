/** Procedurální textury a shadery bazénu (bez souborů: aplikace je offline a scéna musí být levná). */
import {
  CanvasTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  MeshLambertMaterial,
  OrthographicCamera,
  PlaneGeometry,
  RepeatWrapping,
  Scene,
  ShaderMaterial,
  SRGBColorSpace,
  UniformsLib,
  UniformsUtils,
  WebGLRenderTarget,
  type Texture,
  type WebGLRenderer,
} from 'three';

/** Barva vody (mlha i pozadí): značková tyrkysová, viditelnost ~8–10 m. */
export const WATER_COLOR = '#0e6670';
export const FOG_DENSITY = 0.19;

/** Strana dlaždicové textury [m] (8 × 8 dlaždic po 0,25 m). */
export const TILE_TEXTURE_M = 2;

function seeded(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 0xffffffff;
  };
}

/** Světle modré dlaždice 0,25 m s tmavší spárou a drobným kolísáním odstínu. */
export function makeTileTexture(maxAnisotropy = 4): Texture {
  const size = 1024;
  const tiles = 8;
  const px = size / tiles;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rnd = seeded(7);
  ctx.fillStyle = '#22627a';
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < tiles; i++) {
    for (let j = 0; j < tiles; j++) {
      const l = 54 + (rnd() - 0.5) * 5;
      ctx.fillStyle = `hsl(${192 + (rnd() - 0.5) * 4} ${56 + (rnd() - 0.5) * 6}% ${l}%)`;
      ctx.fillRect(i * px + 2, j * px + 2, px - 4, px - 4);
      // jemný přechod: tmavší spodní hrana dlaždice
      const g = ctx.createLinearGradient(0, j * px, 0, (j + 1) * px);
      g.addColorStop(0, 'rgba(255,255,255,0.06)');
      g.addColorStop(1, 'rgba(0,30,60,0.08)');
      ctx.fillStyle = g;
      ctx.fillRect(i * px + 2, j * px + 2, px - 4, px - 4);
    }
  }
  const tex = new CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = RepeatWrapping;
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

const CAUSTIC_GLSL = /* glsl */ `
  // Tileable Water Caustic (Dave Hoskins, MdlXz8) – upraveno
  float caustic(vec2 uv, float time) {
    vec2 p = mod(uv * 6.28318530718, 6.28318530718) - 250.0;
    vec2 i = p;
    float c = 1.0;
    float inten = 0.005;
    for (int n = 0; n < 5; n++) {
      float t = time * (1.0 - (3.5 / float(n + 1)));
      i = p + vec2(cos(t - i.x) + sin(t + i.y), sin(t - i.y) + cos(t + i.x));
      c += 1.0 / length(vec2(p.x / (sin(i.x + t) / inten), p.y / (cos(i.y + t) / inten)));
    }
    c /= 5.0;
    c = 1.17 - pow(c, 1.4);
    return pow(abs(c), 8.0);
  }
`;

const VERT = /* glsl */ `
  #include <fog_pars_vertex>
  varying vec3 vWorld;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorld = wp.xyz;
    vec4 mvPosition = viewMatrix * wp;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;

/**
 * Kaustiky se počítají jednou za snímek do malé dlaždicové textury (256²), ne v každém pixelu podlahy
 * a hladiny (na integrované grafice to stálo čtvrtinu snímků). Podlaha i hladina ji jen vzorkují.
 */
export interface CausticField {
  texture: Texture;
  /** Přepočítá texturu pro daný čas [s]. */
  update(gl: WebGLRenderer, time: number): void;
  dispose(): void;
}

export function makeCausticField(size = 256): CausticField {
  const target = new WebGLRenderTarget(size, size, { wrapS: RepeatWrapping, wrapT: RepeatWrapping, depthBuffer: false, generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter });
  const material = new ShaderMaterial({
    uniforms: { uTime: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;
      ${CAUSTIC_GLSL}
      void main() {
        float c = caustic(vUv, uTime);
        gl_FragColor = vec4(c, c, c, 1.0);
      }
    `,
    depthTest: false,
    depthWrite: false,
  });
  const scene = new Scene();
  const quad = new Mesh(new PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  scene.add(quad);
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  return {
    texture: target.texture,
    update(gl, time) {
      material.uniforms.uTime.value = time;
      const prev = gl.getRenderTarget();
      gl.setRenderTarget(target);
      gl.render(scene, camera);
      gl.setRenderTarget(prev);
    },
    dispose() {
      target.dispose();
      material.dispose();
      quad.geometry.dispose();
    },
  };
}

/**
 * Kaustiky na dně jako emise v materiálu podlahy (žádná další průhledná vrstva přes celé dno:
 * ta stála zhruba čtvrtinu snímků). Vrací uniform síly, kterou jde měnit za běhu.
 */
export function addCaustics(mat: MeshLambertMaterial, field: Texture): { value: number } {
  const strength = { value: 0.4 };
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uField = { value: field };
    shader.uniforms.uStrength = strength;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCausticPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCausticPos = (modelMatrix * vec4(position, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCausticPos;\nuniform sampler2D uField;\nuniform float uStrength;')
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(0.62, 0.91, 1.0) * texture2D(uField, vCausticPos.xz * 0.42).r * uStrength;',
      );
  };
  return strength;
}

/** Hladina při pohledu zespodu: světlá, s hrou světla (stejné kaustiky), do dálky splývá s mlhou. */
export function makeSurfaceMaterial(field: Texture): ShaderMaterial {
  // textura render targetu se přes `merge` klonovat nedá, přiřadí se až potom
  const uniforms = UniformsUtils.merge([UniformsLib.fog, { uTime: { value: 0 } }]);
  uniforms.uField = { value: field };
  return new ShaderMaterial({
    uniforms,
    vertexShader: VERT,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform sampler2D uField;
      varying vec3 vWorld;
      #include <fog_pars_fragment>
      void main() {
        float ripple = texture2D(uField, vWorld.xz * 0.28 + vec2(uTime * 0.01, 0.0)).r;
        float soft = 0.5 + 0.5 * sin(vWorld.x * 0.9 + uTime * 0.6) * sin(vWorld.z * 0.7 - uTime * 0.45);
        vec3 col = mix(vec3(0.08, 0.46, 0.50), vec3(0.34, 0.86, 0.82), 0.55 * soft + 0.45 * clamp(ripple * 1.4, 0.0, 1.0));
        gl_FragColor = vec4(col, 1.0);
        #include <fog_fragment>
        #include <colorspace_fragment>
      }
    `,
    fog: true,
  });
}

/** Zákal ve vodě: body kolem kamery, které se při pohybu posouvají (dává pocit rychlosti a hloubky). */
export function makeParticleMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { uCam: { value: [0, 0, 0] }, uBox: { value: 9 }, uScale: { value: 300 } },
    vertexShader: /* glsl */ `
      uniform vec3 uCam;
      uniform float uBox;
      uniform float uScale;
      attribute vec3 aSeed;
      attribute float aSize;
      varying float vAlpha;
      void main() {
        vec3 p = mod(aSeed * uBox - uCam + uBox * 0.5, vec3(uBox)) - uBox * 0.5 + uCam;
        vec4 mv = viewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float d = -mv.z;
        gl_PointSize = clamp(aSize * uScale / max(d, 0.05), 1.0, 7.0);
        vAlpha = smoothstep(uBox * 0.5, uBox * 0.15, d) * smoothstep(0.1, 0.5, d);
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vAlpha;
      void main() {
        float r = length(gl_PointCoord - 0.5) * 2.0;
        if (r > 1.0) discard;
        gl_FragColor = vec4(0.85, 1.0, 0.97, 0.38 * vAlpha * (1.0 - r * r));
      }
    `,
    transparent: true,
    depthWrite: false,
  });
}
