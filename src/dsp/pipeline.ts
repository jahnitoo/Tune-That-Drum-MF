// Chaîne complète sur un flux d'échantillons : attaque → attente → fenêtre de decay → analyse.
// Alimentée par blocs (128 échantillons depuis l'AudioWorklet, ou n'importe quelle taille en test).
// Tourne dans un Web Worker en production : aucune dépendance au DOM.
import { analyzeBands, type Detection, type Mode } from "./detect";
import type { Peak } from "./peaks";
import type { Band } from "./ranges";
import { BandFilter } from "./filter";
import { DEFAULT_ONSET, OnsetDetector, type OnsetOptions } from "./onset";

export interface HitConfig {
  sampleRate: number;
  mode: Mode;
  fMin: number;
  fMax: number;
  /** Attente après l'attaque, le temps que le transitoire large bande s'éteigne (ms). */
  skipMs: number;
  /** Durée de l'extrait de decay analysé (ms), 250 à 400. */
  windowMs: number;
  /** Confiance minimale pour accepter une mesure (en dessous : on ne met pas à jour l'affichage). */
  minConfidence: number;
  fftSize: number;
  onset: OnsetOptions;
  /** Coupures HPF / LPF appliquées avant tout le reste ; null = signal brut (mode diagnostic). */
  filter: { hpf: number; lpf: number } | null;
  /**
   * Plages par harmonique (harmoniques combinées). null = une seule plage [fMin ; fMax].
   * Chaque frappe est alors analysée dans toutes les plages à partir d'une seule FFT.
   */
  bands: Band[] | null;
}

/** Résultat de la détection dans une plage (une harmonique). */
export interface BandResult {
  h: number;
  freq: number | null;
  confidence: number;
  accepted: boolean;
  reason?: string;
  peaks: Peak[];
}

export const DEFAULT_HIT: Omit<HitConfig, "sampleRate" | "mode" | "fMin" | "fMax"> = {
  skipMs: 40,
  windowMs: 300,
  minConfidence: 0.4,
  fftSize: 65536,
  onset: DEFAULT_ONSET,
  filter: null,
  bands: null,
};

export interface HitResult extends Detection {
  /** Mesure retenue (confiance suffisante). Sinon l'affichage garde la mesure précédente. */
  accepted: boolean;
  /** Un résultat par plage analysée (un seul sans harmoniques combinées). */
  bands: BandResult[];
  /** Index (en échantillons depuis le début du flux) de la trame où l'attaque a été vue. */
  onsetSample: number;
  /** Index du dernier échantillon de l'extrait analysé. */
  endSample: number;
  /** Temps de calcul de l'analyse (ms). */
  computeMs: number;
  /** RMS de la trame d'attaque et plancher de bruit à ce moment (debug). */
  peakRms: number;
  noiseRms: number;
}

const HOP_MS = 5;

export class HitAnalyzer {
  private cfg: HitConfig;
  private onset: OnsetDetector;
  private band: BandFilter;
  private scratch = new Float32Array(0);
  private hop: Float32Array;
  private hopFill = 0;
  /** Échantillons depuis le début du flux. */
  private pos = 0;
  /** Capture en cours après une attaque (null = en attente d'un coup). */
  private cap: { buf: Float32Array; fill: number; onsetSample: number; peakRms: number; noiseRms: number } | null = null;

  constructor(cfg: Partial<HitConfig> & Pick<HitConfig, "sampleRate" | "mode" | "fMin" | "fMax">) {
    this.cfg = { ...DEFAULT_HIT, ...cfg };
    this.onset = new OnsetDetector(this.cfg.onset);
    this.band = new BandFilter(this.cfg.sampleRate);
    this.band.configure(this.cfg.filter?.hpf ?? null, this.cfg.filter?.lpf ?? null);
    this.syncRefractory();
    this.hop = new Float32Array(Math.round((this.cfg.sampleRate * HOP_MS) / 1000));
  }

  /**
   * Chaque frappe est identifiée individuellement : la période réfractaire couvre toute la capture
   * (attente + fenêtre + marge), donc un rebond de baguette ou la queue du coup ne déclenche pas
   * une deuxième analyse de la même frappe.
   */
  private syncRefractory(): void {
    this.onset.setOptions({ refractoryMs: Math.max(this.cfg.onset.refractoryMs, this.cfg.skipMs + this.cfg.windowMs + 20) });
  }

