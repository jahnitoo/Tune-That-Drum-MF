// Cents-mètre : barre LED segmentée de −50 à +50 cents (reprise de Holy Pitch!), aiguille cyan,
// zone verte = tolérance, verdict ACCORDÉ / MONTER / DESCENDRE la tension.
import { formatCents } from "../dsp/cents";

const SEGMENTS = 41; // 2,5 cents par segment, un segment central à 0
const SPAN = 50;

export type Verdict = "good" | "near" | "off" | null;

export function verdictOf(c: number | null, tol: number): Verdict {
  if (c === null) return null;
  const a = Math.abs(c);
  return a <= tol ? "good" : a <= tol * 3 ? "near" : "off";
}

interface Props {
  cents: number | null;
  tol: number;
  /** Mesure en cours d'analyse : la barre est atténuée. */
  pending?: boolean;
}

export function CentsMeter({ cents, tol, pending }: Props) {
  const v = verdictOf(cents, tol);
  const clamped = cents === null ? null : Math.max(-SPAN, Math.min(SPAN, cents));
  const segOf = (c: number) => Math.round(((c + SPAN) / (2 * SPAN)) * (SEGMENTS - 1));
  const lit = clamped === null ? -99 : segOf(clamped);
  const label =
    cents === null ? "En attente d’un coup" : v === "good" ? "ACCORDÉ" : cents < 0 ? "MONTER la tension" : "DESCENDRE la tension";

  return (
    <div className={"meter" + (pending ? " meter-pending" : "")}>
      <div className="meter-bar" aria-hidden="true">
        {Array.from({ length: SEGMENTS }, (_, i) => {
          const c = (i / (SEGMENTS - 1)) * 2 * SPAN - SPAN;
          const zone = Math.abs(c) <= Math.max(tol, 1.25) ? "zgood" : Math.abs(c) <= tol * 3 ? "znear" : "";
          const on = Math.abs(i - lit) <= 1 ? " on " + v : "";
          return <span key={i} className={`meter-led ${zone}${on}`} />;
        })}
        <span className="meter-needle" style={{ left: clamped === null ? "50%" : `${((clamped + SPAN) / (2 * SPAN)) * 100}%`, opacity: clamped === null ? 0 : 1 }} />
      </div>
      <div className="meter-scale" aria-hidden="true">
        <span>−50</span>
        <span>−25</span>
        <span>0</span>
        <span>+25</span>
        <span>+50</span>
      </div>
      <div className={"meter-verdict " + (v ?? "")} role="status">
        {v && v !== "good" && (
          <svg className="meter-arrow" viewBox="0 0 20 20" aria-hidden="true">
            <path d={cents! < 0 ? "M10 3 L18 15 H2 Z" : "M10 17 L18 5 H2 Z"} fill="currentColor" />
          </svg>
        )}
        <span>{label}</span>
        <span className="meter-cents">{cents === null ? "" : formatCents(cents)}</span>
      </div>
    </div>
  );
}
