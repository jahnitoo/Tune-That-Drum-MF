// Spectrogramme type Spectroid : spectre instantané + maintien des crêtes (le « EQ »),
// waterfall défilant (temps vertical, le plus récent en haut), axe log, palette "inferno".
//
// Couches, de la plus neutre à la plus personnelle :
//  - le spectre vivant (cyan) et ses crêtes à décroissance lente (blanc) ;
//  - le RTA à MAXIMUM FIGÉ (jaune) : le plus haut atteint par chaque case depuis la dernière remise à zéro, sans jamais
//    décroître. Remis à zéro à chaque frappe (option) : il montre alors l'enveloppe de la dernière frappe ;
//  - les références LABORATOIRE (ambre, repères verticaux étiquetés H1, H2…) : calculées, jamais modifiées ;
//  - la référence PERSO (violet) : repères H1 / H2 en pointillés et FANTÔME de la forme autour de H1, calé sur le
//    sommet de la bosse H1 du moment (max figé affiché, sinon crêtes) pour comparer les formes ;
//  - la fréquence mesurée par la mesure automatique, si elle est active (cyan).
//
// Trois dispositions :
//  - stacked : EQ de hauteur fixe au-dessus, waterfall en dessous (écran principal) ;
//  - half    : EQ et waterfall à 50 % / 50 % de la hauteur disponible (écran zoom) ;
//  - overlay : combiné, un seul graphique : le spectre est tracé par-dessus le waterfall.
// Affichage seulement : il lit l'AnalyserNode, jamais utilisé pour la mesure automatique.
import { useEffect, useRef } from "react";
import { holdMax, shapeAt, type RefSound } from "../dsp/reference";
import { FULL_RANGE, fmtTick, niceTicks, type FreqRange } from "../dsp/viewband";

const AXIS_H = 16; // px CSS : bandeau des graduations
const DB_MIN = -110;
const DB_MAX = -25;
const MAX_FLOOR = -200;
const AMBER = "rgba(255, 176, 59, 0.9)";
const CYAN = "rgba(70, 210, 255, 0.9)";
const VIOLET = "#b48cff";
const YELLOW = "#ffd166";

/** Repère laboratoire : fréquence et étiquette (H1, H2, H3). */
export interface LabMark {
  f: number;
  label: string;
}

/** Copie du maximum figé, pour mémoriser une référence perso. */
export interface Capture {
  maxDb: Float32Array;
  binHz: number;
}

