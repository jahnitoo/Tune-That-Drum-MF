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
 * Plage de recherche.
 * - Si une cible est connue, on cherche autour d'elle : ±1 octave en center, ±0,7 octave en lug.
 * - Sinon, autour de la fréquence typique du fût : [÷2, ×2] en center, [×0,7, ×4] en lug
 *   (en lug, le pic dominant est en général un mode plus aigu que le fondamental).
 */
export function searchRange(type: DrumType, diameter: number, mode: Mode, target?: number): Range {
  let fMin: number;
  let fMax: number;
  if (target && target > 0) {
    const oct = mode === "center" ? 1 : 0.7;
    fMin = target / Math.pow(2, oct);
    fMax = target * Math.pow(2, oct);
  } else {
    const nom = nominalCenterHz(type, diameter);
    [fMin, fMax] = mode === "center" ? [nom / 2, nom * 2] : [nom * 0.7, nom * 4];
  }
  return { fMin: Math.max(ABS_MIN, fMin), fMax: Math.min(ABS_MAX, Math.max(fMax, ABS_MIN * 2)) };
}
