// Filtres coupe-bas (HPF) et coupe-haut (LPF), appliqués au flux d'échantillons AVANT la détection
// de coup et l'analyse. Objectif : isoler la plage cherchée (fût, type d'accordage, harmonique) et
// ignorer ce qui est hors bande : cymbales et charley (aigus), ronflements et manipulations du pied
// de micro (graves), voix.
//
// Chaque filtre est un Butterworth d'ordre 4 (24 dB par octave) : deux sections biquad en cascade,
// de facteurs de qualité Q = 1 / (2·cos(π/8)) et 1 / (2·cos(3π/8)). Coefficients "RBJ Audio EQ
// Cookbook", forme transposée directe II, état en double précision (important pour un HPF de
// quelques dizaines de Hz à 48 kHz).
//
// Pur calcul : aucune dépendance au DOM ni à Web Audio, testé par Vitest.

const BUTTER4_Q = [0.5411961001461969, 1.3065629648763766];

interface Section {
  on: boolean;
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
  z1: number;
  z2: number;
}

const blank = (): Section => ({ on: false, b0: 1, b1: 0, b2: 0, a1: 0, a2: 0, z1: 0, z2: 0 });

function setCoeffs(s: Section, kind: "hp" | "lp", fc: number, q: number, sampleRate: number): void {
  const w0 = (2 * Math.PI * fc) / sampleRate;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  const a0 = 1 + alpha;
  if (kind === "hp") {
    s.b0 = (1 + cos) / 2 / a0;
    s.b1 = -(1 + cos) / a0;
  } else {
    s.b0 = (1 - cos) / 2 / a0;
    s.b1 = (1 - cos) / a0;
  }
  s.b2 = s.b0;
  s.a1 = (-2 * cos) / a0;
  s.a2 = (1 - alpha) / a0;
}

export class BandFilter {
  /** [HPF 1, HPF 2, LPF 1, LPF 2] */
  private sec: Section[] = [blank(), blank(), blank(), blank()];

  constructor(private sampleRate: number) {}

  /** Fréquences de coupure à −3 dB en Hz ; null = pas de filtre de ce côté. L'état interne est conservé. */
  configure(hpf: number | null, lpf: number | null): void {
    this.apply(0, "hp", hpf);
    this.apply(2, "lp", lpf);
  }

  private apply(first: number, kind: "hp" | "lp", fc: number | null): void {
    for (let i = 0; i < 2; i++) {
      const s = this.sec[first + i];
      if (fc === null) {
        s.on = false;
        continue;
      }
      if (!s.on) {
        s.z1 = 0;
        s.z2 = 0;
        s.on = true;
      }
      // Garde-fou : une coupure hors de ]5 Hz ; 0,45·fe[ rendrait le filtre instable ou inutile.
      const f = Math.max(5, Math.min(this.sampleRate * 0.45, fc));
      setCoeffs(s, kind, f, BUTTER4_Q[i], this.sampleRate);
    }
  }

  get active(): boolean {
    return this.sec.some((s) => s.on);
  }

  /** Remet l'état à zéro (changement de signal, redémarrage). */
  reset(): void {
    for (const s of this.sec) {
      s.z1 = 0;
      s.z2 = 0;
    }
  }

  /** Filtre `x` vers `out` (mêmes longueurs ; `out` peut être `x`). Sans section active : simple copie. */
  process(x: Float32Array, out: Float32Array): void {
    const n = x.length;
    if (out !== x) for (let i = 0; i < n; i++) out[i] = x[i];
    for (const s of this.sec) {
      if (!s.on) continue;
      const { b0, b1, b2, a1, a2 } = s;
      let z1 = s.z1;
      let z2 = s.z2;
      for (let i = 0; i < n; i++) {
        const v = out[i];
        const y = b0 * v + z1;
        z1 = b1 * v - a1 * y + z2;
        z2 = b2 * v - a2 * y;
        out[i] = y;
      }
      s.z1 = z1;
      s.z2 = z2;
    }
  }
}
