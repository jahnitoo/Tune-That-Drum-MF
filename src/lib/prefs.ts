// Préférences et presets persistés dans localStorage.
// Clés versionnées ; au chargement : fusion avec les défauts et bornage de chaque valeur lue,
// pour qu'une ancienne valeur hors limites ne casse rien.
import type { Mode } from "../dsp/detect";
import { SHAPE_POINTS, type RefSound } from "../dsp/reference";
import { DIAMETER_MAX, DIAMETER_MIN, type DrumType } from "../dsp/ranges";
import { defaultDrum, defaultTargets, HARMONICS, PRESETS_KEY, TYPES, type Drum, type Harmonic, type Head, type Targets, type UserPreset } from "./presets";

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
  /** Filtres HPF / LPF adaptatifs ; faux = signal brut (mode diagnostic). */
  filter: boolean;
  /** Frappes cohérentes nécessaires avant d'afficher une fréquence, en fenêtre glissante (défaut : 3). */
  hitsRequired: number;
  /** Décalage du rythme de frappe conseillé par la diode (ms, + = plus lent). 0 = rythme calculé pour le fût. */
  tempoOffsetMs: number;
  /** Tolérance entre frappes cohérentes, en % (seuil expérimental : ±2 %). */
  coherencePct: number;
  keepAwake: boolean;
  /** Écran zoom : EQ et spectrogramme séparés 50 / 50, ou combinés en un seul graphique. */
  zoomLayout: "split" | "combined";
  /** Écran zoom : axe resserré sur la bande H1–H2 (vrai) ou vue complète 30 Hz – 2 kHz (faux). */
  zoomBand: boolean;
  /**
   * Mesure automatique (détection de frappe, stabilisation, valeur figée 3 s, diode). Éteinte par défaut : on accorde
   * à l'œil sur l'EQ, avec le veto de l'oreille, et l'appli ne dit jamais « accordé ».
   */
  autoMeasure: boolean;
  /** RTA à maximum figé affiché sur les graphiques. */
  showMax: boolean;
  /** Remise à zéro automatique du maximum figé à chaque nouvelle frappe. */
  maxAuto: boolean;
  /** Références perso (« le son qui me plaît »), une par fût, diamètre, peau et mode. Les références laboratoire ne passent jamais ici. */
  refs: Record<string, RefSound>;
  deviceId: string;
  debug: boolean;
  /** Version des cibles par défaut (2 = guide Tune-Bot). Sert à migrer les anciennes cibles par défaut. */
  defaultsVersion: number;
}

/** Version actuelle des cibles par défaut. */
export const DEFAULTS_VERSION = 3;
// Historique : 2 = cibles du guide Tune-Bot ; 3 = 3 frappes en fenêtre glissante (au lieu de 5).

export const LIMITS = {
  diameter: [DIAMETER_MIN, DIAMETER_MAX],
  lugs: [4, 16],
  target: [30, 2000],
  skipMs: [10, 120],
  windowMs: [250, 400],
  hitsRequired: [2, 8],
  tempoOffsetMs: [-300, 700],
  coherencePct: [1, 5],
} as const;

export const DEFAULT_PREFS: Prefs = {
  drum: defaultDrum("snare"),
  drums: {},
  mode: "center",
  tolerance: "souple",
  skipMs: 40,
  windowMs: 300,
  filter: true,
  hitsRequired: 3,
  tempoOffsetMs: 0,
  coherencePct: 2,
  keepAwake: true,
  zoomLayout: "split",
  zoomBand: true,
  autoMeasure: false,
  showMax: true,
  maxAuto: true,
  refs: {},
  deviceId: "",
  debug: false,
  defaultsVersion: DEFAULTS_VERSION,
};

// Anciennes cibles par défaut (v0.1 à v0.3, estimations personnelles) : center 220 Hz pour une 14",
// 150 Hz pour un 12", 85 Hz pour un 16", 55 Hz pour une 22", en 1/diamètre ; lug = 1,5 × center.
const OLD_NOMINAL: Record<DrumType, number> = { snare: 220 * 14, tom: 150 * 12, floor: 85 * 16, kick: 55 * 22 };
function isOldDefault(type: DrumType, diameter: number, t: Targets): boolean {
  const c = OLD_NOMINAL[type] / diameter;
  return t.center === Math.round(c) && t.lug === Math.round(c * 1.5);
}

export const PREFS_KEY = "drumtuner.prefs.v1";

const num = (v: unknown, [lo, hi]: readonly [number, number], def: number, int = false): number => {
  if (typeof v !== "number" || !Number.isFinite(v)) return def;
  const c = Math.max(lo, Math.min(hi, v));
  return int ? Math.round(c) : c;
};
const oneOf = <T extends string>(v: unknown, allowed: readonly T[], def: T): T => (allowed.includes(v as T) ? (v as T) : def);
const bool = (v: unknown, def: boolean) => (typeof v === "boolean" ? v : def);

/** Sélection d'harmoniques : triée, sans doublon, jamais vide. Reprend l'ancien réglage à une seule harmonique (`harmonic`). */
export function sanitizeHarmonics(raw: unknown): Harmonic[] {
  const list = Array.isArray(raw) ? raw : raw === undefined || raw === null ? [] : [raw];
  const hs = [...new Set(list.filter((h): h is Harmonic => (HARMONICS as readonly unknown[]).includes(h)))].sort((a, b) => a - b);
  return hs.length ? hs : [1];
}

