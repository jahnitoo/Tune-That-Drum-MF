// Harmoniques combinées : H1 & H2, H2 & H3, ou H1 & H2 & H3, pour fiabiliser la mesure.
//
// Principe : une même frappe est analysée dans une plage par harmonique sélectionnée (une seule FFT).
// Chaque harmonique donne son propre écart en cents à SA référence théorique (cible × h) ; l'écart d'une
// frappe est la MÉDIANE de ces écarts. C'est robuste : si le micro rate une harmonique (le grave d'une
// grosse caisse, par exemple), les autres tiennent la mesure. Un réglage de tension déplace tous les modes
// de la même quantité en cents, c'est pourquoi on compare des écarts et non des fréquences brutes.
//
// On NE suppose PAS que les modes d'une peau sont des multiples exacts du fondamental : aucune division
// de fréquence par h n'est utilisée pour « retrouver » un fondamental. Les références ×2 et ×3 sont
// théoriques ; si une harmonique est systématiquement décalée par rapport à elle, ce décalage est visible
// dans `parts` (écart par harmonique) et pèse sur la médiane.
//
// La valeur résumée est exprimée à l'échelle de H1 (référence × 2^(écart médian / 1200)) pour pouvoir être
// comparée directement à la cible, empilée et stabilisée sur plusieurs frappes comme n'importe quelle fréquence.
import { median, type HitPart } from "./stabilizer";

export interface BandInput {
  h: number;
  freq: number | null;
  confidence: number;
  accepted: boolean;
  reason?: string;
}

export interface HitMeasure {
  accepted: boolean;
  /** Fréquence de la frappe : mesurée telle quelle (une harmonique), ou équivalente H1 (combinaison). */
  freq: number;
  confidence: number;
  reason?: string;
  /** Fréquence réellement mesurée dans chaque plage retenue. */
  parts: HitPart[];
}

/** Au moins 2 harmoniques doivent être détectées sur la frappe pour qu'une combinaison compte. */
export const MIN_BANDS_COMBINED = 2;

const centsOf = (f: number, ref: number) => 1200 * Math.log2(f / ref);

const reject = (reason: string, confidence = 0): HitMeasure => ({ accepted: false, freq: 0, confidence, reason, parts: [] });

/**
 * `ref` : référence H1 (cible du fût pour ce mode et cette peau). `selection` : harmoniques choisies.
 * `bands` : résultats par plage renvoyés par l'analyseur pour cette frappe.
 */
export function combineBands(bands: BandInput[], ref: number, selection: number[]): HitMeasure {
  const hs = [...new Set(selection)].sort((a, b) => a - b);
  const byH = new Map(bands.map((b) => [b.h, b]));
  // Frappe analysée avec un autre réglage (changement en cours de route) : on ne la mélange pas aux autres.
  if (!hs.length || hs.some((h) => !byH.has(h)) || byH.size !== hs.length) return reject("réglage modifié pendant la frappe");

  const valid = hs.map((h) => byH.get(h)!).filter((b) => b.accepted && b.freq !== null);

  if (hs.length === 1) {
    const b = byH.get(hs[0])!;
    if (!valid.length) return reject(b.reason ?? "mesure peu fiable", b.confidence);
    return { accepted: true, freq: b.freq as number, confidence: b.confidence, parts: [{ h: b.h, freq: b.freq as number }] };
  }

  if (valid.length < MIN_BANDS_COMBINED) {
    const first = byH.get(hs[0])!;
    return reject(valid.length === 0 ? (first.reason ?? "aucun pic dans les plages") : `${valid.length} harmonique sur ${hs.length} détectée`);
  }
  const devs = valid.map((b) => centsOf(b.freq as number, ref * b.h));
  const mid = median(devs);
  const meanConf = valid.reduce((a, b) => a + b.confidence, 0) / valid.length;
  return {
    accepted: true,
    freq: ref * Math.pow(2, mid / 1200),
    // Plus d'harmoniques retenues, plus la frappe est fiable.
    confidence: Math.min(1, meanConf * (0.8 + 0.2 * (valid.length / hs.length))),
    parts: valid.map((b) => ({ h: b.h, freq: b.freq as number })),
  };
}
