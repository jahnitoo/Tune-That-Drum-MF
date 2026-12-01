// Indicateur d'acquisition : combien de frappes cohérentes, lesquelles, lesquelles ont été écartées, et la diode
// qui donne le rythme de frappe conseillé. Pendant la période figée, la barre se vide sur 3 s avant le retour
// automatique en attente ; avec des harmoniques combinées, on voit la fréquence mesurée dans chacune.
// Hauteur fixe (rien ne bouge quand l'état change).
import { cents, formatCents } from "../dsp/cents";
import type { CycleView } from "../dsp/cycle";
import { FREEZE_MS } from "../dsp/cycle";
import type { Mode } from "../dsp/detect";
import { BeatLed, fmtSeconds } from "./BeatLed";

interface Props {
  view: CycleView;
  mode: Mode;
  /** Micro actif. */
  running: boolean;
  /** Référence H1 en Hz (pour l'écart de chaque harmonique). */
  refHz: number;
  beat: { intervalMs: number; epoch: number };
}

export function Acquisition({ view, mode, running, refHz, beat }: Props) {
  const frozen = view.phase === "frozen";
  const n = view.coherent.length;
  const progress = frozen ? view.frozenLeftMs / FREEZE_MS : Math.min(1, n / view.required);
  // Valeur figée avec plusieurs harmoniques : la fréquence mesurée dans chacune ; sinon les frappes retenues.
  const showParts = frozen && view.parts.length > 1;
  const slots: ({ label: string; ok: boolean } | null)[] = showParts
    ? view.parts.map((p) => ({ label: `H${p.h} ${p.freq.toFixed(1)}`, ok: true }))
    : Array.from({ length: view.required }, (_, i) => (view.coherent[i] ? { label: view.coherent[i].freq.toFixed(1), ok: true } : null));
  const partsLine = showParts ? view.parts.map((p) => `H${p.h} ${formatCents(cents(p.freq, refHz * p.h))}`).join(" · ") : "";
  const hint = !running
    ? "Démarrez le micro, puis frappez."
    : mode === "center"
      ? "Frappez au centre de la peau, laissez sonner."
      : "Frappez devant n’importe quel tirant, dans l’ordre voulu.";

  return (
    <div className={"acq" + (frozen ? " acq-frozen" : "")} data-testid="acq">
      <div className="acq-head">
        <BeatLed active={running && !frozen} intervalMs={beat.intervalMs} epoch={beat.epoch} />
        <span className="acq-title">{frozen ? "Valeur figée" : "Acquisition"}</span>
        <span className="acq-rhythm" data-testid="acq-rhythm" title="Rythme de frappe conseillé pour ce fût">
          {fmtSeconds(beat.intervalMs)}
        </span>
        <span className="acq-count" data-testid="acq-count">
          {frozen ? `${Math.ceil(view.frozenLeftMs / 1000)} s` : `${n} / ${view.required}`}
        </span>
      </div>
      <div className="acq-bar" aria-hidden="true">
        <span style={{ width: `${Math.round(progress * 100)}%` }} />
      </div>
      <div className="acq-slots" aria-label="Frappes retenues">
        {slots.map((h, i) => (
          <span key={i} className={"acq-slot" + (h ? " ok" : "")}>
            {h ? h.label : "—"}
          </span>
        ))}
      </div>
      <p className={"acq-note" + (view.outliers.length ? " out" : "")} data-testid="acq-note">
        {view.outliers.length
          ? `${view.outliers.length} valeur${view.outliers.length > 1 ? "s" : ""} aberrante${view.outliers.length > 1 ? "s" : ""} écartée${view.outliers.length > 1 ? "s" : ""}`
          : partsLine || hint}
      </p>
    </div>
  );
}
