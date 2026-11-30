// Fréquences cibles par défaut et presets personnels.
//
// VALEURS DE DÉPART À AJUSTER : ordres de grandeur courants pour un accordage "moyen".
// Le center pitch suit en gros 1/diamètre ; le lug pitch (tap près du bord devant un tirant)
// est pris à 1,5 × le center pitch, à affiner avec vos propres mesures.
import { nominalCenterHz, type DrumType } from "../dsp/ranges";

export type Head = "batter" | "reso";

export interface Targets {
  /** Cible en mode center pitch (Hz). */
  center: number;
  /** Cible en mode lug pitch (Hz). */
  lug: number;
}

export interface Drum {
  type: DrumType;
  diameter: number;
  lugs: number;
  /** Peau en cours d'accordage. */
  head: Head;
  /** Cibles propres à chaque peau : basculer frappe / résonance ne perd rien. */
  targets: Record<Head, Targets>;
}

export const TYPES: DrumType[] = ["snare", "tom", "floor", "kick"];

export const TYPE_LABEL: Record<DrumType, string> = {
  snare: "Caisse claire",
  tom: "Tom",
  floor: "Tom basse",
  kick: "Grosse caisse",
};

export const HEAD_LABEL: Record<Head, string> = { batter: "Frappe", reso: "Résonance" };

/** Nombre de tirants habituel par type et diamètre. */
export function defaultLugs(type: DrumType, diameter: number): number {
  if (type === "kick") return diameter >= 22 ? 10 : 8;
  if (type === "snare") return diameter >= 14 ? 10 : 8;
  return diameter <= 10 ? 5 : diameter <= 13 ? 6 : 8;
}

/** Diamètre habituel par type. */
export const DEFAULT_DIAMETER: Record<DrumType, number> = { snare: 14, tom: 12, floor: 16, kick: 22 };

/** Lug pitch / center pitch : rapport de départ, À AJUSTER. */
export const LUG_RATIO = 1.5;
/** Peau de résonance : même cible que la frappe par défaut (à ajuster selon le son voulu). */
export const RESO_RATIO = 1;

export function defaultTargets(type: DrumType, diameter: number, head: Head): Targets {
  const c = nominalCenterHz(type, diameter) * (head === "reso" ? RESO_RATIO : 1);
  return { center: Math.round(c), lug: Math.round(c * LUG_RATIO) };
}

export function defaultAllTargets(type: DrumType, diameter: number): Record<Head, Targets> {
  return { batter: defaultTargets(type, diameter, "batter"), reso: defaultTargets(type, diameter, "reso") };
}

export function defaultDrum(type: DrumType = "snare"): Drum {
  const diameter = DEFAULT_DIAMETER[type];
  return { type, diameter, lugs: defaultLugs(type, diameter), head: "batter", targets: defaultAllTargets(type, diameter) };
}

export function drumSummary(d: Drum): string {
  return `${TYPE_LABEL[d.type]} ${d.diameter}"`;
}

// ---------- Presets personnels (localStorage) ----------

export interface UserPreset {
  id: string;
  name: string;
  drum: Drum;
}

export const PRESETS_KEY = "drumtuner.presets.v1";
