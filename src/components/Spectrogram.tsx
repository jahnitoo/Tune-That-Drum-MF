// Spectrogramme type Spectroid : spectre instantané + maintien des crêtes en haut,
// waterfall défilant en dessous (temps vertical, le plus récent en haut), axe log 30 Hz – 2 kHz,
// palette "inferno". Repères verticaux : cible (ambre) et fréquence détectée (cyan).
// Affichage seulement : il lit l'AnalyserNode, jamais utilisé pour la mesure.
import { useEffect, useRef } from "react";

const F_MIN = 30;
const F_MAX = 2000;
const TICKS = [50, 100, 200, 500, 1000, 2000];
const SPECTRUM_H = 64; // px CSS
const AXIS_H = 16;
const DB_MIN = -110;
const DB_MAX = -25;

interface Props {
  analyser: AnalyserNode | null;
  sampleRate: number;
  target: number | null;
  detected: number | null;
  /** Bande passante du filtre actif (Hz) : les zones coupées sont assombries. null = pas de filtrage. */
  band: { hpf: number; lpf: number } | null;
  height: number;
}

/** Palette inferno approchée par interpolation de points de contrôle. */
function infernoLut(): Uint8ClampedArray {
  const stops: [number, number, number, number][] = [
    [0, 0, 0, 4],
    [0.13, 31, 12, 72],
    [0.25, 85, 15, 109],
    [0.38, 136, 34, 106],
    [0.5, 186, 54, 85],
    [0.63, 227, 89, 51],
    [0.75, 249, 140, 10],
    [0.88, 249, 201, 50],
    [1, 252, 255, 164],
  ];
  const lut = new Uint8ClampedArray(256 * 3);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let k = 0;
    while (k < stops.length - 2 && t > stops[k + 1][0]) k++;
    const [t0, r0, g0, b0] = stops[k];
    const [t1, r1, g1, b1] = stops[k + 1];
    const u = (t - t0) / (t1 - t0);
    lut[i * 3] = r0 + (r1 - r0) * u;
    lut[i * 3 + 1] = g0 + (g1 - g0) * u;
    lut[i * 3 + 2] = b0 + (b1 - b0) * u;
  }
  return lut;
}
const LUT = infernoLut();

export const xOfFreq = (f: number, w: number) => (Math.log(f / F_MIN) / Math.log(F_MAX / F_MIN)) * w;

