import { describe, expect, it } from "vitest";
import { cents } from "../src/dsp/cents";
import { combineBands, MIN_BANDS_COMBINED, type BandInput } from "../src/dsp/combine";
import { HitAnalyzer, type HitResult } from "../src/dsp/pipeline";
import { analysisPlan, harmonicBands, searchRange } from "../src/dsp/ranges";
import { synthDrum } from "../src/dsp/synthDrum";

const REF = 164.8;
const band = (h: number, freq: number | null, confidence = 0.9, accepted = freq !== null): BandInput => ({ h, freq, confidence, accepted, reason: freq === null ? "aucun pic dans la plage" : undefined });
const at = (h: number, dev: number) => REF * h * Math.pow(2, dev / 1200); // fréquence à `dev` cents de la référence × h

describe("combinaison des harmoniques sur une frappe", () => {
  it("une seule harmonique : la fréquence réellement mesurée, sans conversion", () => {
    const m = combineBands([band(2, 331.2)], REF, [2]);
    expect(m.accepted).toBe(true);
    expect(m.freq).toBe(331.2);
    expect(m.parts).toEqual([{ h: 2, freq: 331.2 }]);
  });
  it("une seule harmonique non détectée : rejetée avec la raison", () => {
    const m = combineBands([band(2, null)], REF, [2]);
    expect(m.accepted).toBe(false);
    expect(m.reason).toContain("aucun pic");
  });
  it("H1 & H2 : médiane des écarts à chaque référence, ramenée à l'échelle de H1", () => {
    const m = combineBands([band(1, at(1, 0)), band(2, at(2, 10))], REF, [1, 2]);
    expect(m.accepted).toBe(true);
    expect(cents(m.freq, REF)).toBeCloseTo(5, 6); // médiane de 0 et +10 cents
  });
  it("H1 & H2 & H3 : une harmonique aberrante ne déplace pas la mesure (médiane)", () => {
    const m = combineBands([band(1, at(1, 0)), band(2, at(2, 4)), band(3, at(3, 400))], REF, [1, 2, 3]);
    expect(cents(m.freq, REF)).toBeCloseTo(4, 6);
    const m2 = combineBands([band(1, at(1, -20)), band(2, at(2, 0)), band(3, at(3, 30))], REF, [1, 2, 3]);
    expect(cents(m2.freq, REF)).toBeCloseTo(0, 6);
  });
  it("un fût désaccordé de +51 cents sur toutes les harmoniques : +51 cents en combiné", () => {
    const m = combineBands([1, 2, 3].map((h) => band(h, at(h, 51))), REF, [1, 2, 3]);
    expect(cents(m.freq, REF)).toBeCloseTo(51, 6);
  });
  it("au moins 2 harmoniques détectées : le grave manquant (grosse caisse) ne bloque pas, mais une seule ne suffit pas", () => {
    expect(MIN_BANDS_COMBINED).toBe(2);
    const ok = combineBands([band(1, null), band(2, at(2, 3)), band(3, at(3, 3))], REF, [1, 2, 3]);
    expect(ok.accepted).toBe(true);
    expect(cents(ok.freq, REF)).toBeCloseTo(3, 6);
    const one = combineBands([band(1, null), band(2, at(2, 3)), band(3, null)], REF, [1, 2, 3]);
    expect(one.accepted).toBe(false);
    expect(one.reason).toBe("1 harmonique sur 3 détectée");
    const pair = combineBands([band(1, null), band(2, at(2, 3))], REF, [1, 2]);
    expect(pair.accepted).toBe(false);
    const none = combineBands([band(1, null), band(2, null)], REF, [1, 2]);
    expect(none.accepted).toBe(false);
    expect(none.reason).toContain("aucun pic");
  });
  it("jamais de division par h : un mode à 2,136 × (non harmonique) pèse comme un écart, pas comme un fondamental", () => {
    // H2 tombe sur le mode (2,1) de la peau, à +113 cents de « ×2 » : l'écart reste visible dans la médiane.
    const m = combineBands([band(1, REF), band(2, REF * 2.136)], REF, [1, 2]);
    expect(cents(m.freq, REF)).toBeCloseTo((0 + cents(REF * 2.136, REF * 2)) / 2, 6);
    expect(cents(m.freq, REF)).toBeGreaterThan(50);
  });
  it("frappe analysée avec un autre réglage : rejetée plutôt que mélangée", () => {
    expect(combineBands([band(1, REF)], REF, [1, 2]).accepted).toBe(false);
    expect(combineBands([band(1, REF), band(2, 2 * REF), band(3, 3 * REF)], REF, [1, 2]).accepted).toBe(false);
  });
  it("plus d'harmoniques retenues, plus de confiance", () => {
    const two = combineBands([band(1, null), band(2, at(2, 0)), band(3, at(3, 0))], REF, [1, 2, 3]);
    const three = combineBands([band(1, at(1, 0)), band(2, at(2, 0)), band(3, at(3, 0))], REF, [1, 2, 3]);
    expect(three.confidence).toBeGreaterThan(two.confidence);
  });
});

