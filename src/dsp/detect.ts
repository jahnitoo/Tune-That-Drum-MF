// Sélection de la fréquence d'un coup de fût, à partir d'un extrait du decay (attaque déjà retirée).
//
// Une peau n'est pas harmonique : au-dessus du fondamental f (mode 0,1), on trouve environ
// 1,59f (mode 1,1), 2,14f (2,1), 2,30f (0,2), 2,65f (3,1)… Les modes aigus meurent vite,
// le fondamental est ce qui tient le plus longtemps.
//
// - Center pitch : le pic le plus bas, assez prononcé ET encore présent dans la seconde moitié du decay.
//   Bonus de confiance s'il existe un pic vers 1,59f (la signature d'une peau).
// - Lug pitch (tap près du bord devant un tirant) : le pic dominant de la plage.
import { bandMax, findPeaks, medianDb, type Peak } from "./peaks";
import { spectrumDb, type Spectrum } from "./spectrum";

export type Mode = "center" | "lug";

export interface DetectOptions {
  sampleRate: number;
  mode: Mode;
  /** Plage de recherche (Hz). */
  fMin: number;
  fMax: number;
  /** Taille de FFT (zéro-padding). 65536 par défaut. */
  fftSize?: number;
  /**
   * Bande passante du filtrage appliqué en amont (HPF / LPF), null = signal brut. Le détecteur en tient
   * compte : le plancher de bruit n'est estimé que dans la bande, et le bonus du mode 1,1 n'est exigé
   * que s'il tombe dans la bande.
   */
  band?: { hpf: number; lpf: number } | null;
}

export interface Detection {
  /** Fréquence retenue (Hz), null si aucun candidat. */
  freq: number | null;
  /** Confiance 0..1. Le seuil d'acceptation est appliqué par l'appelant. */
  confidence: number;
  /** Pourquoi rien n'a été trouvé, ou ce qui a affaibli la confiance (debug). */
  reason?: string;
  /** Pics significatifs de la plage (debug, spectre). */
  peaks: Peak[];
}

/** Ratio du mode 1,1 par rapport au fondamental (membrane circulaire idéale). */
export const MODE_11 = 1.594;

/** Écart minimal d'un pic au-dessus de ses cols pour compter (dB). */
const MIN_PROMINENCE = 6;
/** Un candidat ne peut pas être plus de 25 dB sous le pic le plus fort de la plage. */
const MAX_BELOW_TOP = 25;
/** Un candidat doit dépasser le plancher (médiane du spectre) d'au moins 15 dB. */
const MIN_ABOVE_FLOOR = 15;

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** Options communes à toutes les plages d'une même frappe. */
type SharedOptions = Omit<DetectOptions, "fMin" | "fMax">;

export interface BandRange {
  fMin: number;
  fMax: number;
}

/** Spectres partagés par toutes les plages : un seul calcul de FFT par frappe, quel que soit le nombre d'harmoniques. */
interface Spectra {
  full: Spectrum;
  /** Spectre de la seconde moitié de l'extrait (persistance), calculé seulement si un mode center le demande. */
  late: () => Spectrum;
}