/**
 * `migrate` : remplace les cibles restées aux anciennes valeurs par défaut par celles du guide Tune-Bot.
 * Les cibles que vous avez modifiées ne sont jamais touchées.
 */
export function sanitizeDrum(raw: unknown, forceType?: DrumType, migrate = false): Drum {
  const d = (raw && typeof raw === "object" ? raw : {}) as Partial<Drum> & { targetCenter?: unknown; targetLug?: unknown };
  const type = forceType ?? oneOf<DrumType>(d.type, TYPES, "snare");
  const def = defaultDrum(type);
  const diameter = num(d.diameter, LIMITS.diameter, def.diameter, true);
  const tg = (d.targets && typeof d.targets === "object" ? d.targets : {}) as Partial<Record<Head, Partial<Targets>>>;
  const targets = (h: Head, legacy?: { center: unknown; lug: unknown }): Targets => {
    const base = defaultTargets(type, diameter, h);
    const t = tg[h] ?? legacy ?? {};
    const out = { center: num(t.center, LIMITS.target, base.center), lug: num(t.lug, LIMITS.target, base.lug) };
    return migrate && isOldDefault(type, diameter, out) ? base : out;
  };
  return {
    type,
    diameter,
    lugs: num(d.lugs, LIMITS.lugs, def.lugs, true),
    head: oneOf<Head>(d.head, ["batter", "reso"], "batter"),
    harmonics: sanitizeHarmonics(d.harmonics ?? (d as { harmonic?: unknown }).harmonic),
    // v0.2.0 stockait une seule paire targetCenter / targetLug : reprise comme cibles de la peau de frappe.
    targets: { batter: targets("batter", { center: d.targetCenter, lug: d.targetLug }), reso: targets("reso") },
  };
}

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Référence perso lue dans le stockage : null si quoi que ce soit est hors limites (on l'ignore plutôt que de planter). */
export function sanitizeRef(raw: unknown): RefSound | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Partial<RefSound>;
  if (!finite(r.f1) || r.f1 < 20 || r.f1 > 2000) return null;
  if (!finite(r.fLo) || !finite(r.fHi) || r.fLo < 10 || r.fHi > 4000 || r.fHi <= r.fLo * 1.2) return null;
  if (!Array.isArray(r.shape) || r.shape.length !== SHAPE_POINTS || !r.shape.every(finite)) return null;
  return {
    f1: r.f1,
    f2: finite(r.f2) && r.f2 >= 20 && r.f2 <= 4000 ? r.f2 : null,
    fLo: r.fLo,
    fHi: r.fHi,
    shape: r.shape.map((v) => Math.max(-60, Math.min(20, v))),
    at: finite(r.at) ? r.at : 0,
  };
}

function sanitizeRefs(raw: unknown): Record<string, RefSound> {
  const out: Record<string, RefSound> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>).slice(0, 64)) {
    const r = sanitizeRef(v);
    if (r && /^(snare|tom|floor|kick)\|\d+\|(batter|reso)\|(center|lug)$/.test(k)) out[k] = r;
  }
  return out;
}

export function sanitizePrefs(raw: unknown): Prefs {
  const p = (raw && typeof raw === "object" ? raw : {}) as Partial<Prefs>;
  const d = DEFAULT_PREFS;
  const version = typeof p.defaultsVersion === "number" ? p.defaultsVersion : 0;
  const migrate = version < 2; // anciennes cibles par défaut (estimations v0.1 à v0.3)
  const drum = sanitizeDrum(p.drum ?? d.drum, undefined, migrate);
  const rawDrums = (p.drums && typeof p.drums === "object" ? p.drums : {}) as Record<string, unknown>;
  const drums: Partial<Record<DrumType, Drum>> = {};
  for (const t of TYPES) if (rawDrums[t]) drums[t] = sanitizeDrum(rawDrums[t], t, migrate);
  return {
    drum,
    drums,
    mode: oneOf<Mode>(p.mode, ["center", "lug"], d.mode),
    tolerance: oneOf<Tolerance>(p.tolerance, ["souple", "normal", "strict"], d.tolerance),
    skipMs: num(p.skipMs, LIMITS.skipMs, d.skipMs, true),
    windowMs: num(p.windowMs, LIMITS.windowMs, d.windowMs, true),
    filter: bool(p.filter, d.filter),
    // Avant la v3, 5 frappes était le défaut : trop long, on passe à 3. Une valeur choisie à la main est conservée.
    hitsRequired: version < 3 && p.hitsRequired === 5 ? d.hitsRequired : num(p.hitsRequired, LIMITS.hitsRequired, d.hitsRequired, true),
    tempoOffsetMs: Math.round(num(p.tempoOffsetMs, LIMITS.tempoOffsetMs, d.tempoOffsetMs) / 50) * 50,
    coherencePct: Math.round(num(p.coherencePct, LIMITS.coherencePct, d.coherencePct) * 2) / 2,
    keepAwake: bool(p.keepAwake, d.keepAwake),
    zoomLayout: oneOf<"split" | "combined">(p.zoomLayout, ["split", "combined"], d.zoomLayout),
    zoomBand: bool(p.zoomBand, d.zoomBand),
    autoMeasure: bool(p.autoMeasure, d.autoMeasure),
    showMax: bool(p.showMax, d.showMax),
    maxAuto: bool(p.maxAuto, d.maxAuto),
    refs: sanitizeRefs(p.refs),
    deviceId: typeof p.deviceId === "string" ? p.deviceId : "",
    debug: bool(p.debug, d.debug),
    defaultsVersion: DEFAULTS_VERSION,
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
