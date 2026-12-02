// Assemble micro → AnalyserNode (affichage) + AudioWorklet (capture brute) → Web Worker (mesure).
import workletUrl from "./capture.worklet.ts?worker&url";
import { appliedSettings, MicError, openMic, type AppliedSettings } from "./mic";
import type { FromWorker, HitMessage, ToWorker, WorkerConfig } from "./protocol";

export interface EngineHandlers {
  onHit: (h: HitMessage) => void;
  onOnset: () => void;
  onLevel: (rms: number, floor: number) => void;
}

export class Engine {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private worker: Worker | null = null;
  private node: AudioWorkletNode | null = null;
  analyser: AnalyserNode | null = null;
  settings: AppliedSettings | null = null;

  get sampleRate(): number {
    return this.ctx?.sampleRate ?? 48000;
  }

  /**
   * À appeler dans le gestionnaire du clic "Démarrer le micro" : l'AudioContext est créé
   * immédiatement (règle d'autoplay), en latence "interactive", et relancé s'il est suspendu.
   */
  async start(deviceId: string | undefined, config: WorkerConfig, h: EngineHandlers): Promise<void> {
    const ctx = new AudioContext({ latencyHint: "interactive" });
    this.ctx = ctx;
    ctx.resume().catch(() => {});
    try {
      this.stream = await openMic(deviceId);
      await ctx.resume().catch(() => {});
      this.settings = appliedSettings(this.stream);

      const source = ctx.createMediaStreamSource(this.stream);

      // Affichage seulement : spectrogramme. Jamais utilisé pour la mesure.
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 16384; // cases de 2,9 Hz (au lieu de 5,9) : bosses graves plus lisibles, surtout en zoom
      analyser.smoothingTimeConstant = 0;
      analyser.minDecibels = -110;
      analyser.maxDecibels = -20;
      source.connect(analyser);
      this.analyser = analyser;

      // Capture brute : worklet → worker par un MessageChannel direct.
      await ctx.audioWorklet.addModule(workletUrl);
      const node = new AudioWorkletNode(ctx, "capture", { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: "explicit" });
      this.node = node;
      const chan = new MessageChannel();
      node.port.postMessage({ type: "port", port: chan.port1 }, [chan.port1]);
      source.connect(node);
      // Une sortie muette garde le worklet dans le graphe actif sur tous les navigateurs.
      const mute = ctx.createGain();
      mute.gain.value = 0;
      node.connect(mute).connect(ctx.destination);

      const worker = new Worker(new URL("./dsp.worker.ts", import.meta.url), { type: "module" });
      this.worker = worker;
      worker.onmessage = (e: MessageEvent<FromWorker>) => {
        const m = e.data;
        if (m.type === "hit") h.onHit(m);
        else if (m.type === "onset") h.onOnset();
        else if (m.type === "level") h.onLevel(m.rms, m.floor);
      };
      const init: ToWorker = { type: "init", port: chan.port2, sampleRate: ctx.sampleRate, config };
      worker.postMessage(init, [chan.port2]);
    } catch (e) {
      this.stop();
      if (e instanceof MicError) throw e;
      throw new MicError("unknown", String((e as Error)?.message ?? e));
    }
  }

  configure(config: WorkerConfig): void {
    const m: ToWorker = { type: "config", config };
    this.worker?.postMessage(m);
  }

  /** Relance le contexte s'il a été suspendu (retour sur l'onglet). */
  resume(): void {
    if (this.ctx?.state === "suspended") this.ctx.resume().catch(() => {});
  }

  stop(): void {
    this.worker?.terminate();
    this.node?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.ctx?.close().catch(() => {});
    this.worker = null;
    this.node = null;
    this.stream = null;
    this.ctx = null;
    this.analyser = null;
    this.settings = null;
  }
}
