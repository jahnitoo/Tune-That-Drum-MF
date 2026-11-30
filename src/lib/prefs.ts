// Préférences et presets persistés dans localStorage.
// Clés versionnées ; au chargement : fusion avec les défauts et bornage de chaque valeur lue,
// pour qu'une ancienne valeur hors limites ne casse rien.
import type { Mode } from "../dsp/detect";
import { DIAMETER_MAX, DIAMETER_MIN, type DrumType } from "../dsp/ranges";
import { defaultDrum, defaultTargets, PRESETS_KEY, TYPES, type Drum, type Head, type Targets, type UserPreset } from "./presets";

export type Tolerance = "souple" | "normal" | "strict";

/** Tolérance de justesse (± cents) : zone verte "ACCORDÉ". */
export const TOLERANCE_CENTS: Record<Tolerance, number> = { souple: 6, normal: 3, strict: 1.5 };
export const TOLERANCE_LABEL: Record<Tolerance, string> = { souple: "Souple", normal: "Normal", strict: "Strict" };

export interface Prefs {
  /** Fût en cours. */
  drum: Drum;
  /** Dernière configuration de chaque type de fût, retrouvée en passant d'un type à l'autre par les flèches. */
  drums: Partial<Record<DrumType, Drum>>;
  mode: Mode;
  tolerance: Tolerance;
  /** Attente après l'attaque avant la fenêtre d'analyse (ms). */
  skipMs: number;
  /** Durée de la fenêtre d'analyse (ms). */
  windowMs: number;
  /** Passer au tirant suivant après chaque mesure en mode lug. */
  autoAdvance: boolean;
  keepAwake: boolean;
  deviceId: string;
  debug: boolean;
  /** Mesures par tirant (Hz), null = pas encore mesuré. */
  lugFreqs: (number | null)[];
}

export const LIMITS = {
  diameter: [DIAMETER_MIN, DIAMETER_MAX],
  lugs: [4, 16],
  target: [30, 2000],
  skipMs: [10, 120],
  windowMs: [250, 400],
} as const;

export const DEFAULT_PREFS: Prefs = {
  drum: defaultDrum("snare"),
  drums: {},
  mode: "center",
  tolerance: "souple",
  skipMs: 40,
  windowMs: 300,
  autoAdvance: true,
  keepAwake: true,
  deviceId: "",
  debug: false,
  lugFreqs: [],
};

export const PREFS_KEY = "drumtuner.prefs.v1";

const num = (v: unknown, [lo, hi]: readonly [number, number], def: number, int = false): number => {
  if (typeof v !== "number" || !Number.isFinite(v)) return def;
  const c = Math.max(lo, Math.min(hi, v));
  return int ? Math.round(c) : c;
};
const oneOf = <T extends string>(v: unknown, allowed: readonly T[], def: T): T => (allowed.includes(v as T) ? (v as T) : def);
const bool = (v: unknown, def: boolean) => (typeof v === "boolean" ? v : def);

export function sanitizeDrum(raw: unknown, forceType?: DrumType): Drum {
  const d = (raw && typeof raw === "object" ? raw : {}) as Partial<Drum> & { targetCenter?: unknown; targetLug?: unknown };
  const type = forceType ?? oneOf<DrumType>(d.type, TYPES, "snare");
  const def = defaultDrum(type);
  const diameter = num(d.diameter, LIMITS.diameter, def.diameter, true);
  const tg = (d.targets && typeof d.targets === "object" ? d.targets : {}) as Partial<Record<Head, Partial<Targets>>>;
  const targets = (h: Head, legacy?: { center: unknown; lug: unknown }): Targets => {
    const base = defaultTargets(type, diameter, h);
    const t = tg[h] ?? legacy ?? {};
    return { center: num(t.center, LIMITS.target, base.center), lug: num(t.lug, LIMITS.target, base.lug) };
  };
  return {
    type,
    diameter,
    lugs: num(d.lugs, LIMITS.lugs, def.lugs, true),
    head: oneOf<Head>(d.head, ["batter", "reso"], "batter"),
    // v0.2.0 stockait une seule paire targetCenter / targetLug : reprise comme cibles de la peau de frappe.
    targets: { batter: targets("batter", { center: d.targetCenter, lug: d.targetLug }), reso: targets("reso") },
  };
}

export function sanitizePrefs(raw: unknown): Prefs {
  const p = (raw && typeof raw === "object" ? raw : {}) as Partial<Prefs>;
  const d = DEFAULT_PREFS;
  const drum = sanitizeDrum(p.drum ?? d.drum);
  const lugFreqs = Array.from({ length: drum.lugs }, (_, i) => {
    const v = Array.isArray(p.lugFreqs) ? p.lugFreqs[i] : null;
    return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null;
  });
  const rawDrums = (p.drums && typeof p.drums === "object" ? p.drums : {}) as Record<string, unknown>;
  const drums: Partial<Record<DrumType, Drum>> = {};
  for (const t of TYPES) if (rawDrums[t]) drums[t] = sanitizeDrum(rawDrums[t], t);
  return {
    drum,
    drums,
    mode: oneOf<Mode>(p.mode, ["center", "lug"], d.mode),
    tolerance: oneOf<Tolerance>(p.tolerance, ["souple", "normal", "strict"], d.tolerance),
    skipMs: num(p.skipMs, LIMITS.skipMs, d.skipMs, true),
    windowMs: num(p.windowMs, LIMITS.windowMs, d.windowMs, true),
    autoAdvance: bool(p.autoAdvance, d.autoAdvance),
    keepAwake: bool(p.keepAwake, d.keepAwake),
    deviceId: typeof p.deviceId === "string" ? p.deviceId : "",
    debug: bool(p.debug, d.debug),
    lugFreqs,
  };
}

function read(key: string): unknown {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : undefined;
  } catch {
    return undefined;
  }
}
function write(key: string, v: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* stockage indisponible : l'appli marche quand même */
  }
}

export const loadPrefs = (): Prefs => sanitizePrefs(read(PREFS_KEY));
export const savePrefs = (p: Prefs): void => write(PREFS_KEY, p);

export function loadPresets(): UserPreset[] {
  const raw = read(PRESETS_KEY);
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((p) => p && typeof p === "object" && typeof p.name === "string")
    .slice(0, 100)
    .map((p, i) => ({ id: typeof p.id === "string" ? p.id : `p${i}`, name: String(p.name).slice(0, 60), drum: sanitizeDrum(p.drum) }));
}
export const savePresets = (list: UserPreset[]): void => write(PRESETS_KEY, list);
