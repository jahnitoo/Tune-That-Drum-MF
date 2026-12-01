import { describe, expect, it } from "vitest";
import { ACQ_WINDOW_MS, FREEZE_MS, MeasureCycle, SLIDE_EXTRA } from "../src/dsp/cycle";
import { analyzeHits, median, type StabHit } from "../src/dsp/stabilizer";

const hit = (freq: number, at = 0, confidence = 0.9): StabHit => ({ freq, confidence, at });
const ok = (freq: number) => ({ freq, confidence: 0.9, accepted: true });

describe("stabilisation sur plusieurs frappes", () => {
  it("médiane", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
  });
  it("groupe cohérent à ±2 % et valeurs aberrantes écartées", () => {
    const a = analyzeHits([hit(100), hit(100.5), hit(99.5), hit(130), hit(100.2)], 0.02);
    expect(a.coherent).toHaveLength(4);
    expect(a.outliers.map((h) => h.freq)).toEqual([130]);
    expect(a.median).toBeCloseTo(100.1, 6);
  });
  it("la tolérance est relative : ±2 % de 80 Hz (1,6 Hz) comme de 400 Hz (8 Hz)", () => {
    expect(analyzeHits([hit(80), hit(81.5), hit(78.5)], 0.02).coherent).toHaveLength(3);
    expect(analyzeHits([hit(80), hit(82.5)], 0.02).coherent).toHaveLength(1);
    expect(analyzeHits([hit(400), hit(407), hit(393)], 0.02).coherent).toHaveLength(3);
  });
  it("deux groupes : le plus gros gagne, à égalité la plus forte confiance", () => {
    const a = analyzeHits([hit(100), hit(100.4), hit(160), hit(160.5), hit(99.8)], 0.02);
    expect(a.median).toBeCloseTo(100, 0);
    const b = analyzeHits([hit(100, 0, 0.5), hit(100.4, 0, 0.5), hit(160, 0, 0.9), hit(160.5, 0, 0.9)], 0.02);
    expect(b.median).toBeCloseTo(160.25, 2);
  });
  it("aucune frappe : rien", () => {
    expect(analyzeHits([], 0.02)).toEqual({ coherent: [], outliers: [], median: null, parts: [] });
  });
});

