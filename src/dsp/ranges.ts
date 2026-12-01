// Plages de recherche de fréquence selon le type de fût, le diamètre et le mode.
import type { Mode } from "./detect";

export type DrumType = "snare" | "tom" | "floor" | "kick";

export const DIAMETER_MIN = 6;
export const DIAMETER_MAX = 26;

/**
 * Fondamental typique (center pitch, Hz) par type, au diamètre de référence : accordage rock du guide
 * Tune-Bot (voir src/lib/presets.ts). Ne sert qu'à borner la recherche quand aucune cible n'est donnée.
 */
const NOMINAL: Record<DrumType, { hz: number; ref: number }> = {
  snare: { hz: 164.8, ref: 14 },
  tom: { hz: 110, ref: 12 },
  floor: { hz: 73.4, ref: 16 },
  kick: { hz: 41.2, ref: 22 },
};

/** Fréquence centrale typique : inversement proportionnelle au diamètre (à tension égale). */
export function nominalCenterHz(type: DrumType, diameter: number): number {
  const n = NOMINAL[type];
  return (n.hz * n.ref) / diameter;
}

export interface Range {
  fMin: number;
  fMax: number;
}

const ABS_MIN = 30;
const ABS_MAX = 2000;

/**
 * Plage de recherche autour de la fréquence visée : cible de référence × harmonique choisie.
 * - Harmonique 1 : ±1 octave autour de la cible en center, ±0,7 octave en lug (le pic dominant du lug
 *   est en général un mode plus aigu que le fondamental).
 * - Harmoniques 2 et 3 : ±0,6 octave. Plus serré, car on cherche une composante précise que le micro
 *   voit mieux que le fondamental, mais assez large pour ne pas supposer que les modes d'une peau sont
 *   des multiples exacts du fondamental (ils ne le sont pas : 1,59 f, 2,14 f, 2,30 f, 2,65 f…).
 * - Sans cible : autour de la fréquence typique du fût (×harmonique).
 */
export function searchRange(type: DrumType, diameter: number, mode: Mode, target?: number, harmonic = 1): Range {
  let fMin: number;
  let fMax: number;
  if (target && target > 0) {
    const c = target * harmonic;
    const oct = harmonic === 1 ? (mode === "center" ? 1 : 0.7) : 0.6;
    fMin = c / Math.pow(2, oct);
    fMax = c * Math.pow(2, oct);
  } else {
    const nom = nominalCenterHz(type, diameter) * harmonic;
    [fMin, fMax] = mode === "center" ? [nom / 2, nom * 2] : [nom * 0.7, nom * 4];
  }
  return { fMin: Math.max(ABS_MIN, fMin), fMax: Math.min(ABS_MAX, Math.max(fMax, ABS_MIN * 2)) };
}

/** Plage de recherche d'une harmonique : h = 1, 2 ou 3 (référence × h). */
export interface Band extends Range {
  h: number;
}

/**
 * Plages de recherche pour une sélection d'harmoniques.
 * - Une seule harmonique : la plage de `searchRange` (voir plus haut).
 * - Plusieurs (H1 & H2, H2 & H3, H1 & H2 & H3) : une plage par harmonique, ±0,5 octave autour de référence × h,
 *   et là où deux plages voisines se chevauchent on coupe au milieu géométrique (√(h·h') × référence) :
 *   un pic n'appartient qu'à une seule harmonique, il n'est jamais compté deux fois.
 *   Plages plus serrées qu'en harmonique seule : la combinaison sert à affiner autour de la cible.
 */
export function harmonicBands(type: DrumType, diameter: number, mode: Mode, ref: number, harmonics: number[]): Band[] {
  const hs = [...new Set(harmonics)].sort((a, b) => a - b);
  if (hs.length <= 1) {
    const h = hs[0] ?? 1;
    return [{ h, ...searchRange(type, diameter, mode, ref, h) }];
  }
  const raw = hs.map((h) => ({ h, lo: (ref * h) / Math.SQRT2, hi: ref * h * Math.SQRT2 }));
  for (let i = 0; i < raw.length - 1; i++) {
    if (raw[i].hi > raw[i + 1].lo) {
      const mid = Math.sqrt(raw[i].h * raw[i + 1].h) * ref;
      raw[i].hi = mid;
      raw[i + 1].lo = mid;
    }
  }
  return raw.map((r) => ({ h: r.h, fMin: Math.max(ABS_MIN, r.lo), fMax: Math.min(ABS_MAX, Math.max(r.hi, ABS_MIN * 2)) }));
}

export interface BandPlan extends Range {
  /** Une plage de recherche par harmonique sélectionnée. */
  bands: Band[];
  /** Coupure du coupe-bas (Hz, −3 dB). */
  hpf: number;
  /** Coupure du coupe-haut (Hz, −3 dB). */
  lpf: number;
}

/**
 * Plan d'analyse : plages de recherche + coupures des filtres, adaptées au fût, au type d'accordage
 * (via la cible), à l'harmonique ou à la combinaison d'harmoniques. Les filtres couvrent l'union des plages
 * avec 20 à 25 % de marge (Butterworth ordre 4 : −3 dB à la coupure, ~−12 dB une demi-octave plus loin,
 * −24 dB à l'octave) pour ne pas écraser un pic situé au bord d'une plage.
 */
export function analysisPlan(type: DrumType, diameter: number, mode: Mode, target: number, harmonics: number | number[] = 1): BandPlan {
  const bands = harmonicBands(type, diameter, mode, target, Array.isArray(harmonics) ? harmonics : [harmonics]);
  const fMin = Math.min(...bands.map((b) => b.fMin));
  const fMax = Math.max(...bands.map((b) => b.fMax));
  const hpf = Math.max(20, fMin * 0.8);
  const lpf = Math.max(fMax * 1.25, hpf * 1.5);
  return { fMin, fMax, bands, hpf, lpf };
}