interface Props {
  analyser: AnalyserNode | null;
  sampleRate: number;
  /** Références laboratoire (ambre) : référence × chaque harmonique sélectionnée. */
  targets: LabMark[];
  /** Fréquences réellement mesurées par la mesure automatique (cyan). */
  detected: number[];
  /** Bande passante du filtre actif (Hz) : les zones coupées sont assombries. null = pas de filtrage. */
  band: { hpf: number; lpf: number } | null;
  layout: SpectroLayout;
  /** Hauteur en px CSS, ou "fill" pour remplir le parent. */
  height: number | "fill";
  /** Plage de fréquences affichée (défaut : 30 Hz – 2 kHz). */
  range?: FreqRange;
  /** Affiche le RTA à maximum figé. Le maximum est toujours accumulé, même masqué. */
  showMax?: boolean;
  /** Change pour remettre le maximum figé à zéro. */
  maxResetKey?: number;
  /** Référence perso à afficher (repères violets et fantôme de forme). */
  personal?: RefSound | null;
  /** Reçoit une fonction qui renvoie une copie du maximum figé courant (null sans micro). */
  captureRef?: { current: (() => Capture | null) | null };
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

/** Abscisse (0..w) d'une fréquence sur l'axe logarithmique de la plage. */
export const xOfFreq = (f: number, w: number, range: FreqRange = FULL_RANGE) => (Math.log(f / range.min) / Math.log(range.max / range.min)) * w;

export function Spectrogram({ analyser, sampleRate, targets, detected, band, layout: layoutProp, height, range: rangeProp, showMax = false, maxResetKey = 0, personal = null, captureRef }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const range = rangeProp ?? FULL_RANGE;
  // Les repères changent souvent : lus dans la boucle via une ref, sans relancer l'effet.
  const marks = useRef({ targets, detected, band, showMax, personal, resetKey: maxResetKey });
  marks.current = { targets, detected, band, showMax, personal, resetKey: maxResetKey };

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
    let colFx = new Float32Array(0); // position (en cases FFT, fractionnaire) du centre de chaque colonne
    let colFreq = new Float32Array(0); // fréquence (Hz) du centre de chaque colonne
    let hold = new Float32Array(0);
    let cur = new Float32Array(0);
    let mx = new Float32Array(0);
    const data = new Float32Array(analyser ? analyser.frequencyBinCount : 1);
    // RTA à maximum figé : accumulé par case FFT, remis à zéro sur demande.
    const maxBins = new Float32Array(analyser ? analyser.frequencyBinCount : 1).fill(MAX_FLOOR);
    let lastReset = marks.current.resetKey;
    const binHz = analyser ? sampleRate / analyser.fftSize : 1;

    if (captureRef) {
      captureRef.current = () => (analyser ? { maxDb: maxBins.slice(), binHz } : null);
    }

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
      canvas.dataset.fmin = range.min.toFixed(1);
      canvas.dataset.fmax = range.max.toFixed(1);
      wctx = wf.getContext("2d")!;
      wctx.fillStyle = "#000004";
      wctx.fillRect(0, 0, wf.width, wf.height);
      row = wctx.createImageData(W, 1);
      // Pour chaque colonne de pixels : la plage de cases FFT qu'elle couvre (axe log).
      binLo = new Int32Array(W);
      binHi = new Int32Array(W);
      colFx = new Float32Array(W);
      colFreq = new Float32Array(W);
      const ratio = range.max / range.min;
      for (let x = 0; x < W; x++) {
        const f0 = range.min * Math.pow(ratio, x / W);
        const f1 = range.min * Math.pow(ratio, (x + 1) / W);
        const fc = range.min * Math.pow(ratio, (x + 0.5) / W);
        binLo[x] = Math.floor(f0 / binHz);
        binHi[x] = Math.max(binLo[x], Math.floor(f1 / binHz));
        colFx[x] = fc / binHz;
        colFreq[x] = fc;
      }
      hold = new Float32Array(W).fill(DB_MIN);
      cur = new Float32Array(W).fill(DB_MIN);
      mx = new Float32Array(W).fill(MAX_FLOOR);
    };
    layout();
    const ro = new ResizeObserver(layout);
    ro.observe(canvas);

    /** Valeur de la colonne x : max des cases couvertes, ou interpolation linéaire entre deux cases quand la colonne
     * est plus étroite qu'une case (zoom, graves) pour éviter l'effet d'escalier. */
    const sample = (arr: ArrayLike<number>, x: number): number => {
      if (binHi[x] > binLo[x]) {
        let v = -Infinity;
        for (let k = binLo[x]; k <= binHi[x]; k++) if (arr[k] > v) v = arr[k];
        return v;
      }
      const fx = colFx[x];
      const k = Math.floor(fx);
      const u = fx - k;
      return arr[k] * (1 - u) + arr[k + 1] * u;
    };

