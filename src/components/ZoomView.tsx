// Écran zoom : les deux graphiques (EQ et spectrogramme) en grand sur un seul écran sans défilement. On y retrouve
// le réglage d'harmoniques (le même que sur l'accordeur), le zoom en fréquence (bande H1–H2 ou vue complète), le RTA à
// maximum figé (avec remise à zéro), la référence perso (« Mémoriser ce son », violet) et un bouton Retour. Les
// références laboratoire (ambre) ne sont jamais touchées. La mesure automatique n'apparaît que si elle est activée.
import { formatCents } from "../dsp/cents";
import type { CycleView } from "../dsp/cycle";
import type { Mode } from "../dsp/detect";
import type { RefSound } from "../dsp/reference";
import type { FreqRange } from "../dsp/viewband";
import type { Harmonic } from "../lib/presets";
import { BeatLed } from "./BeatLed";
import type { Verdict } from "./CentsMeter";
import { HarmonicBar } from "./HarmonicBar";
import { Spectrogram, type Capture, type LabMark, type SpectroLayout } from "./Spectrogram";

export type ZoomLayout = "split" | "combined";

interface Props {
  analyser: AnalyserNode | null;
  sampleRate: number;
  targets: LabMark[];
  detected: number[];
  band: { hpf: number; lpf: number } | null;
  refHz: number;
  harmonics: Harmonic[];
  onHarmonics: (hs: Harmonic[]) => void;
  beat: { intervalMs: number; epoch: number };
  layout: ZoomLayout;
  onLayout: (l: ZoomLayout) => void;
  /** Axe resserré sur la bande H1–H2 (vrai) ou vue complète (faux). */
  zoomBand: boolean;
  onZoomBand: (b: boolean) => void;
  range: FreqRange;
  showMax: boolean;
  onShowMax: (b: boolean) => void;
  maxResetKey: number;
  onResetMax: () => void;
  personal: RefSound | null;
  captureRef: { current: (() => Capture | null) | null };
  onMemorize: () => void;
  onClearRef: () => void;
  /** Retour d'information de la dernière action sur la référence (« Mémorisé… »). */
  refNote: string;
  autoMeasure: boolean;
  mode: Mode;
  view: CycleView;
  cents: number | null;
  verdict: Verdict;
  running: boolean;
  starting: boolean;
  onToggleMic: () => void;
  onClose: () => void;
}

export function ZoomView(p: Props) {
  const frozen = p.view.phase === "frozen";
  const spectro: SpectroLayout = p.layout === "split" ? { kind: "half" } : { kind: "overlay" };
  const verdictText =
    p.cents === null ? (p.running ? (p.mode === "center" ? "Frappez au centre" : "Frappez un tirant") : "Micro coupé") : p.verdict === "good" ? "ACCORDÉ" : p.cents < 0 ? "MONTER" : "DESCENDRE";
  const refText = p.refNote
    ? p.refNote
    : p.personal
      ? `Réf. perso : H1 ${p.personal.f1.toFixed(1)} Hz · H2 ${p.personal.f2 !== null ? p.personal.f2.toFixed(1) + " Hz" : "—"}`
      : "Pas de référence perso : frappez, puis « Mémoriser ce son ».";

  return (
    <div className="zoom" role="dialog" aria-modal="true" aria-label="Spectre en grand">
      <div className="zoom-bar">
        <button type="button" className="zoom-back" onClick={p.onClose} aria-label="Retour à l’accordeur">
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
            <path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" strokeWidth="2.4" />
          </svg>
          <span>Retour</span>
        </button>
        <span className="zoom-title">
          {p.autoMeasure && <BeatLed active={p.running && !frozen} intervalMs={p.beat.intervalMs} epoch={p.beat.epoch} />}
          Spectre
        </span>
        <button type="button" className={"zoom-mic" + (p.running ? " on" : "")} onClick={p.onToggleMic} disabled={p.starting} aria-label={p.running ? "Arrêter le micro" : "Démarrer le micro"}>
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
            {p.running ? (
              <rect x="7" y="7" width="10" height="10" rx="1.5" fill="currentColor" />
            ) : (
              <path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Zm-6 9a6 6 0 0 0 12 0M12 18v3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            )}
          </svg>
        </button>
      </div>

      <HarmonicBar refHz={p.refHz} value={p.harmonics} onChange={p.onHarmonics} />

      {p.autoMeasure && (
        <div className="zoom-read well" data-testid="zoom-read">
          <span className={"zoom-freq" + (p.view.result !== null ? "" : " empty")} data-testid="zoom-freq">
            {p.view.result !== null ? p.view.result.toFixed(1) : "---.-"}
          </span>
          <span className="zoom-unit">Hz</span>
          <span className={"zoom-verdict " + (p.verdict ?? "")} data-testid="zoom-verdict">
            {verdictText}
            {p.cents !== null && <span className="zoom-cents"> {formatCents(p.cents)}</span>}
          </span>
          <span className="zoom-count">{frozen ? `${Math.ceil(p.view.frozenLeftMs / 1000)} s` : `${p.view.coherent.length} / ${p.view.required}`}</span>
        </div>
      )}

      <div className="zoom-modes" role="group" aria-label="Affichage">
        <div className="seg" role="group" aria-label="Plage de fréquences">
          <button type="button" className={"seg-btn" + (p.zoomBand ? " on" : "")} aria-pressed={p.zoomBand} onClick={() => p.onZoomBand(true)}>
            Bande H1–H2
          </button>
          <button type="button" className={"seg-btn" + (!p.zoomBand ? " on" : "")} aria-pressed={!p.zoomBand} onClick={() => p.onZoomBand(false)}>
            Complet
          </button>
        </div>
        <div className="seg" role="group" aria-label="Disposition des graphiques">
          <button type="button" className={"seg-btn" + (p.layout === "split" ? " on" : "")} aria-pressed={p.layout === "split"} onClick={() => p.onLayout("split")}>
            50 / 50
          </button>
          <button type="button" className={"seg-btn" + (p.layout === "combined" ? " on" : "")} aria-pressed={p.layout === "combined"} onClick={() => p.onLayout("combined")}>
            Combiné
          </button>
        </div>
      </div>

      <div className="zoom-refbar" role="group" aria-label="Maximum figé et référence perso">
        <button type="button" className={"pill" + (p.showMax ? " on" : "")} aria-pressed={p.showMax} onClick={() => p.onShowMax(!p.showMax)}>
          Max figé
        </button>
        <button type="button" className="pill" onClick={p.onResetMax}>
          RAZ
        </button>
        <button type="button" className="pill zoom-memo" onClick={p.onMemorize}>
          Mémoriser ce son
        </button>
        <button type="button" className="pill" disabled={!p.personal} onClick={p.onClearRef}>
          Effacer réf.
        </button>
      </div>
      <p className={"zoom-refinfo" + (p.personal ? " has" : "")} data-testid="zoom-ref" role="status">
        {refText}
      </p>

      <section className="well zoom-graph" aria-label="Graphiques">
        <Spectrogram
          analyser={p.analyser}
          sampleRate={p.sampleRate}
          targets={p.targets}
          detected={p.detected}
          band={p.band}
          layout={spectro}
          height="fill"
          range={p.range}
          showMax={p.showMax}
          maxResetKey={p.maxResetKey}
          personal={p.personal}
          captureRef={p.captureRef}
        />
      </section>
    </div>
  );
}
