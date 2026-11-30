import { describe, expect, it } from "vitest";
import { cents, formatCents, formatNote, noteOf } from "../src/dsp/cents";
import { analyzeDecay } from "../src/dsp/detect";
import { FFT } from "../src/dsp/fft";
import { HitAnalyzer, type HitResult } from "../src/dsp/pipeline";
import { searchRange } from "../src/dsp/ranges";
import { DEFAULT_MODES, synthDrum, type SynthOptions } from "../src/dsp/synthDrum";

const SR = 48000;

/** Fait passer un signal par la chaîne complète, par blocs de 128 comme l'AudioWorklet. */
function runHits(x: Float32Array, mode: "center" | "lug", fMin: number, fMax: number, sampleRate = SR): HitResult[] {
  const a = new HitAnalyzer({ sampleRate, mode, fMin, fMax });
  const out: HitResult[] = [];
  for (let i = 0; i < x.length; i += 128) out.push(...a.push(x.subarray(i, i + 128)));
  return out;
}

function single(o: SynthOptions, mode: "center" | "lug", fMin: number, fMax: number): HitResult {
  const r = runHits(synthDrum(o), mode, fMin, fMax, o.sampleRate ?? SR);
  expect(r.length).toBe(1);
  return r[0];
}

describe("cents et notes", () => {
  it("cents = 1200 · log2(f / cible)", () => {
    expect(cents(220, 220)).toBe(0);
    expect(cents(440, 220)).toBeCloseTo(1200, 10);
    expect(cents(110, 220)).toBeCloseTo(-1200, 10);
    expect(cents(220 * Math.pow(2, 1 / 12), 220)).toBeCloseTo(100, 10);
    expect(cents(220 * Math.pow(2, 3 / 1200), 220)).toBeCloseTo(3, 10);
    expect(cents(200, 210)).toBeCloseTo(1200 * Math.log2(200 / 210), 12);
  });
  it("noms de notes", () => {
    expect(noteOf(440).name).toBe("A4");
    const g3 = 440 * Math.pow(2, -14 / 12);
    expect(noteOf(g3).name).toBe("G3");
    expect(noteOf(g3 * Math.pow(2, 12 / 1200)).cents).toBeCloseTo(12, 6);
    expect(formatNote(g3 * Math.pow(2, 12 / 1200))).toBe("G3 +12c");
    expect(noteOf(g3 * Math.pow(2, -40 / 1200)).name).toBe("G3");
    expect(formatCents(-3.2)).toBe("−3c");
    expect(formatCents(0.3)).toBe("0c");
  });
});

describe("FFT", () => {
  it("égale la DFT directe", () => {
    const n = 64;
    const re = new Float64Array(n);
    const im = new Float64Array(n);
    for (let i = 0; i < n; i++) re[i] = Math.sin(i * 0.7) + 0.3 * Math.cos(i * 2.1) + (i % 5) * 0.1;
    const x = Float64Array.from(re);
    new FFT(n).transform(re, im);
    for (let k = 0; k < n; k++) {
      let sr = 0;
      let si = 0;
      for (let t = 0; t < n; t++) {
        sr += x[t] * Math.cos((2 * Math.PI * k * t) / n);
        si -= x[t] * Math.sin((2 * Math.PI * k * t) / n);
      }
      expect(re[k]).toBeCloseTo(sr, 9);
      expect(im[k]).toBeCloseTo(si, 9);
    }
  });
  it("refuse une taille non puissance de 2", () => {
    expect(() => new FFT(1000)).toThrow();
  });
});

