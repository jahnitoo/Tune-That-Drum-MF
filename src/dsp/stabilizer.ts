// Stabilisation de la mesure sur plusieurs frappes.
//
// Une frappe isolée peut tomber sur un mode parasite, un rebond de baguette ou un bruit de salle.
// On ne retient donc une fréquence que si elle REVIENT : on cherche le plus grand groupe de frappes
// dont les fréquences sont à ±tol (en relatif) de leur médiane ; les autres sont des valeurs
// aberrantes, écartées. La valeur affichée est la médiane du groupe cohérent.

/** Fréquence réellement mesurée dans la plage d'une harmonique (harmoniques combinées). */
export interface HitPart {
  h: number;
  freq: number;
}

export interface StabHit {
  /** Fréquence mesurée sur la frappe (Hz), pic FFT déjà raffiné par interpolation parabolique. */
  freq: number;
  /** Confiance 0..1 de la frappe. */
  confidence: number;
  /** Instant de l'enregistrement (ms, horloge de l'appelant). */
  at: number;
  /** Fréquences mesurées par harmonique, si la frappe en combine plusieurs. */
  parts?: HitPart[];
}

export interface Analysis {
  /** Plus grand groupe de frappes cohérentes. */
  coherent: StabHit[];
  /** Frappes hors du groupe cohérent. */
  outliers: StabHit[];
  /** Médiane du groupe cohérent, null s'il n'y a aucune frappe. */
  median: number | null;
  /** Médiane, par harmonique, des fréquences réellement mesurées dans le groupe cohérent. */
  parts: HitPart[];
}

export function median(v: number[]): number {
  const s = [...v].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function medianParts(hits: StabHit[]): HitPart[] {
  const byH = new Map<number, number[]>();
  for (const hit of hits) for (const p of hit.parts ?? []) byH.set(p.h, [...(byH.get(p.h) ?? []), p.freq]);
  return [...byH.entries()].sort((a, b) => a[0] - b[0]).map(([h, f]) => ({ h, freq: median(f) }));
}

/**
 * `tol` en relatif (0,02 = ±2 %). Chaque frappe sert tour à tour de point de départ ; le groupe est
 * recentré sur sa médiane (3 itérations au plus) puis on garde le plus gros. À taille égale :
 * la plus forte confiance cumulée.
 */
export function analyzeHits(hits: StabHit[], tol: number): Analysis {
  if (!hits.length) return { coherent: [], outliers: [], median: null, parts: [] };
  let best: StabHit[] = [];
  let bestConf = -1;
  const within = (m: number) => hits.filter((h) => Math.abs(h.freq - m) / m <= tol);

  for (const start of hits) {
    let m = start.freq;
    for (let it = 0; it < 3; it++) {
      const nm = median(within(m).map((h) => h.freq));
      if (nm === m) break;
      m = nm;
    }
    const cluster = within(m);
    const conf = cluster.reduce((a, h) => a + h.confidence, 0);
    if (cluster.length > best.length || (cluster.length === best.length && conf > bestConf)) {
      best = cluster;
      bestConf = conf;
    }
  }
  const set = new Set(best);
  return { coherent: best, outliers: hits.filter((h) => !set.has(h)), median: median(best.map((h) => h.freq)), parts: medianParts(best) };
}
