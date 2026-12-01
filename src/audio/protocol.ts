// Messages échangés entre le thread principal et le Web Worker DSP.
import type { BandResult, HitConfig } from "../dsp/pipeline";
import type { Peak } from "../dsp/peaks";

export type WorkerConfig = Partial<Omit<HitConfig, "sampleRate">>;

export type ToWorker =
  | { type: "init"; port: MessagePort; sampleRate: number; config: WorkerConfig }
  | { type: "config"; config: WorkerConfig };

export interface HitMessage {
  type: "hit";
  freq: number | null;
  confidence: number;
  accepted: boolean;
  reason?: string;
  peaks: Peak[];
  /** Un résultat par plage (harmonique) analysée, sans les pics (message léger). */
  bands: Omit<BandResult, "peaks">[];
  /** Temps de calcul de l'analyse (ms). */
  computeMs: number;
  /** Délai mesuré entre l'arrivée de l'attaque dans le worker et l'envoi du résultat (ms). */
  wallMs: number;
  peakRms: number;
  noiseRms: number;
}

export type FromWorker =
  | { type: "ready" }
  | { type: "onset" }
  | HitMessage
  | { type: "level"; rms: number; floor: number };
