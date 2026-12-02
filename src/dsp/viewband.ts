// Plage de fréquences affichée sur l'EQ : vue complète (30 Hz – 2 kHz) ou zoom sur la bande H1–H2, et graduations.

export interface FreqRange {
  min: number;
  max: number;
}

export const FULL_RANGE: FreqRange = { min: 30, max: 2000 };

/**
 * Zoom sur la bande de H1 à H2 autour de la référence H1 du fût : de 0,75 × ref à 2,5 × ref (assez de marge pour la
 * bosse H1 et le pic H2, qui n'est jamais à 2 × H1 pile). Si H3 est sélectionnée, la bande monte jusqu'à 3,75 × ref.
 */
export function bandRange(ref: number, harmonics: number[] = [1]): FreqRange {
  const top = harmonics.includes(3) ? 3.75 : 2.5;
  const min = Math.max(FULL_RANGE.min, ref * 0.75);
  const max = Math.min(FULL_RANGE.max, Math.max(ref * top, min * 1.5));
  return { min, max };
}

/** Graduations « rondes » dans la plage : 50, 100, 200, 500… en vue complète ; plus fines quand la plage se resserre. */
export function niceTicks(min: number, max: number): number[] {
  const sets = [
    [1, 2, 5],
    [1, 1.5, 2, 3, 4, 5, 6, 8],
    [1, 1.2, 1.4, 1.6, 1.8, 2, 2.5, 3, 3.5, 4, 4.5, 5, 6, 7, 8, 9],
  ];
  let ticks: number[] = [];
  for (const mantissas of sets) {
    ticks = [];
    for (let d = Math.floor(Math.log10(min)) - 1; d <= Math.ceil(Math.log10(max)); d++) {
      for (const m of mantissas) {
        const f = Math.round(m * Math.pow(10, d) * 1000) / 1000;
        if (f >= min && f <= max) ticks.push(f);
      }
    }
    if (ticks.length >= 5) break;
  }
  return ticks.slice(0, 10);
}

export const fmtTick = (f: number) => (f >= 1000 ? `${Math.round(f / 10) / 100}k` : String(Math.round(f * 10) / 10));
