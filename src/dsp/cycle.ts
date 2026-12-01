// Cycle de mesure autonome : l'appli se comporte comme un instrument, sans parcours imposé.
//
//   ATTENTE / ACQUISITION  ──(N frappes cohérentes)──▶  VALEUR FIGÉE 3 s  ──▶  tout est purgé, retour
//   Les frappes arrivent une à une ; rien n'est affichée avant stabilisation.        en attente.
//
// - Pendant la période figée, les nouvelles frappes sont IGNORÉES, y compris celle dont le résultat
//   n'arrive qu'après la fin des 3 s mais dont le coup a été donné pendant (on compare l'instant du coup).
// - À la fin : valeur effacée et données d'acquisition purgées. Seules les préférences de l'utilisateur
//   (fût, mode, harmonique, réglages) sont conservées, elles ne sont pas gérées ici.
// - Fenêtre GLISSANTE : on ne garde que les `required + SLIDE_EXTRA` dernières frappes ; chaque nouvelle
//   frappe fait sortir la plus ancienne. 3 frappes cohérentes parmi les 5 dernières suffisent : une frappe ratée
//   ne force pas à recommencer, et les vieilles frappes d'avant un réglage ne pèsent plus longtemps.
// - Les frappes trop anciennes (> windowMs) sont oubliées en plus : après une pause pour tourner une clé,
//   les mesures d'avant ne se mélangent pas à celles d'après.
//
// Pur : le temps est toujours passé en paramètre (testable sans horloge).
import { analyzeHits, type Analysis, type HitPart, type StabHit } from "./stabilizer";

export const FREEZE_MS = 3000;
export const ACQ_WINDOW_MS = 20000;
/** Frappes conservées en plus du seuil : la fenêtre glissante contient `required + SLIDE_EXTRA` frappes. */
export const SLIDE_EXTRA = 2;

export interface CycleConfig {
  /** Nombre de frappes cohérentes nécessaires (défaut : 3, en fenêtre glissante). */
  required: number;
  /** Tolérance relative entre frappes (seuil expérimental : 0,02 = ±2 %). */
  tol: number;
  freezeMs: number;
  windowMs: number;
}

export const DEFAULT_CYCLE: CycleConfig = { required: 3, tol: 0.02, freezeMs: FREEZE_MS, windowMs: ACQ_WINDOW_MS };

export type CyclePhase = "acquiring" | "frozen";
export type HitOutcome = "added" | "stabilized" | "ignored-frozen" | "rejected";

export interface CycleView {
  phase: CyclePhase;
  required: number;
  coherent: StabHit[];
  outliers: StabHit[];
  /** Fréquence figée (médiane), null hors période figée. */
  result: number | null;
  /** Fréquences réellement mesurées par harmonique (harmoniques combinées), figées avec le résultat. */
  parts: HitPart[];
  /** Temps restant avant l'effacement (ms), 0 hors période figée. */
  frozenLeftMs: number;
}

export class MeasureCycle {
  private cfg: CycleConfig;
  private hits: StabHit[] = [];
  private _phase: CyclePhase = "acquiring";
  private frozen: Analysis | null = null;
  /** Fin de la dernière période figée : conservée après le retour en attente pour écarter les coups tardifs. */
  private frozenUntil = 0;

  constructor(cfg: Partial<CycleConfig> = {}) {
    this.cfg = { ...DEFAULT_CYCLE, ...cfg };
  }

  get phase(): CyclePhase {
    return this._phase;
  }

  /** Nouveaux paramètres : l'acquisition repart de zéro (le seuil ou la tolérance ont changé de sens). */
  setConfig(patch: Partial<CycleConfig>): void {
    this.cfg = { ...this.cfg, ...patch };
    this.reset();
  }

  /** Purge complète (changement de fût, de mode, d'harmonique, arrêt du micro…). */
  reset(): void {
    this.hits = [];
    this.frozen = null;
    this._phase = "acquiring";
    this.frozenUntil = 0;
  }

  /**
   * Une frappe analysée. `strikeAt` : instant où le coup a été donné ; `now` : instant d'arrivée du résultat.
   * `accepted` faux (confiance trop faible, aucun pic) : la frappe ne compte pas.
   */
  onHit(hit: { freq: number; confidence: number; accepted: boolean; parts?: HitPart[] }, strikeAt: number, now: number): HitOutcome {
    this.tick(now);
    if (this._phase === "frozen" || strikeAt < this.frozenUntil) return "ignored-frozen";
    if (!hit.accepted || !(hit.freq > 0)) return "rejected";

    this.hits.push({ freq: hit.freq, confidence: hit.confidence, at: now, parts: hit.parts });
    // Fenêtre glissante : les plus récentes seulement.
    const cap = this.cfg.required + SLIDE_EXTRA;
    if (this.hits.length > cap) this.hits = this.hits.slice(-cap);

    const a = analyzeHits(this.hits, this.cfg.tol);
    if (a.coherent.length >= this.cfg.required && a.median !== null) {
      this.frozen = a;
      this._phase = "frozen";
      this.frozenUntil = now + this.cfg.freezeMs;
      this.hits = [];
      return "stabilized";
    }
    return "added";
  }

  /** À appeler régulièrement. Renvoie true si l'état visible a changé (fin de période figée, oubli de frappes). */
  tick(now: number): boolean {
    if (this._phase === "frozen") {
      if (now < this.frozenUntil) return false;
      // Fin des 3 s : valeur effacée, acquisition purgée, retour en attente.
      this._phase = "acquiring";
      this.frozen = null;
      this.hits = [];
      return true;
    }
    const n = this.hits.length;
    this.hits = this.hits.filter((h) => now - h.at <= this.cfg.windowMs);
    return this.hits.length !== n;
  }

  view(now: number): CycleView {
    if (this._phase === "frozen" && this.frozen) {
      return {
        phase: "frozen",
        required: this.cfg.required,
        coherent: this.frozen.coherent,
        outliers: this.frozen.outliers,
        result: this.frozen.median,
        parts: this.frozen.parts,
        frozenLeftMs: Math.max(0, this.frozenUntil - now),
      };
    }
    const a = analyzeHits(this.hits, this.cfg.tol);
    return { phase: "acquiring", required: this.cfg.required, coherent: a.coherent, outliers: a.outliers, result: null, parts: [], frozenLeftMs: 0 };
  }
}
