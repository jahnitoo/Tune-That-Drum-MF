import { describe, expect, it } from "vitest";
import { DEFAULTS_VERSION, sanitizePrefs } from "../src/lib/prefs";
import { defaultDrum, defaultTargets } from "../src/lib/presets";

describe("accordage par défaut : guide Tune-Bot, batterie rock 22 / 14 / 12 / 16", () => {
  it("valeurs du guide aux diamètres de référence", () => {
    expect(defaultDrum("kick")).toMatchObject({ diameter: 22, targets: { batter: { center: 41.2, lug: 61 }, reso: { center: 41.2, lug: 91 } } });
    expect(defaultDrum("snare")).toMatchObject({ diameter: 14, targets: { batter: { center: 164.8, lug: 229 }, reso: { center: 164.8, lug: 343 } } });
    expect(defaultDrum("tom")).toMatchObject({ diameter: 12, targets: { batter: { center: 110, lug: 192.5 }, reso: { center: 110, lug: 192.5 } } });
    expect(defaultDrum("floor")).toMatchObject({ diameter: 16, targets: { batter: { center: 73.4, lug: 128 }, reso: { center: 73.4, lug: 128 } } });
  });
  it("autres diamètres extrapolés en 1/diamètre", () => {
    expect(defaultTargets("tom", 10, "batter")).toEqual({ center: 132, lug: 231 });
  });
});

describe("migration des anciennes cibles par défaut", () => {
  it("cibles restées aux anciennes valeurs par défaut (format v0.2) : remplacées", () => {
    const p = sanitizePrefs({ drum: { type: "snare", diameter: 14, lugs: 10, targetCenter: 220, targetLug: 330 } });
    expect(p.drum.targets.batter).toEqual({ center: 164.8, lug: 229 });
    expect(p.drum.targets.reso).toEqual({ center: 164.8, lug: 343 });
    expect(p.defaultsVersion).toBe(DEFAULTS_VERSION);
  });
  it("cibles anciennes par défaut (format v0.3) et mémoire par type : remplacées", () => {
    const old = { center: 150, lug: 225 };
    const p = sanitizePrefs({ drum: defaultDrum("snare"), drums: { tom: { type: "tom", diameter: 12, lugs: 6, head: "batter", targets: { batter: old, reso: old } } } });
    expect(p.drums.tom?.targets.batter).toEqual({ center: 110, lug: 192.5 });
  });
  it("cibles modifiées par l'utilisateur : conservées", () => {
    const p = sanitizePrefs({ drum: { type: "snare", diameter: 14, targetCenter: 200, targetLug: 300 } });
    expect(p.drum.targets.batter).toEqual({ center: 200, lug: 300 });
  });
  it("prefs déjà migrées : rien ne change, même si les valeurs ressemblent aux anciennes", () => {
    const t = { center: 220, lug: 330 };
    const p = sanitizePrefs({ defaultsVersion: 2, drum: { type: "snare", diameter: 14, targets: { batter: t, reso: t } } });
    expect(p.drum.targets.batter).toEqual(t);
  });
});

describe("sélection d'harmoniques et réglages de la v0.7.0", () => {
  it("six sélections proposées, triées ; combinaisons libellées H1 & H2…", async () => {
    const { HARMONIC_SETS, harmonicsLabel } = await import("../src/lib/presets");
    expect(HARMONIC_SETS).toEqual([[1], [2], [3], [1, 2], [2, 3], [1, 2, 3]]);
    expect(HARMONIC_SETS.map(harmonicsLabel)).toEqual(["H1", "H2", "H3", "H1 & H2", "H2 & H3", "H1 & H2 & H3"]);
  });
  it("la sélection est mémorisée avec le fût, triée, sans doublon, jamais vide", () => {
    const p = sanitizePrefs({ drum: { type: "kick", diameter: 22, harmonics: [3, 2, 3] } });
    expect(p.drum.harmonics).toEqual([2, 3]);
    expect(sanitizePrefs({ drum: { type: "kick", harmonics: [] } }).drum.harmonics).toEqual([1]);
    expect(sanitizePrefs({ drum: { type: "kick", harmonics: [9, "x"] } }).drum.harmonics).toEqual([1]);
    expect(sanitizePrefs({ drums: { tom: { type: "tom", harmonics: [1, 2, 3] } } }).drums.tom?.harmonics).toEqual([1, 2, 3]);
  });
  it("ancien réglage à une seule harmonique (v0.5 / v0.6) repris", () => {
    expect(sanitizePrefs({ drum: { type: "snare", harmonic: 2 } }).drum.harmonics).toEqual([2]);
    expect(sanitizePrefs({ drum: { type: "snare", harmonic: 7 } }).drum.harmonics).toEqual([1]);
    expect(defaultDrum("kick").harmonics).toEqual([1]);
  });
  it("3 frappes par défaut ; l'ancien défaut (5) est migré, un choix explicite est conservé", () => {
    expect(sanitizePrefs({}).hitsRequired).toBe(3);
    expect(sanitizePrefs({ defaultsVersion: 2, hitsRequired: 5 }).hitsRequired).toBe(3);
    expect(sanitizePrefs({ hitsRequired: 5 }).hitsRequired).toBe(3); // très anciennes prefs sans version
    expect(sanitizePrefs({ defaultsVersion: 2, hitsRequired: 4 }).hitsRequired).toBe(4);
    expect(sanitizePrefs({ defaultsVersion: 3, hitsRequired: 5 }).hitsRequired).toBe(5);
    expect(sanitizePrefs({ defaultsVersion: 3, hitsRequired: 99 }).hitsRequired).toBe(8);
    expect(sanitizePrefs({ defaultsVersion: 3, hitsRequired: 1 }).hitsRequired).toBe(2);
    expect(sanitizePrefs({}).defaultsVersion).toBe(DEFAULTS_VERSION);
    expect(DEFAULTS_VERSION).toBe(3);
  });
  it("la migration des cibles ne se rejoue pas : des valeurs tapées à la main restent, une fois en v2 ou plus", () => {
    const t = { center: 220, lug: 330 };
    const p = sanitizePrefs({ defaultsVersion: 3, drum: { type: "snare", diameter: 14, targets: { batter: t, reso: t } } });
    expect(p.drum.targets.batter).toEqual(t);
  });
  it("décalage du rythme de frappe : borné et arrondi à 50 ms", () => {
    expect(sanitizePrefs({}).tempoOffsetMs).toBe(0);
    expect(sanitizePrefs({ tempoOffsetMs: 130 }).tempoOffsetMs).toBe(150);
    expect(sanitizePrefs({ tempoOffsetMs: -9999 }).tempoOffsetMs).toBe(-300);
    expect(sanitizePrefs({ tempoOffsetMs: 9999 }).tempoOffsetMs).toBe(700);
    expect(sanitizePrefs({ tempoOffsetMs: "x" }).tempoOffsetMs).toBe(0);
  });
});

