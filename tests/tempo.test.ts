import { describe, expect, it } from "vitest";
import { TEMPO_MAX_MS, TEMPO_MIN_MS, tapIntervalMs } from "../src/dsp/tempo";

describe("rythme de frappe conseillé (diode)", () => {
  it("plus la fréquence visée est basse, plus on attend", () => {
    const kick = tapIntervalMs(41.2);
    const floor = tapIntervalMs(73.4);
    const tom = tapIntervalMs(110);
    const snare = tapIntervalMs(164.8);
    const snareLug = tapIntervalMs(229);
    expect(kick).toBeGreaterThan(floor);
    expect(floor).toBeGreaterThan(tom);
    expect(tom).toBeGreaterThan(snare);
    expect(snare).toBeGreaterThan(snareLug);
  });
  it("valeurs de départ pour la batterie rock 22 / 14 / 12 / 16", () => {
    expect(tapIntervalMs(41.2)).toBe(1500);
    expect(tapIntervalMs(73.4)).toBe(1250);
    expect(tapIntervalMs(110)).toBe(1050);
    expect(tapIntervalMs(164.8)).toBe(900);
  });
  it("toujours entre 700 et 2000 ms, arrondi à 50 ms", () => {
    for (const f of [10, 25, 41.2, 100, 330, 1000, 2000]) {
      const t = tapIntervalMs(f);
      expect(t).toBeGreaterThanOrEqual(TEMPO_MIN_MS);
      expect(t).toBeLessThanOrEqual(TEMPO_MAX_MS);
      expect(t % 50).toBe(0);
    }
  });
  it("jamais plus rapide que ce que l'analyse peut suivre (~360 ms par frappe)", () => {
    expect(TEMPO_MIN_MS).toBeGreaterThan(360 * 1.5);
    expect(tapIntervalMs(5000, -5000)).toBeGreaterThanOrEqual(500);
  });
  it("décalage réglable par l'utilisateur", () => {
    expect(tapIntervalMs(164.8, 200)).toBe(1100);
    expect(tapIntervalMs(164.8, -200)).toBe(700);
    expect(tapIntervalMs(41.2, 9999)).toBe(3000);
  });
});