    let raf = 0;
    const frame = () => {
      const aH = Math.round(AXIS_H * dpr);
      const m = marks.current;
      if (analyser && wf && wctx && row) {
        analyser.getFloatFrequencyData(data);
        if (m.resetKey !== lastReset) {
          maxBins.fill(MAX_FLOOR);
          lastReset = m.resetKey;
        }
        holdMax(maxBins, data);
        for (let x = 0; x < W; x++) {
          let v = sample(data, x);
          if (!Number.isFinite(v)) v = DB_MIN;
          cur[x] = v;
          hold[x] = Math.max(v, hold[x] - 0.25); // crêtes : décroissance lente (~15 dB/s à 60 fps)
          const mv = sample(maxBins, x);
          mx[x] = Number.isFinite(mv) ? mv : MAX_FLOOR;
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

        // RTA à maximum figé.
        if (m.showMax) {
          ctx.beginPath();
          for (let x = 0; x < W; x++) (x ? ctx.lineTo : ctx.moveTo).call(ctx, x, yOf(mx[x]));
          ctx.strokeStyle = YELLOW;
          ctx.lineWidth = 1.5 * dpr;
          ctx.stroke();
        }
      }

      // Fantôme de la référence perso : forme normalisée, calée sur le sommet de la bosse H1 du moment.
      const p = m.personal;
      if (p) {
        const live = m.showMax ? mx : hold;
        let top = -Infinity;
        for (let x = 0; x < W; x++) {
          const f = colFreq[x];
          if (f >= p.f1 * 0.8 && f <= p.f1 * 1.25 && live[x] > top) top = live[x];
        }
        // Rien de net à comparer (pas de frappe) : le fantôme reste visible à un niveau par défaut.
        const offset = analyser && top > DB_MIN + 10 ? top : DB_MAX - 25;
        ctx.beginPath();
        let pen = false;
        for (let x = 0; x < W; x++) {
          const s = shapeAt(p, colFreq[x]);
          if (s === null) {
            pen = false;
            continue;
          }
          const y = yOf(offset + s);
          if (pen) ctx.lineTo(x, y);
          else ctx.moveTo(x, y);
          pen = true;
        }
        ctx.strokeStyle = VIOLET;
        ctx.lineWidth = 2 * dpr;
        ctx.globalAlpha = 0.95;
        ctx.stroke();
        ctx.globalAlpha = 1;
      }

      // Graduations.
      ctx.font = `500 ${10 * dpr}px "JetBrains Mono", monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      for (const f of niceTicks(range.min, range.max)) {
        const x = Math.round(xOfFreq(f, W, range)) + 0.5;
        ctx.fillStyle = "rgba(132, 148, 168, 0.25)";
        ctx.fillRect(x, g.gridTop, 1, g.gridH);
        ctx.fillStyle = "#8494a8";
        ctx.fillText(fmtTick(f), Math.min(W - 12 * dpr, Math.max(12 * dpr, x)), g.axisY + aH / 2);
      }

      // Zones coupées par les filtres : voile sombre (le spectre affiché reste le signal brut du micro).
      const b = m.band;
      if (b) {
        ctx.fillStyle = "rgba(11, 15, 21, 0.62)";
        const xl = Math.max(0, Math.min(W, xOfFreq(Math.max(b.hpf, range.min), W, range)));
        const xh = Math.max(0, Math.min(W, xOfFreq(Math.min(b.lpf, range.max), W, range)));
        ctx.fillRect(0, 0, xl, H);
        if (b.lpf < range.max) ctx.fillRect(xh, 0, W - xh, H);
      }

      // Repères verticaux, éventuellement étiquetés (étiquette en haut de la zone des courbes).
      ctx.font = `700 ${9 * dpr}px "JetBrains Mono", monospace`;
      ctx.textAlign = "left";
      const mark = (f: number, color: string, label?: string, dashed = false, labelRow = 0) => {
        if (!(f >= range.min && f <= range.max)) return;
        const x = Math.round(xOfFreq(f, W, range));
        ctx.fillStyle = color;
        if (dashed) for (let y = 0; y < H; y += 8 * dpr) ctx.fillRect(x - dpr, y, 2 * dpr, 5 * dpr);
        else ctx.fillRect(x - dpr, 0, 2 * dpr, H);
        if (label) {
          const lx = x + 3 * dpr + 18 * dpr > W ? x - 21 * dpr : x + 3 * dpr;
          ctx.fillText(label, lx, g.gridTop + (10 + labelRow * 11) * dpr);
        }
      };
      for (const t of m.targets) mark(t.f, AMBER, t.label);
      if (p) {
        mark(p.f1, VIOLET, "H1", true, 1);
        if (p.f2 !== null) mark(p.f2, VIOLET, "H2", true, 1);
      }
      for (const f of m.detected) mark(f, CYAN);

      raf = requestAnimationFrame(frame);
    };
    frame();
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      if (captureRef) captureRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [analyser, sampleRate, layoutProp.kind, layoutProp.kind === "stacked" ? layoutProp.eqPx : 0, range.min, range.max]);

  // État des couches, exposé pour les tests de bout en bout (pas dans la boucle de dessin).
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    c.dataset.showMax = showMax ? "1" : "0";
    c.dataset.hasRef = personal ? "1" : "0";
    c.dataset.labMarks = String(targets.length);
  }, [showMax, personal, targets.length]);

  return <canvas ref={ref} className="spectro-canvas" style={{ height: height === "fill" ? "100%" : height }} aria-label="Spectrogramme" />;
}
