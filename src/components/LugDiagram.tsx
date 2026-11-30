// Schéma du fût vu de dessus : un point par tirant, coloré selon l'écart à la cible.
// On touche un point pour le sélectionner : le prochain coup sera enregistré sur ce tirant.
import { cents, formatCents } from "../dsp/cents";
import { verdictOf } from "./CentsMeter";

interface Props {
  freqs: (number | null)[];
  target: number;
  tol: number;
  selected: number;
  onSelect: (i: number) => void;
}

const SIZE = 200;
const R = 78;

export function LugDiagram({ freqs, target, tol, selected, onSelect }: Props) {
  const n = freqs.length;
  const sel = freqs[selected];
  const measured = freqs.filter((f): f is number => f !== null);
  const spread = measured.length >= 2 ? cents(Math.max(...measured), Math.min(...measured)) : null;
  return (
    <svg className="lugs-svg" viewBox={`0 0 ${SIZE} ${SIZE}`} role="group" aria-label="Tirants">
      <circle cx={SIZE / 2} cy={SIZE / 2} r={R} className="lugs-rim" />
      <circle cx={SIZE / 2} cy={SIZE / 2} r={R - 14} className="lugs-head" />
      <text x={SIZE / 2} y={SIZE / 2 - 14} className="lugs-center-label">
        Tirant {selected + 1}
      </text>
      <text x={SIZE / 2} y={SIZE / 2 + 12} className={"lugs-center-val " + (verdictOf(sel === null ? null : cents(sel, target), tol) ?? "")}>
        {sel === null ? "—" : formatCents(cents(sel, target))}
      </text>
      <text x={SIZE / 2} y={SIZE / 2 + 32} className="lugs-center-sub">
        {spread === null ? "" : `écart max ${Math.round(spread)}c`}
      </text>
      {freqs.map((f, i) => {
        // Tirant 1 en haut (côté batteur), puis sens horaire.
        const a = (i / n) * 2 * Math.PI - Math.PI / 2;
        const x = SIZE / 2 + R * Math.cos(a);
        const y = SIZE / 2 + R * Math.sin(a);
        const c = f === null ? null : cents(f, target);
        const v = verdictOf(c, tol);
        const lx = SIZE / 2 + (R + 0) * Math.cos(a);
        return (
          <g key={i} className={"lugs-pt" + (i === selected ? " sel" : "") + (v ? " " + v : "")} onClick={() => onSelect(i)}>
            {/* Cible tactile large et invisible (≥ 44 px à l'écran). */}
            <circle cx={x} cy={y} r={24} className="lugs-hit" />
            <circle cx={x} cy={y} r={13} className="lugs-dot" />
            <text x={lx} y={y + 4} className="lugs-dot-txt">
              {c === null ? i + 1 : Math.abs(c) >= 99.5 ? (c > 0 ? "+" : "−") + "99" : formatCents(c).replace("c", "")}
            </text>
            <title>{`Tirant ${i + 1}${f ? ` : ${f.toFixed(1)} Hz` : ""}`}</title>
          </g>
        );
      })}
    </svg>
  );
}
