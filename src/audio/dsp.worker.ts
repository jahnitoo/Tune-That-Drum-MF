// Web Worker DSP : reçoit les paquets d'échantillons du worklet et fait tourner tout le pipeline
// (attaque, attente, FFT 65536, sélection). Le thread de rendu reste libre pour le spectrogramme.
import { HitAnalyzer } from "../dsp/pipeline";
import type { FromWorker, ToWorker } from "./protocol";

let analyzer: HitAnalyzer | null = null;
let onsetAt = 0;
let lastLevel = 0;
let levelSum = 0;
let levelCount = 0;

const post = (m: FromWorker) => (self as unknown as Worker).postMessage(m);

self.onmessage = (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  if (m.type === "init") {
    analyzer = new HitAnalyzer({ sampleRate: m.sampleRate, mode: "center", fMin: 60, fMax: 600, ...m.config });
    m.port.onmessage = (ev: MessageEvent<Float32Array>) => onSamples(ev.data);
    post({ type: "ready" });
  } else if (m.type === "config" && analyzer) {
    analyzer.configure(m.config);
  }
};

function onSamples(block: Float32Array) {
  if (!analyzer) return;
  const before = analyzer.capturing;
  const results = analyzer.push(block);
  const after = analyzer.capturing;
  if (after !== null && after !== before) {
    onsetAt = performance.now();
    post({ type: "onset" });
  }
  for (const r of results) {
    post({
      type: "hit",
      freq: r.freq,
      confidence: r.confidence,
      accepted: r.accepted,
      reason: r.reason,
      peaks: r.peaks.slice(0, 12),
      bands: r.bands.map((b) => ({ h: b.h, freq: b.freq, confidence: b.confidence, accepted: b.accepted, reason: b.reason })),
      computeMs: r.computeMs,
      wallMs: performance.now() - onsetAt,
      peakRms: r.peakRms,
      noiseRms: r.noiseRms,
    });
  }
  // Niveau moyen envoyé ~10 fois par seconde (vumètre, debug).
  let s = 0;
  for (let i = 0; i < block.length; i++) s += block[i] * block[i];
  levelSum += s / block.length;
  levelCount++;
  const now = performance.now();
  if (now - lastLevel > 100) {
    post({ type: "level", rms: Math.sqrt(levelSum / levelCount), floor: analyzer.noiseFloor });
    levelSum = 0;
    levelCount = 0;
    lastLevel = now;
  }
}
