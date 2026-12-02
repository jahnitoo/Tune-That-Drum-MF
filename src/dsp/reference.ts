// Référence perso : « le son qui me plaît », mémorisé à partir du spectre à maximum figé (RTA max).
//
// Ce que l'on garde, à la demande de l'utilisateur (accordage surtout visuel, veto de l'oreille) :
//  - f1 : le centre de la BOSSE de H1, large, jugée au jugé ;
//  - f2 : le PIC de H2, net, lu avec précision. Il est cherché au-dessus de f1 (de 1,7 à 2,8 × f1) et non à 2 × f1 :
//    les modes d'une peau ne sont pas des multiples exacts, et le 1,59 × f1 (mode 1,1) est volontairement exclu ;
//  - la forme d'ensemble du spectre autour de H1, normalisée (0 dB au sommet de la bosse H1), sur une grille
//    logarithmique de fréquences absolues : elle sert de fantôme à superposer au spectre vivant.
//
// Les références « laboratoire » (le tableau Tune-Bot) ne passent jamais ici : on ne les modifie ni ne les remplace.
// Pur calcul, sans DOM : testé par Vitest.

export interface RefSound {
  /** Centre de la bosse H1 (Hz). */
  f1: number;
  /** Pic H2 (Hz), null si aucun pic net n'a été trouvé. */
  f2: number | null;
  /** Bornes de la grille de la forme (Hz). */
  fLo: number;
  fHi: number;
  /** Forme normalisée (dB), `SHAPE_POINTS` valeurs réparties en log entre fLo et fHi, 0 = sommet de la bosse H1. */
  shape: number[];
  /** Horodatage de la capture (ms depuis 1970). */
  at: number;
}

export const SHAPE_POINTS = 128;
/** Un pic doit dépasser le plancher (médiane) d'au moins ce nombre de dB pour compter. */
const MIN_ABOVE_FLOOR = 12;
const SHAPE_FLOOR_DB = -60;

/** Accumule le maximum, bin par bin, sans jamais décroître (RTA à maximum figé). */
export function holdMax(maxDb: Float32Array, frame: ArrayLike<number>): void {
  const n = Math.min(maxDb.length, frame.length);
  for (let k = 0; k < n; k++) {
    const v = frame[k];
    if (v > maxDb[k]) maxDb[k] = v;
  }
}

/** Interpolation parabolique autour de la case k : position fractionnaire du sommet (en cases). */
function parabolic(a: ArrayLike<number>, k: number): number {
  const l = a[k - 1];
  const c = a[k];
  const r = a[k + 1];
  const d = l - 2 * c + r;
  if (!(d < 0)) return k;
  return k + Math.max(-0.5, Math.min(0.5, (0.5 * (l - r)) / d));
}

/** Moyenne mobile triangulaire sur ±2 cases : lisse la bosse sans la déplacer. */
function smooth(a: ArrayLike<number>): Float64Array {
  const out = new Float64Array(a.length);
  const w = [1, 2, 3, 2, 1];
  for (let k = 0; k < a.length; k++) {
    let s = 0;
    let t = 0;
    for (let j = -2; j <= 2; j++) {
      const v = a[k + j];
      if (v === undefined || !Number.isFinite(v)) continue;
      s += v * w[j + 2];
      t += w[j + 2];
    }
    out[k] = t ? s / t : -200;
  }
  return out;
}

function median(a: ArrayLike<number>, lo: number, hi: number): number {
  const v: number[] = [];
  for (let k = lo; k <= hi; k++) if (Number.isFinite(a[k])) v.push(a[k]);
  v.sort((x, y) => x - y);
  return v.length ? v[v.length >> 1] : -200;
}

/**
 * `maxDb` : spectre à maximum figé (dB, une valeur par case FFT de largeur `binHz`). `refHz` : référence laboratoire H1
 * pour ce mode, qui sert seulement à situer la bosse H1 (de 0,65 à 1,5 × refHz).
 * Renvoie null si rien d'assez net ne ressort (aucune frappe, bruit seul).
 */
export function extractReference(maxDb: ArrayLike<number>, binHz: number, refHz: number, at = Date.now()): RefSound | null {
  const n = maxDb.length;
  const bin = (f: number) => Math.max(2, Math.min(n - 3, Math.round(f / binHz)));
  const sm = smooth(maxDb);

  // Plancher : médiane du spectre sur la zone utile.
  const floor = median(maxDb, bin(refHz * 0.5), bin(refHz * 4));

  // H1 : sommet du spectre lissé dans la fenêtre de la cible, raffiné par parabole.
  let k1 = -1;
  for (let k = bin(refHz * 0.65); k <= bin(refHz * 1.5); k++) if (k1 < 0 || sm[k] > sm[k1]) k1 = k;
  if (k1 < 0 || sm[k1] < floor + MIN_ABOVE_FLOOR) return null;
  const f1 = parabolic(sm, k1) * binHz;

  // H2 : pic net (spectre non lissé) entre 1,7 et 2,8 × f1.
  let k2 = -1;
  const lo2 = bin(f1 * 1.7);
  const hi2 = bin(f1 * 2.8);
  for (let k = lo2; k <= hi2; k++) if (k2 < 0 || maxDb[k] > maxDb[k2]) k2 = k;
  const f2 = k2 >= 0 && maxDb[k2] >= floor + MIN_ABOVE_FLOOR && maxDb[k2] >= maxDb[k2 - 1] && maxDb[k2] >= maxDb[k2 + 1] ? parabolic(maxDb, k2) * binHz : null;

  // Forme : grille logarithmique de 0,6 à 2,6 × f1, lissée, normalisée sur le sommet de la bosse H1.
  const fLo = Math.max(30, f1 * 0.6);
  const fHi = Math.min(2000, f1 * 2.6);
  const at_ = (f: number) => {
    const x = f / binHz;
    const k = Math.max(1, Math.min(n - 3, Math.floor(x)));
    const u = x - k;
    return sm[k] * (1 - u) + sm[k + 1] * u;
  };
  const raw: number[] = [];
  for (let i = 0; i < SHAPE_POINTS; i++) raw.push(at_(fLo * Math.pow(fHi / fLo, i / (SHAPE_POINTS - 1))));
  // Sommet de la bosse H1 sur la grille : normalisation « focus H1 ».
  let top = -Infinity;
  for (let i = 0; i < SHAPE_POINTS; i++) {
    const f = fLo * Math.pow(fHi / fLo, i / (SHAPE_POINTS - 1));
    if (f >= f1 * 0.8 && f <= f1 * 1.25) top = Math.max(top, raw[i]);
  }
  const shape = raw.map((v) => Math.max(SHAPE_FLOOR_DB, Math.round((v - top) * 10) / 10));
  return { f1, f2, fLo, fHi, shape, at };
}

/** Valeur (dB, normalisée) de la forme à la fréquence f, par interpolation sur la grille logarithmique ; null hors de la grille. */
export function shapeAt(ref: RefSound, f: number): number | null {
  if (f < ref.fLo || f > ref.fHi) return null;
  const t = (Math.log(f / ref.fLo) / Math.log(ref.fHi / ref.fLo)) * (ref.shape.length - 1);
  const i = Math.min(ref.shape.length - 2, Math.floor(t));
  const u = t - i;
  return ref.shape[i] * (1 - u) + ref.shape[i + 1] * u;
}

/** Clé de stockage : une référence par fût (type, diamètre), par peau et par mode. */
export const refKey = (type: string, diameter: number, head: string, mode: string) => `${type}|${diameter}|${head}|${mode}`;
