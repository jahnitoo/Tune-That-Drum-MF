// Spectrogramme type Spectroid : spectre instantané + maintien des crêtes (le « EQ »),
// waterfall défilant (temps vertical, le plus récent en haut), axe log 30 Hz – 2 kHz,
// palette "inferno". Repères verticaux : cible (ambre) et fréquence détectée (cyan).
// Trois dispositions :
//  - stacked : EQ de hauteur fixe au-dessus, waterfall en dessous (écran principal) ;
//  - half    : EQ et waterfall à 50 % / 50 % de la hauteur disponible (écran zoom) ;
//  - overlay : combiné, un seul graphique : le spectre est tracé par-dessus le waterfall.
// Affichage seulement : il lit l'AnalyserNode, jamais utilisé pour la mesure.
import { useEffect, useRef } from "react";

const F_MIN = 30;
const F_MAX = 2000;
const TICKS = [50, 100, 200, 500, 1000, 2000];
const AXIS_H = 16; // px CSS : bandeau des graduations
const DB_MIN = -110;
const DB_MAX = -25;

interface Props {
  analyser: AnalyserNode | null;
  sampleRate: number;
  /** Fréquences visées (ambre) : référence × chaque harmonique sélectionnée. */
  targets: number[];
  /** Fréquences réellement mesurées (cyan). */
  detected: number[];
  /** Bande passante du filtre actif (Hz) : les zones coupées sont assombries. null = pas de filtrage. */
  band: { hpf: number; lpf: number } | null;
  layout: SpectroLayout;
  /** Hauteur en px CSS, ou "fill" pour remplir le parent. */
  height: number | "fill";
}

export type SpectroLayout = { kind: "stacked"; eqPx: number } | { kind: "half" } | { kind: "overlay" };

/** Écran principal : hauteurs triplées par rapport à la v0.5.0 (EQ 64 → 192 px, waterfall ~100 → 300 px). */
export const STACKED_EQ_PX = 192;
export const STACKED_WATERFALL_PX = 300;
export const STACKED_TOTAL_PX = STACKED_EQ_PX + AXIS_H + STACKED_WATERFALL_PX;

/** Zones du canvas en pixels device : EQ (courbe), bandeau des graduations, waterfall. */
export interface Geom {
  eqTop: number;
  eqH: number;
  axisY: number;
  wfTop: number;
  wfH: number;
  /** Zone où l'on trace les lignes de graduation. */
  gridTop: number;
  gridH: number;
}

export function geometry(layout: SpectroLayout, H: number, dpr: number): Geom {
  const aH = Math.round(AXIS_H * dpr);
  if (layout.kind === "overlay") {
    // Axe en haut ; waterfall dessous sur toute la hauteur ; le spectre occupe le bas (45 %) du graphique.
    const wfH = Math.max(1, H - aH);
    const eqH = Math.round(wfH * 0.45);
    return { eqTop: H - eqH, eqH, axisY: 0, wfTop: aH, wfH, gridTop: aH, gridH: wfH };
  }
  const eqH = layout.kind === "half" ? Math.max(1, Math.floor((H - aH) / 2)) : Math.round(layout.eqPx * dpr);
  return { eqTop: 0, eqH, axisY: eqH, wfTop: eqH + aH, wfH: Math.max(1, H - eqH - aH), gridTop: 0, gridH: eqH };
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

export function Spectrogram({ analyser, sampleRate, targets, detected, band, layout: layoutProp, height }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  // Les repères changent souvent : lus dans la boucle via une ref, sans relancer l'effet.
  const marks = useRef({ targets, detected, band });
  marks.current = { targets, detected, band };

  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext("2d")!;
    // Résolution limitée à 2× : assez net, et le défilement reste léger sur un milieu de gamme.
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    let W = 0;
    let H = 0;
    let g: Geom = geometry(layoutProp, 1, dpr);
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
      g = geometry(layoutProp, H, dpr);
      wf.height = g.wfH;
      // Mesures exposées pour les tests de bout en bout (pixels device).
      canvas.dataset.layout = layoutProp.kind;
      canvas.dataset.h = String(H);
      canvas.dataset.eqH = String(g.eqH);
      canvas.dataset.wfH = String(g.wfH);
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
      if (wf) ctx.drawImage(wf, 0, g.wfTop);
      const base = g.eqTop + g.eqH; // bas de la courbe
      const yOf = (db: number) => base - Math.max(0, Math.min(1, (db - DB_MIN) / (DB_MAX - DB_MIN))) * (g.eqH - 2 * dpr);
      if (analyser) {
        ctx.beginPath();
        ctx.moveTo(0, base);
        for (let x = 0; x < W; x++) ctx.lineTo(x, yOf(cur[x]));
        ctx.lineTo(W, base);
        ctx.closePath();
        ctx.fillStyle = layoutProp.kind === "overlay" ? "rgba(70, 210, 255, 0.10)" : "rgba(70, 210, 255, 0.18)";
        ctx.fill();
        ctx.beginPath();
        for (let x = 0; x < W; x++) (x ? ctx.lineTo : ctx.moveTo).call(ctx, x, yOf(hold[x]));
        ctx.strokeStyle = layoutProp.kind === "overlay" ? "rgba(223, 231, 240, 0.8)" : "rgba(223, 231, 240, 0.55)";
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
        ctx.fillRect(x, g.gridTop, 1, g.gridH);
        ctx.fillStyle = "#8494a8";
        const label = f >= 1000 ? `${f / 1000}k` : String(f);
        ctx.fillText(label, Math.min(W - 10 * dpr, Math.max(10 * dpr, x)), g.axisY + aH / 2);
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
      for (const f of marks.current.targets) mark(f, "rgba(255, 176, 59, 0.9)");
      for (const f of marks.current.detected) mark(f, "rgba(70, 210, 255, 0.9)");

      raf = requestAnimationFrame(frame);
    };
    frame();
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [analyser, sampleRate, layoutProp.kind, layoutProp.kind === "stacked" ? layoutProp.eqPx : 0]);

  return <canvas ref={ref} className="spectro-canvas" style={{ height: height === "fill" ? "100%" : height }} aria-label="Spectrogramme" />;
}
