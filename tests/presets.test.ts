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