describe("plages par harmonique", () => {
  it("une seule harmonique : exactement la plage de recherche habituelle", () => {
    const [b] = harmonicBands("snare", 14, "center", 200, [2]);
    expect(b).toEqual({ h: 2, ...searchRange("snare", 14, "center", 200, 2) });
  });
  it("H1 & H2 & H3 : trois plages contiguës, sans chevauchement, qui contiennent chacune leur référence", () => {
    const bs = harmonicBands("snare", 14, "center", REF, [1, 2, 3]);
    expect(bs.map((b) => b.h)).toEqual([1, 2, 3]);
    for (const b of bs) {
      expect(REF * b.h).toBeGreaterThan(b.fMin);
      expect(REF * b.h).toBeLessThan(b.fMax);
    }
    for (let i = 0; i < bs.length - 1; i++) expect(bs[i].fMax).toBeLessThanOrEqual(bs[i + 1].fMin + 1e-9);
  });
  it("H1 & H2 et H2 & H3 : ordre des harmoniques indifférent, doublons ignorés", () => {
    expect(harmonicBands("kick", 22, "center", 41.2, [2, 1, 2]).map((b) => b.h)).toEqual([1, 2]);
    expect(harmonicBands("kick", 22, "center", 41.2, [3, 2]).map((b) => b.h)).toEqual([2, 3]);
  });
  it("le plan couvre l'union des plages : filtres plus larges qu'une harmonique seule", () => {
    const all = analysisPlan("snare", 14, "center", REF, [1, 2, 3]);
    const h2 = analysisPlan("snare", 14, "center", REF, 2);
    expect(all.bands).toHaveLength(3);
    expect(all.lpf).toBeGreaterThan(h2.lpf);
    expect(all.hpf).toBeLessThan(h2.hpf);
    expect(all.hpf).toBeLessThan(all.fMin);
    expect(all.lpf).toBeGreaterThan(all.fMax);
    expect(all.fMin).toBe(Math.min(...all.bands.map((b) => b.fMin)));
  });
  it("grosse caisse : la plage la plus basse reste au-dessus de 30 Hz", () => {
    expect(Math.min(...analysisPlan("kick", 22, "center", 41.2, [1, 2, 3]).bands.map((b) => b.fMin))).toBeGreaterThanOrEqual(30);
  });
});

function run(x: Float32Array, plan: ReturnType<typeof analysisPlan>): HitResult[] {
  const a = new HitAnalyzer({ sampleRate: 48000, mode: "center", fMin: plan.fMin, fMax: plan.fMax, bands: plan.bands, filter: { hpf: plan.hpf, lpf: plan.lpf } });
  const out: HitResult[] = [];
  for (let i = 0; i < x.length; i += 128) out.push(...a.push(x.subarray(i, i + 128)));
  return out;
}
const harmonicDrum = [
  { ratio: 1, amp: 1, tau: 0.35 },
  { ratio: 2, amp: 0.8, tau: 0.3 },
  { ratio: 3, amp: 0.6, tau: 0.25 },
];

describe("harmoniques combinées dans la chaîne de mesure", () => {
  it("une frappe, trois plages, une seule analyse : chaque harmonique est mesurée à ±1 cent", () => {
    const plan = analysisPlan("snare", 14, "center", REF, [1, 2, 3]);
    const r = run(synthDrum({ f0: REF, modes: harmonicDrum, duration: 1.2 }), plan);
    expect(r).toHaveLength(1);
    expect(r[0].bands.map((b) => b.h)).toEqual([1, 2, 3]);
    for (const b of r[0].bands) {
      expect(b.accepted, `H${b.h}`).toBe(true);
      expect(Math.abs(cents(b.freq!, REF * b.h)), `H${b.h}`).toBeLessThan(1);
    }
    const m = combineBands(r[0].bands, REF, [1, 2, 3]);
    expect(Math.abs(cents(m.freq, REF))).toBeLessThan(1);
  });
  it("fût accordé 51 cents trop haut : toutes les harmoniques suivent, le combiné aussi", () => {
    const f0 = REF * Math.pow(2, 51 / 1200);
    const plan = analysisPlan("snare", 14, "center", REF, [1, 2, 3]);
    const r = run(synthDrum({ f0, modes: harmonicDrum, duration: 1.2 }), plan);
    const m = combineBands(r[0].bands, REF, [1, 2, 3]);
    expect(Math.abs(cents(m.freq, REF) - 51)).toBeLessThan(1);
  });
  it("grosse caisse dont le micro n'entend pas le fondamental : H1 absente, H2 & H3 tiennent la mesure", () => {
    const f0 = 41.2;
    const plan = analysisPlan("kick", 22, "center", f0, [1, 2, 3]);
    const modes = [
      { ratio: 2, amp: 1, tau: 0.35 },
      { ratio: 3, amp: 0.7, tau: 0.3 },
    ];
    const r = run(synthDrum({ f0, modes, duration: 1.5 }), plan);
    expect(r).toHaveLength(1);
    expect(r[0].bands.find((b) => b.h === 1)!.accepted).toBe(false);
    const m = combineBands(r[0].bands, f0, [1, 2, 3]);
    expect(m.accepted).toBe(true);
    expect(Math.abs(cents(m.freq, f0))).toBeLessThan(1);
    expect(m.parts.map((p) => p.h)).toEqual([2, 3]);
  });
  it("une seule plage reste le comportement d'avant (un seul résultat)", () => {
    const plan = analysisPlan("snare", 14, "center", REF, 1);
    const a = new HitAnalyzer({ sampleRate: 48000, mode: "center", fMin: plan.fMin, fMax: plan.fMax });
    const out: HitResult[] = [];
    const x = synthDrum({ f0: REF });
    for (let i = 0; i < x.length; i += 128) out.push(...a.push(x.subarray(i, i + 128)));
    expect(out[0].bands).toHaveLength(1);
    expect(out[0].bands[0].freq).toBe(out[0].freq);
  });
});
