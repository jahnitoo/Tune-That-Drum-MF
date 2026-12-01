// Diode de rythme façon métronome : un flash à chaque temps du rythme de frappe conseillé.
// Visuel seulement (un clic sonore serait capté par le micro). Pendant la période où la valeur est figée la diode
// s'éteint (inutile de frapper) ; à la fin elle repart, premier flash immédiat : c'est le signal pour recommencer.
interface Props {
  /** Clignote (micro actif, en attente de frappes). */
  active: boolean;
  intervalMs: number;
  /** Change pour faire repartir le rythme (démarrage du micro, retour en attente) : le premier flash est immédiat. */
  epoch: number;
}

export function BeatLed({ active, intervalMs, epoch }: Props) {
  return (
    <span
      key={epoch}
      className={"beat" + (active ? " run" : "")}
      style={{ ["--beat" as string]: `${intervalMs}ms` }}
      data-testid="beat"
      data-active={active ? "1" : "0"}
      data-interval={intervalMs}
      aria-hidden="true"
    />
  );
}

/** "1,1 s" */
export const fmtSeconds = (ms: number) => `${(ms / 1000).toFixed(ms % 100 === 0 ? 1 : 2).replace(".", ",")} s`;