describe("références perso et mesure automatique (v0.8.0)", () => {
  const goodShape = Array.from({ length: 128 }, (_, i) => -i * 0.2);
  const good = { f1: 168, f2: 361, fLo: 100, fHi: 437, shape: goodShape, at: 1700000000000 };
  const key = "snare|14|batter|center";

  it("mesure automatique éteinte par défaut, zoom en bande, max figé affiché, RAZ auto", () => {
    const p = sanitizePrefs({});
    expect(p.autoMeasure).toBe(false);
    expect(p.zoomBand).toBe(true);
    expect(p.showMax).toBe(true);
    expect(p.maxAuto).toBe(true);
    expect(p.refs).toEqual({});
  });
  it("réglages choisis conservés", () => {
    const p = sanitizePrefs({ autoMeasure: true, zoomBand: false, showMax: false, maxAuto: false });
    expect([p.autoMeasure, p.zoomBand, p.showMax, p.maxAuto]).toEqual([true, false, false, false]);
  });
  it("une référence perso valide est conservée", () => {
    const p = sanitizePrefs({ refs: { [key]: good } });
    expect(p.refs[key]).toMatchObject({ f1: 168, f2: 361, fLo: 100, fHi: 437, at: 1700000000000 });
    expect(p.refs[key].shape).toHaveLength(128);
  });
  it("une référence abîmée (valeurs hors limites, forme de la mauvaise taille, clé inconnue) est ignorée, sans rien casser", () => {
    const p = sanitizePrefs({
      refs: {
        [key]: { ...good, f1: "x" },
        "snare|14|batter|lug": { ...good, shape: [1, 2, 3] },
        "tom|12|reso|center": { ...good, fHi: 90 },
        bidon: good,
        "kick|22|batter|center": { ...good, shape: goodShape.map((v, i) => (i === 3 ? NaN : v)) },
      },
    });
    expect(p.refs).toEqual({});
    expect(sanitizePrefs({ refs: "oups" }).refs).toEqual({});
    expect(sanitizePrefs({ refs: [good] }).refs).toEqual({});
  });
  it("H2 absent ou hors limites : H1 et la forme sont gardés", () => {
    expect(sanitizePrefs({ refs: { [key]: { ...good, f2: null } } }).refs[key].f2).toBeNull();
    expect(sanitizePrefs({ refs: { [key]: { ...good, f2: 99999 } } }).refs[key].f2).toBeNull();
  });
  it("les valeurs de la forme sont bornées", () => {
    const wild = goodShape.map((_, i) => (i % 2 ? 500 : -500));
    const s = sanitizePrefs({ refs: { [key]: { ...good, shape: wild } } }).refs[key].shape;
    expect(Math.max(...s)).toBeLessThanOrEqual(20);
    expect(Math.min(...s)).toBeGreaterThanOrEqual(-60);
  });
  it("les références laboratoire (cibles) ne dépendent jamais des références perso", () => {
    const a = sanitizePrefs({ drum: defaultDrum("snare") });
    const b = sanitizePrefs({ drum: defaultDrum("snare"), refs: { [key]: good } });
    expect(b.drum.targets).toEqual(a.drum.targets);
  });
});
