import { describe, expect, it } from "vitest";
import { cents } from "../src/dsp/cents";
import { BandFilter } from "../src/dsp/filter";
import { HitAnalyzer, type HitResult } from "../src/dsp/pipeline";
import { analysisPlan, searchRange } from "../src/dsp/ranges";
import { rng, synthDrum } from "../src/dsp/synthDrum";

const SR = 48000;
const sine = (f: number, n = SR) => Float32Array.from({ length: n }, (_, i) => Math.sin((2 * Math.PI * f * i) / SR));
/** Gain mesuré (dB) d'une sinusoïde après filtrage, sur la seconde moitié (régime établi). */
function gainDb(filter: BandFilter, f: number): number {
  const x = sine(f);
  const y = new Float32Array(x.length);
  filter.process(x, y);
  const rms = (a: Float32Array) => Math.sqrt(a.subarray(a.length >> 1).reduce((s, v) => s + v * v, 0) / (a.length >> 1));
  return 20 * Math.log10(rms(y) / rms(x));
}

describe("filtres HPF / LPF (Butterworth ordre 4)", () => {
  it("HPF : −3 dB à la coupure, ≥ 40 dB d'atténuation à 2 octaves en dessous, bande passante plate", () => {
    const f = new BandFilter(SR);
    f.configure(100, null);
    expect(gainDb(f, 100)).toBeCloseTo(-3, 0);
    f.reset();
    expect(gainDb(f, 25)).toBeLessThan(-40);
    f.reset();
    expect(Math.abs(gainDb(f, 400))).toBeLessThan(0.1);
  });
  it("LPF : −3 dB à la coupure, ≥ 40 dB d'atténuation à 2 octaves au-dessus, bande passante plate", () => {
    const f = new BandFilter(SR);
    f.configure(null, 400);
    expect(gainDb(f, 400)).toBeCloseTo(-3, 0);
    f.reset();
    expect(gainDb(f, 1600)).toBeLessThan(-40);
    f.reset();
    expect(Math.abs(gainDb(f, 100))).toBeLessThan(0.1);
  });
  it("stable à très basse coupure (HPF 24 Hz à 48 kHz, grosse caisse)", () => {
    const f = new BandFilter(SR);
    f.configure(24, 103);
    const y = new Float32Array(SR * 2);
    f.process(sine(50, SR * 2), y);
    expect(y.every(Number.isFinite)).toBe(true);
    expect(Math.max(...y.subarray(SR))).toBeLessThan(1.1);
  });
  it("sans filtre actif : copie à l'identique, entrée non modifiée", () => {
    const f = new BandFilter(SR);
    const x = sine(200, 256);
    const copy = Float32Array.from(x);
    const y = new Float32Array(256);
    f.process(x, y);
    expect(Array.from(y)).toEqual(Array.from(copy));
    f.configure(100, 400);
    f.process(x, y);
    expect(Array.from(x)).toEqual(Array.from(copy)); // l'entrée n'est jamais modifiée
  });
  it("le traitement par blocs de 128 donne le même résultat que d'un seul tenant", () => {
    const a = new BandFilter(SR);
    const b = new BandFilter(SR);
    a.configure(60, 300);
    b.configure(60, 300);
    const x = sine(150, 4096);
    const whole = new Float32Array(4096);
    a.process(x, whole);
    const parts = new Float32Array(4096);
    for (let i = 0; i < 4096; i += 128) b.process(x.subarray(i, i + 128), parts.subarray(i, i + 128));
    for (let i = 0; i < 4096; i++) expect(parts[i]).toBeCloseTo(whole[i], 6);
  });
});

describe("plans d'analyse : coupures adaptées au fût, à l'accordage et à l'harmonique", () => {
  it("les coupures encadrent la plage de recherche", () => {
    for (const [t, d, m, f, h] of [["kick", 22, "center", 41.2, 1], ["kick", 22, "center", 41.2, 2], ["snare", 14, "lug", 229, 3], ["floor", 16, "center", 73.4, 2]] as const) {
      const p = analysisPlan(t, d, m, f, h);
      expect(p.hpf).toBeLessThan(p.fMin);
      expect(p.lpf).toBeGreaterThan(p.fMax);
      expect(p.hpf).toBeGreaterThanOrEqual(20);
    }
  });
  it("monter d'harmonique remonte la plage et les deux coupures", () => {
    const p1 = analysisPlan("kick", 22, "center", 41.2, 1);
    const p2 = analysisPlan("kick", 22, "center", 41.2, 2);
    const p3 = analysisPlan("kick", 22, "center", 41.2, 3);
    expect(p2.hpf).toBeGreaterThan(p1.hpf);
    expect(p3.hpf).toBeGreaterThan(p2.hpf);
    expect(p3.lpf).toBeGreaterThan(p2.lpf);
    expect(p2.lpf).toBeGreaterThan(p1.lpf);
  });
  it("la plage est centrée sur cible × harmonique", () => {
    const r = searchRange("kick", 22, "center", 41.2, 2);
    expect(Math.sqrt(r.fMin * r.fMax)).toBeCloseTo(82.4, 0);
    expect(searchRange("snare", 14, "center", 200)).toEqual({ fMin: 100, fMax: 400 }); // H1 inchangé
  });
  it("les coupures diffèrent selon le fût et l'accordage (center / lug)", () => {
    const kick = analysisPlan("kick", 22, "center", 41.2);
    const snareC = analysisPlan("snare", 14, "center", 164.8);
    const snareL = analysisPlan("snare", 14, "lug", 229);
    expect(snareC.hpf).toBeGreaterThan(kick.hpf);
    expect(snareL.lpf).toBeGreaterThan(snareC.lpf);
  });
});