describe("cycle de mesure autonome", () => {
  const feed = (c: MeasureCycle, freqs: number[], t0 = 0, step = 1500) => freqs.map((f, i) => c.onHit(ok(f), t0 + i * step, t0 + i * step + 340));

  it("seuil par défaut : 3 frappes cohérentes, rien d'affiché avant", () => {
    const c = new MeasureCycle();
    expect(feed(c, [200, 200.5])).toEqual(["added", "added"]);
    expect(c.view(10000).result).toBeNull();
    expect(c.view(10000).coherent).toHaveLength(2);
    expect(c.onHit(ok(199.8), 3000, 3340)).toBe("stabilized");
    const v = c.view(3340);
    expect(v.phase).toBe("frozen");
    expect(v.result).toBeCloseTo(200, 6); // médiane des 3
  });

  it("une valeur aberrante ne compte pas et n'empêche pas la stabilisation", () => {
    const c = new MeasureCycle();
    const out = feed(c, [200, 200.4, 262, 199.8]);
    expect(out).toEqual(["added", "added", "added", "stabilized"]);
    expect(c.view(0).outliers.map((h) => h.freq)).toEqual([262]);
    expect(c.view(0).result).toBeCloseTo(200, 6);
  });

  it("le seuil reste réglable (5 frappes)", () => {
    const c = new MeasureCycle({ required: 5 });
    expect(feed(c, [200, 200.5, 199.5, 200.2])).toEqual(["added", "added", "added", "added"]);
    expect(c.onHit(ok(200.1), 6000, 6340)).toBe("stabilized");
  });

  it("fenêtre glissante : une frappe ratée ne force pas à recommencer", () => {
    const c = new MeasureCycle();
    expect(feed(c, [200, 262, 200.3, 199.8])).toEqual(["added", "added", "added", "stabilized"]);
  });

  it("fenêtre glissante : les plus vieilles frappes sortent quand de nouvelles arrivent", () => {
    expect(SLIDE_EXTRA).toBe(2);
    const c = new MeasureCycle(); // fenêtre de 3 + 2 = 5 frappes
    // 100, 100,2 et 100,1 sont cohérentes, mais trop espacées : la première est sortie de la fenêtre au 6e coup.
    const out = feed(c, [100, 100.2, 150, 200, 250, 100.1]);
    expect(out[5]).toBe("added");
    expect(c.view(0).coherent).toHaveLength(2);
    expect(c.view(0).coherent.map((h) => h.freq).sort()).toEqual([100.1, 100.2]);
  });

  it("les frappes rejetées par le détecteur (confiance faible) ne comptent pas", () => {
    const c = new MeasureCycle({ required: 3 });
    expect(c.onHit({ freq: 200, confidence: 0.1, accepted: false }, 0, 340)).toBe("rejected");
    expect(c.view(400).coherent).toHaveLength(0);
  });

  it("valeur figée 3 s : nouvelles frappes ignorées, puis effacement et purge complète", () => {
    const c = new MeasureCycle({ required: 3 });
    feed(c, [200, 200, 200]); // se fige à t = 3340
    expect(c.phase).toBe("frozen");
    const t0 = 3340;
    expect(c.onHit(ok(300), t0 + 500, t0 + 840)).toBe("ignored-frozen");
    expect(c.onHit(ok(300), t0 + 2000, t0 + 2340)).toBe("ignored-frozen");
    expect(c.view(t0 + 2999).result).toBeCloseTo(200, 6); // toujours la même valeur
    expect(c.tick(t0 + 2999)).toBe(false);
    expect(c.tick(t0 + FREEZE_MS)).toBe(true); // 3 s : effacée
    const v = c.view(t0 + FREEZE_MS);
    expect(v).toMatchObject({ phase: "acquiring", result: null, coherent: [], outliers: [] });
  });

  it("un coup donné pendant la période figée, dont le résultat arrive après, est quand même ignoré", () => {
    const c = new MeasureCycle({ required: 3 });
    feed(c, [200, 200, 200]);
    const t0 = 3340;
    // coup à t0 + 2900 (pendant), résultat à t0 + 3240 (après la fin)
    expect(c.onHit(ok(300), t0 + 2900, t0 + 3240)).toBe("ignored-frozen");
    expect(c.view(t0 + 3240).coherent).toHaveLength(0);
    // coup donné après la fin des 3 s : compte normalement
    expect(c.onHit(ok(300), t0 + 3100, t0 + 3440)).toBe("added");
    expect(c.view(t0 + 3440).coherent).toHaveLength(1);
  });

  it("retour automatique en attente : un nouveau cycle repart de zéro", () => {
    const c = new MeasureCycle({ required: 3 });
    feed(c, [200, 200, 200]);
    c.tick(3340 + FREEZE_MS);
    const t = 3340 + FREEZE_MS + 100;
    expect(c.onHit(ok(250), t, t + 340)).toBe("added");
    const out = feed(c, [250, 250.5], t + 1500);
    expect(out[1]).toBe("stabilized");
    expect(c.view(0).result).toBeCloseTo(250, 0);
  });

  it("les frappes trop anciennes sont oubliées", () => {
    const c = new MeasureCycle({ required: 3 });
    feed(c, [200, 200]);
    expect(c.tick(340 + ACQ_WINDOW_MS + 2000)).toBe(true);
    expect(c.view(0).coherent).toHaveLength(0);
  });

  it("setConfig et reset purgent tout", () => {
    const c = new MeasureCycle({ required: 3 });
    feed(c, [200, 200]);
    c.setConfig({ required: 4 });
    expect(c.view(0).coherent).toHaveLength(0);
    feed(c, [200, 200, 200, 200]);
    expect(c.phase).toBe("frozen");
    c.reset();
    expect(c.phase).toBe("acquiring");
    expect(c.view(0).result).toBeNull();
  });
});
