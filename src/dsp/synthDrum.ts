// Coup de fût synthétique, pour les tests (Vitest, et plus tard le faux micro de Playwright).
// Somme de sinusoïdes amorties aux ratios de modes d'une membrane + burst de bruit à l'attaque
// + bruit de fond. Déterministe (générateur pseudo-aléatoire à graine).

export interface DrumMode {
  /** Fréquence relative au fondamental. */
  ratio: number;
  /** Amplitude initiale. */
  amp: number;
  /** Constante de temps de décroissance (s). */
  tau: number;
}

/** Modes d'une peau, du fondamental (0,1) aux modes aigus qui meurent vite. */
export const DEFAULT_MODES: DrumMode[] = [
  { ratio: 1, amp: 1, tau: 0.35 },
  { ratio: 1.594, amp: 0.6, tau: 0.12 },
  { ratio: 2.136, amp: 0.4, tau: 0.08 },
  { ratio: 2.296, amp: 0.3, tau: 0.07 },
  { ratio: 2.653, amp: 0.25, tau: 0.05 },
  { ratio: 2.918, amp: 0.2, tau: 0.04 },
];

export interface SynthOptions {
  f0: number;
  sampleRate?: number;
  /** Durée totale (s). */
  duration?: number;
  /** Silence (bruit de fond seul) avant le coup (s). */
  preSilence?: number;
  modes?: DrumMode[];
  /** Amplitude et durée (constante de temps, s) du burst de bruit large bande de l'attaque. */
  burstAmp?: number;
  burstTau?: number;
  /** Écart-type du bruit de fond. */
  noise?: number;
  /** Gain global. */
  gain?: number;
  seed?: number;
}

/** PRNG mulberry32 : reproductible d'un test à l'autre. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Bruit gaussien (Box-Muller). */
function gauss(r: () => number): number {
  return Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());
}

export function synthDrum(o: SynthOptions): Float32Array {
  const sr = o.sampleRate ?? 48000;
  const n = Math.round(sr * (o.duration ?? 1));
  const t0 = Math.round(sr * (o.preSilence ?? 0.2));
  const modes = o.modes ?? DEFAULT_MODES;
  const burstAmp = o.burstAmp ?? 0.8;
  const burstTau = o.burstTau ?? 0.006;
  const noise = o.noise ?? 0.002;
  const gain = o.gain ?? 0.3;
  const r = rng(o.seed ?? 1);
  const phases = modes.map(() => r() * 2 * Math.PI);
  const out = new Float32Array(n);

  for (let i = 0; i < n; i++) {
    let v = noise * gauss(r);
    if (i >= t0) {
      const t = (i - t0) / sr;
      let s = 0;
      for (let m = 0; m < modes.length; m++) {
        const md = modes[m];
        s += md.amp * Math.exp(-t / md.tau) * Math.sin(2 * Math.PI * o.f0 * md.ratio * t + phases[m]);
      }
      s += burstAmp * Math.exp(-t / burstTau) * gauss(r);
      v += gain * s;
    }
    out[i] = v;
  }
  return out;
}
