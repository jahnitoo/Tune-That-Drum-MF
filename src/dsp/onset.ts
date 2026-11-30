// Détection d'attaque (coup sur la peau) sur le niveau RMS, adapté de l'OnsetDetector de Holy Pitch! :
// - plancher de bruit suivi en continu (moyenne lente, mise à jour seulement hors attaque) ;
// - seuil adaptatif = max(niveau minimal absolu, plancher × ratio) ;
// - réarmement quand le niveau retombe sous la moitié du seuil (la queue du coup ne redéclenche pas) ;
// - période réfractaire pour ne pas compter deux fois un même coup (rebond de baguette).

export interface OnsetOptions {
  /** RMS minimal pour qu'un coup compte, quel que soit le bruit de fond (0,006 ≈ −44 dBFS). */
  minLevel: number;
  /** Seuil = plancher × ratio (6 ≈ +15,6 dB au-dessus du bruit). */
  ratio: number;
  /** Période réfractaire après un coup (ms). */
  refractoryMs: number;
}

// minLevel bas (−44 dBFS) : une fois filtré sur la bande utile, le signal d'un fût (surtout en H2 / H3)
// est bien plus faible que le signal brut. C'est le plancher de bruit adaptatif qui protège des faux coups.
export const DEFAULT_ONSET: OnsetOptions = { minLevel: 0.006, ratio: 6, refractoryMs: 120 };

export class OnsetDetector {
  /** Plancher de bruit (RMS linéaire). Démarre bas : il remonte vite si la pièce est bruyante. */
  private floor = 0.002;
  private armed = true;
  private lastOnset = -Infinity;

  constructor(private opts: OnsetOptions = DEFAULT_ONSET) {}

  /** Modifie des options en cours de route (période réfractaire suivant la durée d'analyse). */
  setOptions(o: Partial<OnsetOptions>): void {
    this.opts = { ...this.opts, ...o };
  }

  get noiseFloor(): number {
    return this.floor;
  }

  get threshold(): number {
    return Math.max(this.opts.minLevel, this.floor * this.opts.ratio);
  }

  /** `rms` d'une trame courte, à l'instant `tMs`. Renvoie true si c'est une nouvelle attaque. */
  push(rms: number, tMs: number): boolean {
    const th = this.threshold;
    if (rms < th * 0.5) {
      // Hors coup : le plancher suit le bruit ambiant (montée/descente sur ~100 trames).
      this.floor = this.floor * 0.98 + rms * 0.02;
      this.armed = true;
      return false;
    }
    if (this.armed && rms >= th && tMs - this.lastOnset >= this.opts.refractoryMs) {
      this.armed = false;
      this.lastOnset = tMs;
      return true;
    }
    return false;
  }
}