describe("center pitch", () => {
  it("±1 cent de 80 à 400 Hz (chaîne complète, attaque bruitée, bruit de fond)", () => {
    let worst = 0;
    for (let f0 = 80; f0 <= 400; f0 *= Math.pow(2, 1 / 12) * 1.0013) {
      const { fMin, fMax } = { fMin: f0 / 2, fMax: f0 * 2 };
      const r = single({ f0, seed: Math.round(f0) }, "center", fMin, fMax);
      expect(r.accepted).toBe(true);
      const err = Math.abs(cents(r.freq!, f0));
      worst = Math.max(worst, err);
      expect(err, `f0 = ${f0.toFixed(2)} Hz, mesuré ${r.freq}`).toBeLessThan(1);
    }
    expect(worst).toBeLessThan(1);
    console.log(`center 80-400 Hz : pire écart ${worst.toFixed(3)} cent`);
  });

  it("fonctionne aussi à 44,1 kHz", () => {
    for (const f0 of [82.4, 147, 233.1, 398]) {
      const r = single({ f0, sampleRate: 44100 }, "center", f0 / 2, f0 * 2);
      expect(Math.abs(cents(r.freq!, f0))).toBeLessThan(1);
    }
  });

  it("fondamentaux de l'accordage rock (grosse caisse 41,2 Hz, tom basse 73,4 Hz) à ±1 cent", () => {
    // Grosse caisse : modes graves qui tiennent plus longtemps.
    const kick = DEFAULT_MODES.map((m) => ({ ...m, tau: m.tau * 1.5 }));
    for (const [type, diameter, f0] of [["kick", 22, 41.2], ["floor", 16, 73.4]] as const) {
      const { fMin, fMax } = searchRange(type, diameter, "center", f0);
      const r = single({ f0, modes: kick }, "center", fMin, fMax);
      expect(r.accepted, `${type}`).toBe(true);
      expect(Math.abs(cents(r.freq!, f0)), `${type} : ${r.freq}`).toBeLessThan(1);
    }
  });

  it("le transitoire d'attaque ne pollue pas la mesure", () => {
    // Burst très fort et long, modes aigus très présents au départ.
    const modes = DEFAULT_MODES.map((m, i) => (i === 0 ? m : { ...m, amp: m.amp * 2.5 }));
    for (const f0 of [95, 180, 310]) {
      const r = single({ f0, burstAmp: 4, burstTau: 0.012, modes, seed: 7 }, "center", f0 / 2, f0 * 2);
      expect(r.accepted).toBe(true);
      expect(Math.abs(cents(r.freq!, f0))).toBeLessThan(1);
    }
  });

  it("un mode 1,1 plus fort que le fondamental ne trompe pas le mode Center", () => {
    const modes = DEFAULT_MODES.map((m) => (m.ratio > 1.5 && m.ratio < 1.7 ? { ...m, amp: 2.5, tau: 0.15 } : m));
    for (const f0 of [110, 200, 290]) {
      // Plage large qui contient les deux candidats.
      const r = single({ f0, modes }, "center", f0 / 1.8, f0 * 2);
      expect(Math.abs(cents(r.freq!, f0)), `f0 ${f0}`).toBeLessThan(1);
      // Vérifie que le test est significatif : en lug (pic dominant), on trouve bien le mode 1,1.
      const lug = single({ f0, modes }, "lug", f0 / 1.8, f0 * 2);
      expect(Math.abs(cents(lug.freq!, f0 * 1.594))).toBeLessThan(2);
    }
  });

  it("bonus de confiance quand le mode 1,1 est présent", () => {
    const f0 = 180;
    const withPartner = single({ f0 }, "center", 90, 360);
    const alone = single({ f0, modes: [DEFAULT_MODES[0]] }, "center", 90, 360);
    expect(withPartner.confidence).toBeGreaterThan(alone.confidence);
    expect(alone.accepted).toBe(true);
  });
});

describe("lug pitch", () => {
  it("prend le pic dominant de la plage", () => {
    // Près du bord, le mode 2,14 domine (exemple) : c'est lui qu'on doit lire.
    const f0 = 150;
    const modes = DEFAULT_MODES.map((m) => (m.ratio > 2.1 && m.ratio < 2.2 ? { ...m, amp: 3, tau: 0.2 } : m));
    const r = single({ f0, modes }, "lug", 100, 600);
    expect(r.accepted).toBe(true);
    expect(Math.abs(cents(r.freq!, f0 * 2.136))).toBeLessThan(1);
  });
});

describe("rejets et attaques", () => {
  it("bruit de fond seul : aucun coup", () => {
    const x = synthDrum({ f0: 200, modes: [], burstAmp: 0, duration: 2 });
    expect(runHits(x, "center", 100, 400)).toHaveLength(0);
  });

  it("bruit large bande sans résonance : pas de mesure acceptée", () => {
    const x = synthDrum({ f0: 200, modes: [], burstAmp: 1.5, burstTau: 0.5, seed: 3 });
    const r = runHits(x, "center", 100, 400);
    expect(r.every((h) => !h.accepted)).toBe(true);
  });

  it("deux coups successifs : deux mesures", () => {
    const a = synthDrum({ f0: 150, duration: 0.8, seed: 1 });
    const b = synthDrum({ f0: 165, duration: 0.8, preSilence: 0.05, seed: 2 });
    const x = new Float32Array(a.length + b.length);
    x.set(a);
    x.set(b, a.length);
    const r = runHits(x, "center", 75, 330);
    expect(r).toHaveLength(2);
    expect(Math.abs(cents(r[0].freq!, 150))).toBeLessThan(1);
    expect(Math.abs(cents(r[1].freq!, 165))).toBeLessThan(1);
  });

  it("attaque détectée à moins de 10 ms près, délai d'affichage < 500 ms", () => {
    const r = single({ f0: 200, preSilence: 0.3 }, "center", 100, 400);
    expect(Math.abs(r.onsetSample - 0.3 * SR)).toBeLessThan(0.01 * SR);
    const latencyMs = ((r.endSample - r.onsetSample) / SR) * 1000 + r.computeMs;
    expect(latencyMs).toBeLessThan(500);
  });

  it("analyse directe d'un extrait sans pic : null", () => {
    const d = analyzeDecay(new Float32Array(14400), { sampleRate: SR, mode: "center", fMin: 100, fMax: 400 });
    expect(d.freq).toBeNull();
  });
});

describe("plages de recherche", () => {
  it("autour de la cible si elle est connue", () => {
    expect(searchRange("snare", 14, "center", 200)).toEqual({ fMin: 100, fMax: 400 });
    const lug = searchRange("tom", 12, "lug", 300);
    expect(lug.fMin).toBeCloseTo(300 / Math.pow(2, 0.7), 6);
  });
  it("bornée à 30 Hz – 2 kHz", () => {
    expect(searchRange("kick", 26, "center").fMin).toBeGreaterThanOrEqual(30);
    expect(searchRange("snare", 6, "lug").fMax).toBeLessThanOrEqual(2000);
  });
  it("plus grand diamètre, plage plus basse", () => {
    expect(searchRange("tom", 16, "center").fMin).toBeLessThan(searchRange("tom", 10, "center").fMin);
  });
});
