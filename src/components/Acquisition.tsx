// Indicateur d'acquisition : combien de frappes cohérentes, lesquelles, lesquelles ont été écartées.
// Pendant la période figée, la barre se vide sur 3 s avant le retour automatique en attente.
// Hauteur fixe (rien ne bouge quand l'état change).
import type { CycleView } from "../dsp/cycle";
import { FREEZE_MS } from "../dsp/cycle";
import type { Mode } from "../dsp/detect";

interface Props {
  view: CycleView;
  mode: Mode;
  /** Micro actif. */
  running: boolean;
}

export function Acquisition({ view, mode, running }: Props) {
  const frozen = view.phase === "frozen";
  const n = view.coherent.length;
  const progress = frozen ? view.frozenLeftMs / FREEZE_MS : Math.min(1, n / view.required);
  const slots = Array.from({ length: view.required }, (_, i) => view.coherent[i] ?? null);
  const hint = !running
    ? "Démarrez le micro, puis frappez."
    : mode === "center"
      ? "Frappez au centre de la peau, laissez sonner."
      : "Frappez devant n’importe quel tirant, dans l’ordre voulu.";

  return (
    <div className={"acq" + (frozen ? " acq-frozen" : "")} data-testid="acq">
      <div className="acq-head">
        <span className="acq-title">{frozen ? "Valeur figée" : "Acquisition"}</span>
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
            {h ? h.freq.toFixed(1) : "—"}
          </span>
        ))}
      </div>
      <p className={"acq-note" + (view.outliers.length ? " out" : "")}>
        {view.outliers.length
          ? `${view.outliers.length} valeur${view.outliers.length > 1 ? "s" : ""} aberrante${view.outliers.length > 1 ? "s" : ""} écartée${view.outliers.length > 1 ? "s" : ""}`
          : hint}
      </p>
    </div>
  );
}
