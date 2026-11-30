// Spectre en dB d'un extrait de signal : fenêtre de Hann + FFT zéro-paddée.
import { FFT } from "./fft";

const hannCache = new Map<number, Float64Array>();

/** Fenêtre de Hann de longueur n (mise en cache, les longueurs se répètent d'un coup à l'autre). */
export function hann(n: number): Float64Array {
  let w = hannCache.get(n);
  if (!w) {
    w = new Float64Array(n);
    // Fenêtre symétrique, nulle aux deux bouts.
    for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
    hannCache.set(n, w);
  }
  return w;
}

const fftCache = new Map<number, FFT>();
export function getFFT(n: number): FFT {
  let f = fftCache.get(n);
  if (!f) {
    f = new FFT(n);
    fftCache.set(n, f);
  }
  return f;
}

export interface Spectrum {
  /** Magnitude en dB, indices 0..fftSize/2. Une sinusoïde d'amplitude 1 donne environ 0 dB. */
  db: Float64Array;
  /** Largeur d'une case en Hz (sampleRate / fftSize). */
  binHz: number;
  /** Facteur de zéro-padding (fftSize / longueur réelle) : nombre de cases par "vraie" case de résolution. */
  pad: number;
}

/**
 * Spectre en dB de `x` (fenêtre de Hann sur toute sa longueur, puis zéro-padding à `fftSize`).
 * Normalisé par la somme de la fenêtre : le niveau d'une sinusoïde ne dépend pas de la durée de l'extrait,
 * les seuils en dB restent donc comparables entre fenêtres de 150 et 400 ms.
 */
export function spectrumDb(x: ArrayLike<number>, sampleRate: number, fftSize: number): Spectrum {
  const n = Math.min(x.length, fftSize);
  const w = hann(n);
  const buf = new Float64Array(n);
  let wsum = 0;
  for (let i = 0; i < n; i++) {
    buf[i] = x[i] * w[i];
    wsum += w[i];
  }
  const power = new Float64Array(fftSize / 2 + 1);
  getFFT(fftSize).powerSpectrum(buf, power);
  // Amplitude A → pic |X| ≈ A·wsum/2 ; on ramène ce pic à 20·log10(A).
  const ref = 20 * Math.log10(wsum / 2);
  const db = new Float64Array(power.length);
  for (let k = 0; k < power.length; k++) db[k] = 10 * Math.log10(power[k] + 1e-30) - ref;
  return { db, binHz: sampleRate / fftSize, pad: fftSize / n };
}
