import { describe, expect, it } from "vitest";
import { geometry, STACKED_EQ_PX, STACKED_TOTAL_PX, STACKED_WATERFALL_PX } from "../src/components/Spectrogram";

describe("géométrie du spectrogramme", () => {
  it("écran principal : EQ 192 px et waterfall 300 px, soit le triple de la v0.5.0 (64 et ~100 px)", () => {
    expect(STACKED_EQ_PX).toBe(3 * 64);
    expect(STACKED_WATERFALL_PX).toBe(300);
    expect(STACKED_TOTAL_PX).toBe(192 + 16 + 300);
    const g = geometry({ kind: "stacked", eqPx: STACKED_EQ_PX }, STACKED_TOTAL_PX, 1);
    expect(g.eqH).toBe(192);
    expect(g.wfH).toBe(300);
    expect(g.wfTop).toBe(192 + 16);
    expect(g.eqH + 16 + g.wfH).toBe(STACKED_TOTAL_PX);
  });
  it("à tous les ratios de pixels, les zones remplissent exactement le canvas", () => {
    for (const dpr of [1, 1.5, 2]) {
      const H = Math.round(STACKED_TOTAL_PX * dpr);
      const g = geometry({ kind: "stacked", eqPx: STACKED_EQ_PX }, H, dpr);
      expect(g.eqH + Math.round(16 * dpr) + g.wfH).toBe(H);
    }
  });
  it("50 / 50 : EQ et waterfall de même hauteur (à 1 pixel près), quelle que soit la hauteur de l'écran", () => {
    for (const H of [400, 538, 540, 777, 1100, 1401]) {
      const g = geometry({ kind: "half" }, H, 1);
      expect(Math.abs(g.eqH - g.wfH)).toBeLessThanOrEqual(1);
      expect(g.eqH + 16 + g.wfH).toBe(H);
      expect(g.axisY).toBe(g.eqH);
    }
    const g2 = geometry({ kind: "half" }, 1076, 2);
    expect(Math.abs(g2.eqH - g2.wfH)).toBeLessThanOrEqual(1);
  });
  it("combiné : un seul graphique, le spectre est tracé dans le bas du waterfall", () => {
    const g = geometry({ kind: "overlay" }, 600, 1);
    expect(g.axisY).toBe(0);
    expect(g.wfTop).toBe(16);
    expect(g.wfH).toBe(600 - 16);
    expect(g.eqTop + g.eqH).toBe(600); // la courbe repose sur le bas du graphique
    expect(g.eqTop).toBeGreaterThan(g.wfTop);
    expect(g.gridH).toBe(g.wfH);
  });
});
