// Sélecteur d'harmonique H1 | H2 | H3, avec la fréquence de référence sous chaque bouton.
// Même composant sur l'accordeur et sur l'écran zoom : c'est le même réglage (mémorisé par fût).
import { fmtHz, harmonicHz, HARMONICS, type Harmonic } from "../lib/presets";

interface Props {
  /** Référence H1 (cible du fût pour ce mode et cette peau), en Hz. */
  refHz: number;
  value: Harmonic;
  onChange: (h: Harmonic) => void;
}

export function HarmonicBar({ refHz, value, onChange }: Props) {
  return (
    <div className="harm" role="group" aria-label="Harmonique mesurée">
      {HARMONICS.map((h) => (
        <button key={h} type="button" className={"harm-btn" + (value === h ? " on" : "")} aria-pressed={value === h} onClick={() => onChange(h)}>
          <span className="harm-name">H{h}</span>
          <span className="harm-hz">{fmtHz(harmonicHz(refHz, h))} Hz</span>
        </button>
      ))}
    </div>
  );
}
