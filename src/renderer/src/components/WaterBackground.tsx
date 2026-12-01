import { useEffect, useRef } from 'react';
import { lightStrength, waterColor } from '@shared/water';
import { useCamera } from '../store/camera';
import { useSession } from '../store/session';

const PARTICLES = 60;

interface Particle {
  x: number;
  y: number;
  r: number;
  speed: number;
  alpha: number;
  phase: number;
}

/** „Mořský sníh“: ~60 částic, které se posouvají podle svislé rychlosti ponorky (klesání = částice stoupají). */
function MarineSnow() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    let w = 0;
    let h = 0;
    const resize = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      w = canvas.clientWidth;
      h = canvas.clientHeight;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    const particles: Particle[] = Array.from({ length: PARTICLES }, () => ({
      x: Math.random(),
      y: Math.random(),
      r: 0.6 + Math.random() * 1.6,
      speed: 0.4 + Math.random() * 0.9,
      alpha: 0.12 + Math.random() * 0.3,
      phase: Math.random() * Math.PI * 2,
    }));

    let raf = 0;
    let last = performance.now();
    const loop = (t: number) => {
      const dt = Math.min(0.1, (t - last) / 1000);
      last = t;
      const vs = useSession.getState().verticalSpeed ?? 0;
      // px/s: pomalý vlastní pád sněhu + opačný pohyb vůči svislé rychlosti ponorky
      const base = 5;
      const drift = -vs * 160;
      ctx.clearRect(0, 0, w, h);
      for (const p of particles) {
        p.y += ((base + drift) * p.speed * dt) / h;
        p.x += (Math.sin(t / 2600 + p.phase) * 4 * dt) / w;
        if (p.y > 1.02) p.y = -0.02;
        if (p.y < -0.02) p.y = 1.02;
        if (p.x > 1) p.x = 0;
        if (p.x < 0) p.x = 1;
        ctx.globalAlpha = p.alpha;
        ctx.fillStyle = '#e6f0ec';
        ctx.beginPath();
        ctx.arc(p.x * w, p.y * h, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, []);
  return <canvas ref={ref} className="water__snow" />;
}

function CameraVideo({ stream }: { stream: MediaStream }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = ref.current;
    if (v) v.srcObject = stream;
  }, [stream]);
  return <video ref={ref} className="water__video" autoPlay muted playsInline />;
}

/** Pozadí ponoru: voda s barvou podle hloubky + světlo shora, nebo video z kamery přes celou plochu. */
export function WaterBackground() {
  const depth = useSession((s) => s.ext?.depthM ?? 0);
  const stream = useCamera((s) => s.stream);
  return (
    <div className="water" style={{ backgroundColor: waterColor(depth) }} aria-hidden="true">
      {stream ? (
        <>
          <CameraVideo stream={stream} />
          <div className="water__scrim" />
        </>
      ) : (
        <>
          <div className="water__dots" />
          <div className="water__light" style={{ opacity: lightStrength(depth) }} />
          <MarineSnow />
        </>
      )}
    </div>
  );
}
