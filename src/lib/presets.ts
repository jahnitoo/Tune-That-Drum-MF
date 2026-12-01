// Fréquences cibles par défaut et presets personnels.
//
// MVP : un seul accordage, celui d'une batterie rock standard 22 / 14 / 12 / 16, repris du guide
// officiel Tune-Bot : « Drum-Set Tuning Guide », © Overtone Labs 2012,
// https://tune-bot.com/tunebottuningguide.pdf
//   - Grosse caisse 22" : tableau « Bass Drum Tuning », ligne 22" 1E : fondamental 41,2 Hz,
//     lug frappe 61 Hz, lug réso 91 Hz (réso une quinte au-dessus).
//   - Caisse claire 14" : tableau « Lug-Frequencies for a typical 14" Snare Drum », ligne 3E :
//     fondamental 164,8 Hz, lug frappe 229 Hz, lug timbre 343 Hz (quinte juste).
//   - Toms 12" et 16" : « Table 1 », colonne 2 toms en quinte juste : 2A 110 Hz et 2D 73,4 Hz.
//     Peaux réglées en « Maximum Resonance » : les deux lugs à 1,75 × le fondamental
//     (192,5 Hz et 128 Hz).
// Le fondamental (center pitch) est le même quelle que soit la peau frappée : seuls les lugs diffèrent.
// Les autres diamètres sont extrapolés en 1/diamètre à partir de ces valeurs (non couverts par le MVP).
import type { Mode } from "../dsp/detect";
import type { DrumType } from "../dsp/ranges";

export type Head = "batter" | "reso";

export interface Targets {
  /** Cible en mode center pitch (Hz). */
  center: number;
  /** Cible en mode lug pitch (Hz). */
  lug: number;
}

/** Harmonique de référence : la cible est multipliée par 1, 2 ou 3. */
export type Harmonic = 1 | 2 | 3;
export const HARMONICS: Harmonic[] = [1, 2, 3];

/** Les six sélections proposées : une harmonique, ou une combinaison pour fiabiliser la mesure. */
export const HARMONIC_SETS: Harmonic[][] = [[1], [2], [3], [1, 2], [2, 3], [1, 2, 3]];

export const sameSet = (a: Harmonic[], b: Harmonic[]) => a.length === b.length && a.every((h, i) => h === b[i]);

/** "H2", "H1 & H2", "H1 & H2 & H3". */
export const harmonicsLabel = (hs: Harmonic[]) => hs.map((h) => `H${h}`).join(" & ");

export interface Drum {
  type: DrumType;
  diameter: number;
  lugs: number;
  /** Peau en cours d'accordage. */
  head: Head;
  /**
   * Harmonique(s) mesurée(s) : H1 = la cible, H2 = ×2, H3 = ×3, seules ou combinées (H1 & H2, H2 & H3,
   * H1 & H2 & H3) pour fiabiliser la mesure. À monter quand le micro n'entend pas les graves (grosse
   * caisse, tom basse). Triées, jamais vides. Mémorisées avec chaque fût.
   */
  harmonics: Harmonic[];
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

/** Accordage Tune-Bot de référence (voir l'en-tête du fichier), au diamètre habituel de chaque type. */
export const TUNEBOT: Record<DrumType, { diameter: number; center: number; lug: Record<Head, number> }> = {
  kick: { diameter: 22, center: 41.2, lug: { batter: 61, reso: 91 } },
  snare: { diameter: 14, center: 164.8, lug: { batter: 229, reso: 343 } },
  tom: { diameter: 12, center: 110, lug: { batter: 192.5, reso: 192.5 } },
  floor: { diameter: 16, center: 73.4, lug: { batter: 128, reso: 128 } },
};

export function defaultTargets(type: DrumType, diameter: number, head: Head): Targets {
  const ref = TUNEBOT[type];
  // Diamètre de référence : valeurs du guide telles quelles. Sinon extrapolation en 1/diamètre.
  const k = ref.diameter / diameter;
  return { center: round1(ref.center * k), lug: round1(ref.lug[head] * k) };
}

export function defaultAllTargets(type: DrumType, diameter: number): Record<Head, Targets> {
  return { batter: defaultTargets(type, diameter, "batter"), reso: defaultTargets(type, diameter, "reso") };
}

export function defaultDrum(type: DrumType = "snare"): Drum {
  const diameter = DEFAULT_DIAMETER[type];
  return { type, diameter, lugs: defaultLugs(type, diameter), head: "batter", harmonics: [1], targets: defaultAllTargets(type, diameter) };
}

// ---------- Table des fréquences de référence : H1, H2, H3 ----------
//
// Ce sont des références THÉORIQUES (cible × 1, × 2, × 3). Les modes d'une peau ne sont pas des multiples
// exacts du fondamental (≈ 1,59 f, 2,14 f, 2,30 f, 2,65 f) : ce qu'on mesure autour de H2 ou H3 est la
// composante réellement présente, et l'écart affiché est un écart à cette référence, pas au fondamental.

export const round1 = (v: number) => Math.round(v * 10) / 10;

export interface Harmonics {
  h1: number;
  h2: number;
  h3: number;
}

/** H1 = référence, H2 = ×2, H3 = ×3 (arrondis au dixième de Hz). */
export function harmonics(ref: number): Harmonics {
  return { h1: round1(ref), h2: round1(ref * 2), h3: round1(ref * 3) };
}

export function harmonicHz(ref: number, h: Harmonic): number {
  return round1(ref * h);
}

/** Fréquence de référence (H1) selon le mode et la peau sélectionnés. */
export function refFor(drum: Drum, mode: Mode, head: Head = drum.head): number {
  return mode === "center" ? drum.targets[head].center : drum.targets[head].lug;
}

/** Fréquences visées : référence × chaque harmonique choisie (une par harmonique sélectionnée). */
export function targetsFor(drum: Drum, mode: Mode): number[] {
  const ref = refFor(drum, mode);
  return drum.harmonics.map((h) => harmonicHz(ref, h));
}

export type TableKey = "centerBatter" | "centerReso" | "lugBatter" | "lugReso";

export interface TableRow extends Harmonics {
  key: TableKey;
  label: string;
}

/** Les quatre références d'un fût (center frappe, center réso, lug frappe, lug réso), chacune en H1 / H2 / H3. */
export function frequencyTable(drum: Drum): TableRow[] {
  const rows: [TableKey, string, number][] = [
    ["centerBatter", "Center frappe", drum.targets.batter.center],
    ["centerReso", "Center réso", drum.targets.reso.center],
    ["lugBatter", "Lug frappe", drum.targets.batter.lug],
    ["lugReso", "Lug réso", drum.targets.reso.lug],
  ];
  return rows.map(([key, label, ref]) => ({ key, label, ...harmonics(ref) }));
}

/** "164.8" ou "61" : une décimale seulement si utile. */
export const fmtHz = (v: number): string => (Number.isInteger(v) ? String(v) : v.toFixed(1));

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
