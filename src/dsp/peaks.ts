// Recherche de pics dans un spectre en dB, raffinement sub-bin et prominence.
import type { Spectrum } from "./spectrum";

export interface Peak {
  /** Fréquence raffinée (Hz). */
  freq: number;
  /** Niveau raffiné (dB). */
  db: number;
  /** Case entière du maximum. */
  bin: number;
  /** Hauteur du pic au-dessus de son "col" le plus haut (dB), au sens topographique. */
  prominence: number;
}

/**
 * Interpolation parabolique sur la magnitude en log (dB) autour de la case k.
 * Avec une fenêtre de Hann, le lobe principal en dB est très proche d'une parabole :
 * en zéro-paddant d'un facteur ~4, l'erreur sur la fréquence tombe bien sous 1/100 de case,
 * soit moins de 0,01 Hz, donc bien sous le cent, même à 80 Hz (1 cent ≈ 0,046 Hz).
 */
export function parabolic(db: Float64Array, k: number): { delta: number; db: number } {
  const a = db[k - 1];
  const b = db[k];
  const c = db[k + 1];
  const denom = a - 2 * b + c;
  if (!(denom < 0)) return { delta: 0, db: b }; // pas une vraie cuvette inversée : on garde la case
  const delta = (0.5 * (a - c)) / denom; // dans [-0.5, 0.5] pour un vrai maximum local
  return { delta, db: b - 0.25 * (a - c) * delta };
}

/**
 * Pics entre fMin et fMax.
 * - Maximum local sur ±`pad` cases (la moitié du demi-lobe principal de Hann, 2·pad cases) : on ne coupe
 *   pas un pic en deux, et deux modes séparés d'au moins une vraie case de résolution restent distincts.
 * - Prominence calculée sur une demi-largeur d'un tiers d'octave au plus.
 * - Lobes secondaires masqués : un petit pic très proche d'un pic beaucoup plus fort est un lobe
 *   secondaire de la fenêtre (Hann : −31 dB à 2,5 cases), pas un mode du fût.
 */
export function findPeaks(spec: Spectrum, fMin: number, fMax: number): Peak[] {
  const { db, binHz, pad } = spec;
  const half = Math.max(1, Math.round(pad));
  const kLo = Math.max(half + 1, Math.floor(fMin / binHz));
  const kHi = Math.min(db.length - half - 2, Math.ceil(fMax / binHz));
  const raw: Peak[] = [];

  for (let k = kLo; k <= kHi; k++) {
    const v = db[k];
    let isMax = true;
    for (let j = 1; j <= half; j++) {
      // ">=" d'un côté, ">" de l'autre : un plateau ne donne qu'un seul pic.
      if (db[k - j] >= v || db[k + j] > v) {
        isMax = false;
        break;
      }
    }
    if (!isMax) continue;
    const r = parabolic(db, k);
    raw.push({ freq: (k + r.delta) * binHz, db: r.db, bin: k, prominence: prominence(db, k, half) });
  }

  // Masquage des lobes secondaires : à moins de 6 vraies cases d'un pic plus fort de 20 dB.
  const span = 6 * pad;
  return raw.filter((p) => !raw.some((q) => q !== p && Math.abs(q.bin - p.bin) < span && q.db - p.db > 20));
}

/** Prominence topographique, recherche limitée à ±1/3 d'octave (et au moins ±4 demi-largeurs). */
function prominence(db: Float64Array, k: number, half: number): number {
  const v = db[k];
  const span = Math.max(4 * half, Math.round(k * (1 - Math.pow(2, -1 / 3))));
  let minL = v;
  for (let i = k - 1; i >= Math.max(0, k - span); i--) {
    if (db[i] > v) break;
    if (db[i] < minL) minL = db[i];
  }
  let minR = v;
  for (let i = k + 1; i <= Math.min(db.length - 1, k + span); i++) {
    if (db[i] > v) break;
    if (db[i] < minR) minR = db[i];
  }
  return v - Math.max(minL, minR);
}

/** Niveau max (dB) dans une bande [f·(1−rel), f·(1+rel)], au moins ±minBins cases. */
export function bandMax(spec: Spectrum, f: number, rel: number, minBins = 2): number {
  const c = f / spec.binHz;
  const w = Math.max(minBins, c * rel);
  const lo = Math.max(0, Math.floor(c - w));
  const hi = Math.min(spec.db.length - 1, Math.ceil(c + w));
  let m = -Infinity;
  for (let k = lo; k <= hi; k++) if (spec.db[k] > m) m = spec.db[k];
  return m;
}

/** Médiane des dB entre fMin et fMax : estimation robuste du plancher (bruit + jupes des lobes). */
export function medianDb(spec: Spectrum, fMin: number, fMax: number): number {
  const lo = Math.max(0, Math.floor(fMin / spec.binHz));
  const hi = Math.min(spec.db.length - 1, Math.ceil(fMax / spec.binHz));
  const v = Array.from(spec.db.subarray(lo, hi + 1)).sort((a, b) => a - b);
  return v.length ? v[v.length >> 1] : -Infinity;
}