function run(x: Float32Array, cfg: Partial<ConstructorParameters<typeof HitAnalyzer>[0]> & { mode: "center" | "lug"; fMin: number; fMax: number }): HitResult[] {
  const a = new HitAnalyzer({ sampleRate: SR, ...cfg });
  const out: HitResult[] = [];
  for (let i = 0; i < x.length; i += 128) out.push(...a.push(x.subarray(i, i + 128)));
  return out;
}

describe("filtrage dans la chaîne de mesure", () => {
  it("center 80–400 Hz toujours à ±1 cent avec les filtres adaptatifs", () => {
    let worst = 0;
    for (let f0 = 80; f0 <= 400; f0 *= 1.09) {
      const p = analysisPlan("snare", 14, "center", f0);
      const r = run(synthDrum({ f0, seed: Math.round(f0) }), { mode: "center", fMin: p.fMin, fMax: p.fMax, filter: { hpf: p.hpf, lpf: p.lpf } });
      expect(r).toHaveLength(1);
      expect(r[0].accepted, `${f0}`).toBe(true);
      worst = Math.max(worst, Math.abs(cents(r[0].freq!, f0)));
    }
    expect(worst).toBeLessThan(1);
  });

  it("un bruit hors bande (aigus type charley) déclenche sans filtre, plus avec le filtre", () => {
    // Bruit blanc différencié 3 fois : énergie concentrée dans les aigus, quasi rien dans 60–420 Hz.
    const r = rng(9);
    const raw = Float32Array.from({ length: SR }, () => r() * 2 - 1);
    let hf = raw;
    for (let k = 0; k < 3; k++) hf = Float32Array.from(hf, (v, i) => v - (i ? hf[i - 1] : 0));
    const x = new Float32Array(SR);
    for (let i = 0; i < 4800; i++) x[9600 + i] = 0.12 * hf[i] * Math.exp(-i / 1500); // burst de 100 ms
    const p = analysisPlan("snare", 14, "center", 164.8);
    const base = { mode: "center" as const, fMin: p.fMin, fMax: p.fMax };
    expect(run(x, base).length).toBeGreaterThanOrEqual(1);
    expect(run(x, { ...base, filter: { hpf: p.hpf, lpf: p.lpf } })).toHaveLength(0);
  });

  it("H2 : la grosse caisse dont le mic ne voit que 2 × le fondamental est mesurée dans la plage H2", () => {
    const f0 = 41.2;
    const modes = [
      { ratio: 1, amp: 0.04, tau: 0.4 },
      { ratio: 2, amp: 1, tau: 0.35 },
    ];
    const p = analysisPlan("kick", 22, "center", f0, 2);
    const r = run(synthDrum({ f0, modes, duration: 1.2 }), { mode: "center", fMin: p.fMin, fMax: p.fMax, filter: { hpf: p.hpf, lpf: p.lpf } });
    expect(r).toHaveLength(1);
    expect(r[0].accepted).toBe(true);
    expect(Math.abs(cents(r[0].freq!, f0 * 2))).toBeLessThan(1);
  });

  it("H3 : mesure à 3 × la référence (123,6 Hz pour la grosse caisse à 41,2 Hz)", () => {
    const f0 = 41.2;
    const modes = [{ ratio: 3, amp: 1, tau: 0.3 }];
    const p = analysisPlan("kick", 22, "center", f0, 3);
    const r = run(synthDrum({ f0, modes, duration: 1.2 }), { mode: "center", fMin: p.fMin, fMax: p.fMax, filter: { hpf: p.hpf, lpf: p.lpf } });
    expect(r[0].accepted).toBe(true);
    expect(Math.abs(cents(r[0].freq!, f0 * 3))).toBeLessThan(1);
  });

  it("modes non harmoniques : en H2, on mesure la fréquence réelle trouvée, pas 2 × le fondamental", () => {
    // Fondamental à 41,2 Hz inaudible, premier mode fort à 1,594 f : tombe dans la plage H2 mais pas à 2 f.
    const f0 = 41.2;
    const modes = [{ ratio: 1.594, amp: 1, tau: 0.3 }];
    const p = analysisPlan("kick", 22, "center", f0, 2);
    const r = run(synthDrum({ f0, modes, duration: 1.2 }), { mode: "center", fMin: p.fMin, fMax: p.fMax, filter: { hpf: p.hpf, lpf: p.lpf } });
    expect(r[0].accepted).toBe(true);
    expect(Math.abs(cents(r[0].freq!, f0 * 1.594))).toBeLessThan(1);
    expect(Math.abs(cents(r[0].freq!, f0 * 2))).toBeGreaterThan(100); // l'écart à la référence théorique reste visible
  });

  it("reconfigurer le filtre en cours de route ne casse rien (abandon de la capture, pas de NaN)", () => {
    const a = new HitAnalyzer({ sampleRate: SR, mode: "center", fMin: 80, fMax: 330, filter: { hpf: 60, lpf: 400 } });
    const x = synthDrum({ f0: 165 });
    const out: HitResult[] = [];
    for (let i = 0; i < x.length; i += 128) {
      if (i === 128 * 100) a.configure({ filter: null });
      if (i === 128 * 200) a.configure({ filter: { hpf: 60, lpf: 400 } });
      out.push(...a.push(x.subarray(i, i + 128)));
    }
    expect(out.every((h) => h.freq === null || Number.isFinite(h.freq))).toBe(true);
  });
});
