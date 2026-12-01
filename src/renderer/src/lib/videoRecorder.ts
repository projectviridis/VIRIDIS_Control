/**
 * Video do záznamu mise: dokud běží mise a kamera, `MediaRecorder` posílá kousky po 1 s hlavnímu procesu,
 * který je připisuje do `video-N.webm`. Každé zapnutí kamery = nový segment. Chyba záznamu videa nikdy
 * neovlivní ovládání ani živý obraz. V simulátoru se místo webkamery nahrává plátno 3D bazénu (palubní pohled).
 */
import { useCamera } from '../store/camera';
import { useRecording } from '../store/recording';
import { useSim } from '../store/sim';

const TIMESLICE_MS = 1000;
const VIDEO_BITS_PER_SECOND = 2_500_000;
const MIME_CANDIDATES = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];

interface ActiveRecording {
  file: string;
  stream: MediaStream;
  recorder: MediaRecorder;
  /** Řetěz převodů kousků na ArrayBuffer: drží pořadí odeslání. */
  queue: Promise<void>;
  stopped: Promise<void>;
}

let active: ActiveRecording | null = null;

const pickMime = (): string | undefined => MIME_CANDIDATES.find((m) => MediaRecorder.isTypeSupported(m));

async function startRecording(stream: MediaStream): Promise<void> {
  const mimeType = pickMime();
  if (!mimeType) return;
  const res = await window.viridis.recVideoStart();
  if (!res.ok) return;
  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: VIDEO_BITS_PER_SECOND });
  const rec: ActiveRecording = {
    file: res.file,
    stream,
    recorder,
    queue: Promise.resolve(),
    stopped: new Promise<void>((resolve) => {
      recorder.onstop = () => resolve();
      recorder.onerror = () => resolve();
    }),
  };
  recorder.ondataavailable = (e) => {
    if (e.data.size === 0) return;
    rec.queue = rec.queue
      .then(() => e.data.arrayBuffer())
      .then((buf) => window.viridis.recVideoChunk(rec.file, buf))
      .catch(() => undefined);
  };
  recorder.start(TIMESLICE_MS);
  active = rec;
  useRecording.getState().setVideoActive(true);
}

/** Zastaví nahrávání videa a počká, až se všechny kousky odešlou a segment se v hlavním procesu uzavře. */
export async function stopVideoRecording(): Promise<void> {
  const rec = active;
  if (!rec) return;
  active = null;
  try {
    if (rec.recorder.state !== 'inactive') rec.recorder.stop();
    await rec.stopped;
    await rec.queue;
    await window.viridis.recVideoStop(rec.file);
  } catch {
    // segment zůstane v souboru tak, jak došel
  }
  useRecording.getState().setVideoActive(false);
}

let busy = false;
let again = false;

/** Srovná nahrávání videa se stavem (kamera běží + mise se nahrává). */
async function reconcile(): Promise<void> {
  if (busy) {
    again = true;
    return;
  }
  busy = true;
  try {
    do {
      again = false;
      // v simulátoru má přednost plátno 3D scény (webkamera se tam nepoužívá)
      const stream = useSim.getState().canvasStream ?? useCamera.getState().stream;
      const { status } = useRecording.getState();
      const want = stream && status.active && !status.error ? stream : null;
      try {
        if (active && active.stream !== want) await stopVideoRecording();
        if (!active && want) await startRecording(want);
      } catch {
        // video se prostě nenahrává
      }
    } while (again);
  } finally {
    busy = false;
  }
}

/** Připojí nahrávání videa na změny kamery a stavu záznamu; vrací odhlášení. */
export function initVideoRecorder(): () => void {
  const offCamera = useCamera.subscribe((s, prev) => {
    if (s.stream !== prev.stream) void reconcile();
  });
  const offSim = useSim.subscribe((s, prev) => {
    if (s.canvasStream !== prev.canvasStream) void reconcile();
  });
  const offRecording = useRecording.subscribe((s, prev) => {
    if (s.status !== prev.status) void reconcile();
  });
  void reconcile();
  return () => {
    offCamera();
    offSim();
    offRecording();
  };
}
