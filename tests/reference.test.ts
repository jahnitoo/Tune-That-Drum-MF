import { describe, expect, it } from "vitest";
import { extractReference, holdMax, refKey, shapeAt, SHAPE_POINTS } from "../src/dsp/reference";
import { bandRange, FULL_RANGE, fmtTick, niceTicks } from "../src/dsp/viewband";
import { rng } from "../src/dsp/synthDrum";

const BIN = 48000 / 16384; // 2,93 Hz : un spectre d'AnalyserNode à fftSize 16384
const N = 8192;

interface Bump {
  f: number;
  db: number;
  sigmaHz: number;
}
/** Spectre en dB : plancher bruité + bosses gaussiennes (en dB), comme un RTA après quelques coups. */
function spectrum(bumps: Bump[], floorDb = -90, seed = 3): Float32Array {
  const r = rng(seed);
  const a = new Float32Array(N);
  for (let k = 0; k < N; k++) {
    const f = k * BIN;
    let v = floorDb + (r() - 0.5) * 4;
    for (const b of bumps) v = Math.max(v, b.db - (0.5 * ((f - b.f) / b.sigmaHz) ** 2) * 6);
    a[k] = v;
  }
  return a;
}

const REF = 164.8;
// Une caisse claire : bosse large de H1 à 168 Hz, mode (1,1) fort à 1,59 × f1, pic H2 net à 2,15 × f1.
const drum = (): Float32Array =>
  spectrum([
    { f: 168, db: -42, sigmaHz: 9 },
    { f: 168 * 1.59, db: -36, sigmaHz: 2 },
    { f: 168 * 2.15, db: -38, sigmaHz: 1.5 },
  ]);

describe("RTA à maximum figé", () => {
  it("ne décroît jamais et retient le plus haut de chaque case", () => {
    const m = new Float32Array(4).fill(-200);
    holdMax(m, [-50, -60, -70, -80]);
    holdMax(m, [-90, -40, -75, -100]);
    holdMax(m, [-120, -120, -60, -120]);
    expect(Array.from(m)).toEqual([-50, -40, -60, -80]);
  });
  it("une remise à zéro repart d'un plancher bas", () => {
    const m = new Float32Array(3).fill(-200);
    holdMax(m, [-30, -30, -30]);
    m.fill(-200);
    holdMax(m, [-80, -80, -80]);
    expect(Array.from(m)).toEqual([-80, -80, -80]);
  });
});

