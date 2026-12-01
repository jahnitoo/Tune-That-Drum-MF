// Sélecteur d'harmoniques : H1 | H2 | H3 (avec la fréquence de référence sous chaque bouton), et dessous trois
// combinaisons pour fiabiliser la mesure : H1 & H2, H2 & H3, H1 & H2 & H3.
// Même composant sur l'accordeur et sur l'écran zoom : c'est le même réglage (mémorisé par fût).
import { fmtHz, harmonicHz, harmonicsLabel, HARMONIC_SETS, HARMONICS, sameSet, type Harmonic } from "../lib/presets";

interface Props {
  /** Référence H1 (cible du fût pour ce mode et cette peau), en Hz. */
  refHz: number;
  value: Harmonic[];
  onChange: (hs: Harmonic[]) => void;
}

const COMBOS = HARMONIC_SETS.filter((s) => s.length > 1);

export function HarmonicBar({ refHz, value, onChange }: Props) {
  return (
    <div className="harm-wrap" role="group" aria-label="Harmoniques mesurées">
      <div className="harm">
        {HARMONICS.map((h) => {
          const on = sameSet(value, [h]);
          return (
            <button key={h} type="button" data-h={h} className={"harm-btn" + (on ? " on" : "")} aria-pressed={on} onClick={() => onChange([h])}>
              <span className="harm-name">H{h}</span>
              <span className="harm-hz">{fmtHz(harmonicHz(refHz, h))} Hz</span>
            </button>
          );
        })}
      </div>
      <div className="harm harm-mix" role="group" aria-label="Harmoniques combinées">
        {COMBOS.map((set) => {
          const on = sameSet(value, set);
          return (
            <button key={set.join("")} type="button" data-h={set.join("")} className={"harm-btn" + (on ? " on" : "")} aria-pressed={on} onClick={() => onChange(set)}>
              <span className="harm-name">{harmonicsLabel(set)}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
