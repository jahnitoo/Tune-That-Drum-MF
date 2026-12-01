// Rythme de frappe conseillé : l'intervalle entre deux coups pour une bonne mesure, affiché par une diode
// façon métronome. Visuel seulement : un clic sonore serait capté par le micro.
//
// Pourquoi un rythme dépend du fût : frapper pendant que le coup précédent résonne encore mélange les
// deux mesures, et un fût grave résonne plus longtemps qu'un fût aigu. Le rythme suit donc la fréquence
// qu'on mesure : plus elle est basse, plus on attend.
//
//   intervalle = 1100 ms × (100 Hz / fréquence visée)^0,35, borné à 700–2000 ms, arrondi à 50 ms
//   grosse caisse (41 Hz) ≈ 1,5 s · tom basse (73 Hz) ≈ 1,2 s · tom (110 Hz) ≈ 1,05 s
//   caisse claire (165 Hz) ≈ 0,9 s · lug de caisse claire (229 Hz) ≈ 0,85 s
//
// Le plancher de 700 ms laisse de toute façon de la marge à l'analyse (≈ 360 ms par frappe) : frapper plus
// vite que ça, c'est perdre des coups. Ces valeurs sont des points de départ, pas des constantes physiques :
// un décalage réglable (±) permet de les caler sur la vraie batterie.

export const TEMPO_MIN_MS = 700;
export const TEMPO_MAX_MS = 2000;

export function tapIntervalMs(targetHz: number, offsetMs = 0): number {
  const f = Math.max(20, targetHz);
  const base = Math.min(TEMPO_MAX_MS, Math.max(TEMPO_MIN_MS, 1100 * Math.pow(100 / f, 0.35)));
  return Math.max(500, Math.min(3000, Math.round(base / 50) * 50 + offsetMs));
}