describe("extraction de la référence perso", () => {
  it("trouve la bosse H1 et le pic net H2, pas le mode 1,59 × f1 pourtant plus fort", () => {
    const r = extractReference(drum(), BIN, REF)!;
    expect(r).not.toBeNull();
    expect(Math.abs(r.f1 - 168)).toBeLessThan(3);
    expect(r.f2).not.toBeNull();
    expect(Math.abs(r.f2! - 168 * 2.15)).toBeLessThan(3);
    expect(Math.abs(r.f2! / r.f1 - 1.59)).toBeGreaterThan(0.3); // le mode (1,1) est exclu de la recherche de H2
  });
  it("H2 n'est pas forcé à 2 × H1 : les modes d'une peau ne sont pas des multiples exacts", () => {
    const r = extractReference(drum(), BIN, REF)!;
    expect(Math.abs(r.f2! / r.f1 - 2)).toBeGreaterThan(0.1);
  });
  it("la forme est normalisée sur le sommet de la bosse H1, sur 128 points de 0,6 à 2,6 × f1", () => {
    const r = extractReference(drum(), BIN, REF)!;
    expect(r.shape).toHaveLength(SHAPE_POINTS);
    expect(r.fLo).toBeCloseTo(r.f1 * 0.6, 6);
    expect(r.fHi).toBeCloseTo(r.f1 * 2.6, 6);
    // Sommet de la bosse H1 : 0 dB (à 0,1 dB près), jamais au-dessus dans la zone H1.
    const near: number[] = [];
    for (let i = 0; i < r.shape.length; i++) {
      const f = r.fLo * Math.pow(r.fHi / r.fLo, i / (SHAPE_POINTS - 1));
      if (f >= r.f1 * 0.8 && f <= r.f1 * 1.25) near.push(r.shape[i]);
    }
    expect(Math.max(...near)).toBeCloseTo(0, 1);
    expect(Math.min(...r.shape)).toBeGreaterThanOrEqual(-60);
  });
  it("shapeAt : interpolation sur la grille, rien hors de la grille", () => {
    const r = extractReference(drum(), BIN, REF)!;
    expect(shapeAt(r, r.fLo - 1)).toBeNull();
    expect(shapeAt(r, r.fHi + 1)).toBeNull();
    expect(shapeAt(r, r.f1)!).toBeGreaterThan(-6);
    expect(shapeAt(r, r.fLo)).toBeCloseTo(r.shape[0], 6);
    expect(shapeAt(r, r.fHi)).toBeCloseTo(r.shape[SHAPE_POINTS - 1], 6);
  });
  it("aucune frappe (plancher seul) ou rien d'assez net : pas de référence", () => {
    expect(extractReference(new Float32Array(N).fill(-200), BIN, REF)).toBeNull();
    expect(extractReference(spectrum([]), BIN, REF)).toBeNull();
    expect(extractReference(spectrum([{ f: 168, db: -85, sigmaHz: 9 }]), BIN, REF)).toBeNull(); // 5 dB au-dessus du bruit : trop faible
  });
  it("sans pic net au-dessus de H1, H2 reste vide mais H1 est mémorisé", () => {
    const r = extractReference(spectrum([{ f: 168, db: -42, sigmaHz: 9 }]), BIN, REF)!;
    expect(r.f1).toBeGreaterThan(160);
    expect(r.f2).toBeNull();
  });
  it("la bosse H1 est cherchée près de la cible : un pic très loin ne compte pas", () => {
    expect(extractReference(spectrum([{ f: 600, db: -40, sigmaHz: 5 }]), BIN, REF)).toBeNull();
  });
  it("grosse caisse (41 Hz) : bosse H1 et pic H2 retrouvés", () => {
    const k = spectrum([
      { f: 42, db: -45, sigmaHz: 4 },
      { f: 42 * 2.1, db: -40, sigmaHz: 2 },
    ]);
    const r = extractReference(k, BIN, 41.2)!;
    expect(Math.abs(r.f1 - 42)).toBeLessThan(4);
    expect(Math.abs(r.f2! - 42 * 2.1)).toBeLessThan(4);
    expect(r.fLo).toBeGreaterThanOrEqual(30);
  });
  it("horodatage fourni, clé de stockage par fût, diamètre, peau et mode", () => {
    expect(extractReference(drum(), BIN, REF, 1234)!.at).toBe(1234);
    expect(refKey("snare", 14, "batter", "center")).toBe("snare|14|batter|center");
    expect(refKey("snare", 14, "batter", "lug")).not.toBe(refKey("snare", 14, "batter", "center"));
  });
});

describe("zoom en fréquence", () => {
  it("vue complète : 30 Hz – 2 kHz", () => {
    expect(FULL_RANGE).toEqual({ min: 30, max: 2000 });
  });
  it("bande H1–H2 autour de la référence (0,75 à 2,5 ×), étendue à H3 si elle est choisie", () => {
    const r = bandRange(164.8);
    expect(r.min).toBeCloseTo(123.6, 6);
    expect(r.max).toBeCloseTo(412, 6);
    expect(bandRange(164.8, [1, 2, 3]).max).toBeCloseTo(618, 6);
    expect(bandRange(164.8, [2]).max).toBeCloseTo(412, 6);
  });
  it("jamais hors de 30 Hz – 2 kHz, et jamais dégénérée", () => {
    const kick = bandRange(41.2);
    expect(kick.min).toBeGreaterThanOrEqual(30);
    expect(bandRange(1900, [3]).max).toBeLessThanOrEqual(2000);
    expect(bandRange(1900, [3]).max).toBeGreaterThan(bandRange(1900, [3]).min);
  });
  it("graduations : 50, 100, 200, 500, 1k, 2k en vue complète", () => {
    expect(niceTicks(30, 2000)).toEqual([50, 100, 200, 500, 1000, 2000]);
  });
  it("graduations plus fines quand la plage se resserre : 5 à 10, croissantes, dans la plage", () => {
    for (const [a, b] of [[123.6, 412], [30.9, 103], [172, 573], [60, 120]]) {
      const t = niceTicks(a, b);
      expect(t.length, `${a}–${b}`).toBeGreaterThanOrEqual(5);
      expect(t.length).toBeLessThanOrEqual(10);
      expect([...t].sort((x, y) => x - y)).toEqual(t);
      expect(t.every((f) => f >= a && f <= b)).toBe(true);
    }
  });
  it("libellés des graduations", () => {
    expect(fmtTick(1000)).toBe("1k");
    expect(fmtTick(1500)).toBe("1.5k");
    expect(fmtTick(150)).toBe("150");
    expect(fmtTick(41.2)).toBe("41.2");
  });
});
