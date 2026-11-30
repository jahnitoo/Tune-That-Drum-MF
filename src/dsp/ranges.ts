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

export interface BandPlan extends Range {
  /** Coupure du coupe-bas (Hz, −3 dB). */
  hpf: number;
  /** Coupure du coupe-haut (Hz, −3 dB). */
  lpf: number;
}

/**
 * Plan d'analyse : plage de recherche + coupures des filtres, adaptées au fût, au type d'accordage
 * (via la cible), à l'harmonique. Les coupures laissent 20 à 25 % de marge autour de la plage
 * (Butterworth ordre 4 : −3 dB à la coupure, ~−12 dB une demi-octave plus loin, −24 dB à l'octave)
 * pour ne pas écraser un pic situé au bord de la plage.
 */
export function analysisPlan(type: DrumType, diameter: number, mode: Mode, target: number, harmonic = 1): BandPlan {
  const r = searchRange(type, diameter, mode, target, harmonic);
  const hpf = Math.max(20, r.fMin * 0.8);
  const lpf = Math.max(r.fMax * 1.25, hpf * 1.5);
  return { ...r, hpf, lpf };
}