  /** Change mode, plage, fenêtre, filtres… Une capture en cours est abandonnée. */
  configure(patch: Partial<HitConfig>): void {
    const wasFiltering = this.cfg.filter !== null;
    this.cfg = { ...this.cfg, ...patch };
    this.band.configure(this.cfg.filter?.hpf ?? null, this.cfg.filter?.lpf ?? null);
    if (!wasFiltering && this.cfg.filter) this.band.reset();
    this.syncRefractory();
    this.cap = null;
  }

  get config(): Readonly<HitConfig> {
    return this.cfg;
  }

  get noiseFloor(): number {
    return this.onset.noiseFloor;
  }

  /** Index de l'attaque en cours d'analyse, null si on attend un coup. */
  get capturing(): number | null {
    return this.cap ? this.cap.onsetSample : null;
  }

  /** Nombre d'échantillons de l'extrait à capturer (attente + fenêtre), plafonné à la FFT. */
  private get need(): { skip: number; win: number } {
    const sr = this.cfg.sampleRate;
    return {
      skip: Math.round((sr * this.cfg.skipMs) / 1000),
      win: Math.min(this.cfg.fftSize, Math.round((sr * this.cfg.windowMs) / 1000)),
    };
  }

  /** Ajoute un bloc d'échantillons. Renvoie les coups dont l'analyse s'est terminée dans ce bloc. */
  push(input: Float32Array): HitResult[] {
    const out: HitResult[] = [];
    // Filtrage en amont : la détection de coup et l'analyse ne voient que la bande utile.
    let block = input;
    if (this.band.active) {
      if (this.scratch.length < input.length) this.scratch = new Float32Array(input.length);
      block = this.scratch.subarray(0, input.length);
      this.band.process(input, block);
    }
    for (let i = 0; i < block.length; i++) {
      this.hop[this.hopFill++] = block[i];
      if (this.hopFill === this.hop.length) {
        const r = this.onHop(this.pos + i + 1 - this.hop.length);
        if (r) out.push(r);
        this.hopFill = 0;
      }
    }
    this.pos += block.length;
    return out;
  }

  /** Une trame de 5 ms complète, commençant à l'échantillon `start`. */
  private onHop(start: number): HitResult | null {
    const h = this.hop;
    let s = 0;
    for (let i = 0; i < h.length; i++) s += h[i] * h[i];
    const rms = Math.sqrt(s / h.length);
    const tMs = (start / this.cfg.sampleRate) * 1000;

    const noiseBefore = this.onset.noiseFloor;
    if (this.onset.push(rms, tMs)) {
      // Nouveau coup : on (re)démarre la capture, même si une autre était en cours (le dernier coup gagne).
      const { skip, win } = this.need;
      this.cap = { buf: new Float32Array(skip + win), fill: 0, onsetSample: start, peakRms: rms, noiseRms: noiseBefore };
    }
    const cap = this.cap;
    if (!cap) return null;

    cap.peakRms = Math.max(cap.peakRms, rms);
    const n = Math.min(h.length, cap.buf.length - cap.fill);
    cap.buf.set(h.subarray(0, n), cap.fill);
    cap.fill += n;
    if (cap.fill < cap.buf.length) return null;

    this.cap = null;
    const { skip } = this.need;
    const t0 = now();
    const specs: Band[] = this.cfg.bands ?? [{ h: 1, fMin: this.cfg.fMin, fMax: this.cfg.fMax }];
    const dets = analyzeBands(
      cap.buf.subarray(skip),
      { sampleRate: this.cfg.sampleRate, mode: this.cfg.mode, fftSize: this.cfg.fftSize, band: this.cfg.filter },
      specs,
    );
    const bands: BandResult[] = dets.map((d, i) => ({
      h: specs[i].h,
      freq: d.freq,
      confidence: d.confidence,
      accepted: d.freq !== null && d.confidence >= this.cfg.minConfidence,
      reason: d.reason,
      peaks: d.peaks,
    }));
    // Résultat « principal » : la plage acceptée la plus fiable, à défaut la première.
    const accepted = bands.filter((b) => b.accepted);
    const primary = accepted.length ? accepted.reduce((a, b) => (b.confidence > a.confidence ? b : a)) : bands[0];
    return {
      freq: primary.freq,
      confidence: primary.confidence,
      reason: primary.reason,
      peaks: primary.peaks,
      accepted: accepted.length > 0,
      bands,
      onsetSample: cap.onsetSample,
      endSample: start + n - 1,
      computeMs: now() - t0,
      peakRms: cap.peakRms,
      noiseRms: cap.noiseRms,
    };
  }
}

function now(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}