export function Spectrogram({ analyser, sampleRate, target, detected, band, height }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  // Les repères changent souvent : lus dans la boucle via une ref, sans relancer l'effet.
  const marks = useRef({ target, detected, band });
  marks.current = { target, detected, band };

  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext("2d")!;
    // Résolution limitée à 2× : assez net, et le défilement reste léger sur un milieu de gamme.
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    let W = 0;
    let H = 0;
    let wf: HTMLCanvasElement | null = null;
    let wctx: CanvasRenderingContext2D | null = null;
    let row: ImageData | null = null;
    let binLo = new Int32Array(0);
    let binHi = new Int32Array(0);
    let hold = new Float32Array(0);
    let cur = new Float32Array(0);
    const data = new Float32Array(analyser ? analyser.frequencyBinCount : 1);

    const layout = () => {
      const r = canvas.getBoundingClientRect();
      W = Math.max(1, Math.round(r.width * dpr));
      H = Math.max(1, Math.round(r.height * dpr));
      canvas.width = W;
      canvas.height = H;
      wf = document.createElement("canvas");
      wf.width = W;
      wf.height = Math.max(1, H - Math.round((SPECTRUM_H + AXIS_H) * dpr));
      wctx = wf.getContext("2d")!;
      wctx.fillStyle = "#000004";
      wctx.fillRect(0, 0, wf.width, wf.height);
      row = wctx.createImageData(W, 1);
      // Pour chaque colonne de pixels : la plage de cases FFT qu'elle couvre (axe log).
      binLo = new Int32Array(W);
      binHi = new Int32Array(W);
      const binHz = analyser ? sampleRate / analyser.fftSize : 1;
      for (let x = 0; x < W; x++) {
        const f0 = F_MIN * Math.pow(F_MAX / F_MIN, x / W);
        const f1 = F_MIN * Math.pow(F_MAX / F_MIN, (x + 1) / W);
        binLo[x] = Math.floor(f0 / binHz);
        binHi[x] = Math.max(binLo[x], Math.floor(f1 / binHz));
      }
      hold = new Float32Array(W).fill(DB_MIN);
      cur = new Float32Array(W).fill(DB_MIN);
    };
    layout();
    const ro = new ResizeObserver(layout);
    ro.observe(canvas);

    let raf = 0;
    const frame = () => {
      const sH = Math.round(SPECTRUM_H * dpr);
      const aH = Math.round(AXIS_H * dpr);
      if (analyser && wf && wctx && row) {
        analyser.getFloatFrequencyData(data);
        for (let x = 0; x < W; x++) {
          // Max des cases couvertes par la colonne (les basses fréquences s'étalent sur plusieurs colonnes :
          // interpolation linéaire entre cases pour éviter l'effet d'escalier).
          let v = -Infinity;
          if (binHi[x] > binLo[x]) {
            for (let k = binLo[x]; k <= binHi[x]; k++) if (data[k] > v) v = data[k];
          } else {
            const fx = (F_MIN * Math.pow(F_MAX / F_MIN, (x + 0.5) / W)) / (sampleRate / analyser.fftSize);
            const k = Math.floor(fx);
            const u = fx - k;
            v = data[k] * (1 - u) + data[k + 1] * u;
          }
          if (!Number.isFinite(v)) v = DB_MIN;
          cur[x] = v;
          hold[x] = Math.max(v, hold[x] - 0.25); // crêtes : décroissance lente (~15 dB/s à 60 fps)
          const t = Math.max(0, Math.min(1, (v - DB_MIN) / (DB_MAX - DB_MIN)));
          const c = Math.round(t * 255) * 3;
          row.data[x * 4] = LUT[c];
          row.data[x * 4 + 1] = LUT[c + 1];
          row.data[x * 4 + 2] = LUT[c + 2];
          row.data[x * 4 + 3] = 255;
        }
        // Défilement : on décale l'image d'une ligne vers le bas et on écrit la nouvelle en haut.
        wctx.drawImage(wf, 0, 1);
        wctx.putImageData(row, 0, 0);
      }

      // Fond et spectre instantané.
      ctx.fillStyle = "#0b0f15";
      ctx.fillRect(0, 0, W, H);
      if (wf) ctx.drawImage(wf, 0, sH + aH);
      const yOf = (db: number) => sH - Math.max(0, Math.min(1, (db - DB_MIN) / (DB_MAX - DB_MIN))) * (sH - 2 * dpr);
      if (analyser) {
        ctx.beginPath();
        ctx.moveTo(0, sH);
        for (let x = 0; x < W; x++) ctx.lineTo(x, yOf(cur[x]));
        ctx.lineTo(W, sH);
        ctx.closePath();
        ctx.fillStyle = "rgba(70, 210, 255, 0.18)";
        ctx.fill();
        ctx.beginPath();
        for (let x = 0; x < W; x++) (x ? ctx.lineTo : ctx.moveTo).call(ctx, x, yOf(hold[x]));
        ctx.strokeStyle = "rgba(223, 231, 240, 0.55)";
        ctx.lineWidth = dpr;
        ctx.stroke();
      }

      // Graduations.
      ctx.font = `500 ${10 * dpr}px "JetBrains Mono", monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      for (const f of TICKS) {
        const x = Math.round(xOfFreq(f, W)) + 0.5;
        ctx.fillStyle = "rgba(132, 148, 168, 0.25)";
        ctx.fillRect(x, 0, 1, sH);
        ctx.fillStyle = "#8494a8";
        const label = f >= 1000 ? `${f / 1000}k` : String(f);
        ctx.fillText(label, Math.min(W - 10 * dpr, Math.max(10 * dpr, x)), sH + aH / 2);
      }

      // Zones coupées par les filtres : voile sombre (le spectre affiché reste le signal brut du micro).
      const b = marks.current.band;
      if (b) {
        ctx.fillStyle = "rgba(11, 15, 21, 0.62)";
        const xl = Math.max(0, Math.min(W, xOfFreq(Math.max(b.hpf, F_MIN), W)));
        const xh = Math.max(0, Math.min(W, xOfFreq(Math.min(b.lpf, F_MAX), W)));
        ctx.fillRect(0, 0, xl, H);
        if (b.lpf < F_MAX) ctx.fillRect(xh, 0, W - xh, H);
      }

      // Repères : cible en ambre, détectée en cyan, sur toute la hauteur.
      const mark = (f: number | null, color: string) => {
        if (!f || f < F_MIN || f > F_MAX) return;
        const x = Math.round(xOfFreq(f, W));
        ctx.fillStyle = color;
        ctx.fillRect(x - dpr, 0, 2 * dpr, H);
      };
      mark(marks.current.target, "rgba(255, 176, 59, 0.9)");
      mark(marks.current.detected, "rgba(70, 210, 255, 0.9)");

      raf = requestAnimationFrame(frame);
    };
    frame();
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [analyser, sampleRate]);

  return <canvas ref={ref} className="spectro-canvas" style={{ height }} aria-label="Spectrogramme" />;
}
