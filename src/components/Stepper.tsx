// Réglage numérique précis par boutons pas à pas : −gros / −petit / valeur / +petit / +gros.
// Plus sûr qu'un curseur au doigt quand le téléphone est posé sur le fût.
interface Props {
  value: number;
  min: number;
  max: number;
  /** Pas fin et pas large (ex. 1 et 10). big = 0 : pas de boutons larges. */
  small: number;
  big?: number;
  unit?: string;
  decimals?: number;
  label: string;
  onChange: (v: number) => void;
}

export function Stepper({ value, min, max, small, big = 0, unit = "", decimals = 0, label, onChange }: Props) {
  const set = (v: number) => onChange(Math.max(min, Math.min(max, Number(v.toFixed(6)))));
  const btn = (d: number) => (
    <button
      type="button"
      className="stp-btn"
      aria-label={`${label} ${d > 0 ? "+" : "−"}${Math.abs(d)}`}
      disabled={d < 0 ? value <= min : value >= max}
      onClick={() => set(value + d)}
    >
      {d > 0 ? "+" : "−"}
      {Math.abs(d)}
    </button>
  );
  return (
    <div className="stp" role="group" aria-label={label}>
      {big > 0 && btn(-big)}
      {btn(-small)}
      <output className="stp-val" aria-live="polite">
        {value.toFixed(decimals)}
        {unit && <span className="stp-unit">{unit}</span>}
      </output>
      {btn(small)}
      {big > 0 && btn(big)}
    </div>
  );
}