function selectInBand(sp: Spectra, o: SharedOptions, fMin: number, fMax: number): Detection {
  const full = sp.full;
  // On cherche les pics jusqu'à 1,7·fMax pour pouvoir vérifier la présence du mode 1,1.
  let upper = Math.min(o.sampleRate / 2 - 1, fMax * 1.7);
  if (o.band) upper = Math.min(upper, o.band.lpf);
  const all = findPeaks(full, fMin, upper);
  const inRange = all.filter((p) => p.freq >= fMin && p.freq <= fMax && p.prominence >= MIN_PROMINENCE);
  if (!inRange.length) return { freq: null, confidence: 0, reason: "aucun pic dans la plage", peaks: [] };

  const floor = medianDb(full, fMin, upper);
  const top = Math.max(...inRange.map((p) => p.db));
  const significant = inRange.filter((p) => p.db >= top - MAX_BELOW_TOP && p.db >= floor + MIN_ABOVE_FLOOR);
  if (!significant.length) return { freq: null, confidence: 0, reason: "signal trop faible", peaks: inRange };

  const promScore = (p: Peak) => clamp01((p.prominence - MIN_PROMINENCE) / 18);
  const snrScore = (p: Peak) => clamp01((p.db - floor - MIN_ABOVE_FLOOR) / 25);

  if (o.mode === "lug") {
    const sorted = [...significant].sort((a, b) => b.db - a.db);
    const best = sorted[0];
    // Dominance : un deuxième pic presque aussi fort rend le choix ambigu.
    const dom = sorted.length > 1 ? clamp01((best.db - sorted[1].db) / 8) : 1;
    const confidence = 0.4 * promScore(best) + 0.3 * snrScore(best) + 0.3 * dom;
    return { freq: best.freq, confidence, reason: dom < 0.3 ? "deux pics de niveau proche" : undefined, peaks: significant };
  }

  // Center : persistance mesurée sur la seconde moitié de l'extrait (les modes aigus y ont presque disparu).
  const late = sp.late();
  const lateFloor = medianDb(late, fMin, upper);
  let lateTop = -Infinity;
  for (const p of significant) lateTop = Math.max(lateTop, bandMax(late, p.freq, 0.015));
  const persists = (p: Peak) => {
    const l = bandMax(late, p.freq, 0.015);
    return l >= lateTop - 20 && l >= lateFloor + 10;
  };

  const byFreq = [...significant].sort((a, b) => a.freq - b.freq);
  const persistent = byFreq.filter(persists);
  const chosen = persistent[0] ?? byFreq[0];
  const isPersistent = persistent.length > 0;

  // Signature d'une peau : un vrai pic vers 1,59f (±3 %), nettement au-dessus du plancher
  // (le bruit de fond produit toujours de petits maxima locaux, ils ne comptent pas).
  // Avec filtrage, un partenaire situé au-delà de la coupure haute est atténué : le critère n'est alors
  // pas applicable (et non « absent »), son poids est redistribué.
  const partnerApplicable = !o.band || chosen.freq * MODE_11 <= o.band.lpf * 0.9;
  const partner = all.some(
    (p) =>
      p.prominence >= MIN_PROMINENCE &&
      p.db >= floor + MIN_ABOVE_FLOOR &&
      p.db >= chosen.db - 30 &&
      Math.abs(p.freq / chosen.freq - MODE_11) < MODE_11 * 0.03,
  );

  let confidence = 0.35 * promScore(chosen) + 0.25 * snrScore(chosen) + 0.25 * (isPersistent ? 1 : 0) + 0.15 * (partner ? 1 : 0);
  if (!partnerApplicable) confidence /= 0.85;
  if (!isPersistent) confidence *= 0.6;
  return {
    freq: chosen.freq,
    confidence: clamp01(confidence),
    reason: isPersistent ? undefined : "aucun pic ne tient dans le decay",
    peaks: significant,
  };
}

/**
 * Détection dans plusieurs plages d'une même frappe (harmoniques combinées) : la FFT de l'extrait est calculée
 * une seule fois, puis chaque plage fait sa propre sélection de pic. Un résultat par plage, dans l'ordre.
 */
export function analyzeBands(x: Float32Array, o: SharedOptions, bands: BandRange[]): Detection[] {
  const fftSize = o.fftSize ?? 65536;
  const full = spectrumDb(x, o.sampleRate, fftSize);
  let lateSpec: Spectrum | null = null;
  const sp: Spectra = {
    full,
    late: () => {
      if (!lateSpec) lateSpec = spectrumDb(x.subarray(x.length >> 1), o.sampleRate, fftSize);
      return lateSpec;
    },
  };
  return bands.map((b) => selectInBand(sp, o, b.fMin, b.fMax));
}

/** Détection dans une seule plage. */
export function analyzeDecay(x: Float32Array, o: DetectOptions): Detection {
  return analyzeBands(x, o, [{ fMin: o.fMin, fMax: o.fMax }])[0];
}
