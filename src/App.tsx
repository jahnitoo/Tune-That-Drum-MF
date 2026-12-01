import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Engine } from "./audio/engine";
import { isBluetooth, listInputs, MicError, type MicErrorCode } from "./audio/mic";
import type { HitMessage, WorkerConfig } from "./audio/protocol";
import { CentsMeter, verdictOf } from "./components/CentsMeter";
import { Acquisition } from "./components/Acquisition";
import { DrumPanel } from "./components/DrumPanel";
import { HarmonicBar } from "./components/HarmonicBar";
import { Spectrogram, STACKED_EQ_PX, STACKED_TOTAL_PX } from "./components/Spectrogram";
import { Stepper } from "./components/Stepper";
import { ZoomView } from "./components/ZoomView";
import { cents, formatNote } from "./dsp/cents";
import { MeasureCycle, type CycleView } from "./dsp/cycle";
import type { Mode } from "./dsp/detect";
import { analysisPlan } from "./dsp/ranges";
import { MIC_HELP } from "./lib/micHelp";
import { LIMITS, loadPrefs, loadPresets, savePrefs, savePresets, TOLERANCE_CENTS, TOLERANCE_LABEL, type Prefs, type Tolerance } from "./lib/prefs";
import { defaultDrum, drumSummary, fmtHz, refFor, targetFor, TYPES, type Harmonic, type Head, type UserPreset } from "./lib/presets";
import type { DrumType } from "./dsp/ranges";
import { useWakeLock } from "./lib/wakeLock";

type Status = "off" | "starting" | "listening" | "analysing";


export function App() {
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
  const [presets, setPresets] = useState<UserPreset[]>(loadPresets);
  const [status, setStatus] = useState<Status>("off");
  const [micError, setMicError] = useState<{ code: MicErrorCode; detail: string } | null>(null);
  // Cycle de mesure autonome : acquisition sur plusieurs frappes, valeur figée 3 s, purge, retour en attente.
  const [cycle] = useState(() => new MeasureCycle({ required: prefs.hitsRequired, tol: prefs.coherencePct / 100 }));
  const [view, setView] = useState<CycleView>(() => cycle.view(0));
  const strikeAt = useRef(0);
  const [rejected, setRejected] = useState<string | null>(null);
  const [lastHit, setLastHit] = useState<HitMessage | null>(null);
  const [level, setLevel] = useState({ rms: 0, floor: 0 });
  const [panelOpen, setPanelOpen] = useState(false);
  const [inputs, setInputs] = useState<MediaDeviceInfo[]>([]);
  const engine = useRef<Engine | null>(null);
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);
  const [zoomOpen, setZoomOpen] = useState(false);

  // Écran zoom : une entrée d'historique est ajoutée à l'ouverture, pour que le geste ou le bouton « retour »
  // d'Android ramène à l'accordeur au lieu de quitter la page.
  const openZoom = () => {
    try {
      history.pushState({ zoom: 1 }, "", "#spectre");
    } catch {
      /* historique indisponible (aperçu) : le bouton Retour de l'écran suffit */
    }
    setZoomOpen(true);
  };
  const closeZoom = () => {
    if (history.state && history.state.zoom) history.back();
    else setZoomOpen(false);
  };
  useEffect(() => {
    const onPop = () => setZoomOpen(false);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const running = status === "listening" || status === "analysing";
  const wake = useWakeLock(running && prefs.keepAwake);
  const { drum, mode } = prefs;
  // Référence H1 (cible du fût pour ce mode et cette peau) et fréquence visée = référence × harmonique.
  const ref = refFor(drum, mode);
  const target = targetFor(drum, mode);
  const tol = TOLERANCE_CENTS[prefs.tolerance];

  useEffect(() => savePrefs(prefs), [prefs]);
  useEffect(() => savePresets(presets), [presets]);
  const update = useCallback((patch: Partial<Prefs>) => setPrefs((p) => ({ ...p, ...patch })), []);

  // Plan d'analyse : plage de recherche + coupures HPF / LPF, adaptés au fût, au type d'accordage
  // (center / lug, via la cible) et à l'harmonique choisie.
  const plan = useMemo(() => analysisPlan(drum.type, drum.diameter, mode, ref, drum.harmonic), [drum.type, drum.diameter, mode, ref, drum.harmonic]);
  const band = prefs.filter ? { hpf: plan.hpf, lpf: plan.lpf } : null;

  const workerConfig = useMemo<WorkerConfig>(
    () => ({
      mode,
      fMin: plan.fMin,
      fMax: plan.fMax,
      skipMs: prefs.skipMs,
      windowMs: prefs.windowMs,
      filter: prefs.filter ? { hpf: plan.hpf, lpf: plan.lpf } : null,
    }),
    [mode, plan, prefs.skipMs, prefs.windowMs, prefs.filter],
  );
  useEffect(() => engine.current?.configure(workerConfig), [workerConfig]);

  // Tout changement de ce qui est mesuré (fût, peau, mode, harmonique, cible, filtre, seuils) purge l'acquisition :
  // les frappes déjà reçues ne se rapportent plus à la même chose. Les préférences, elles, sont conservées.
  const resetKey = [drum.type, drum.diameter, drum.head, drum.harmonic, mode, target, prefs.filter, prefs.skipMs, prefs.windowMs, prefs.hitsRequired, prefs.coherencePct].join("|");
  useEffect(() => {
    cycle.setConfig({ required: prefs.hitsRequired, tol: prefs.coherencePct / 100 });
    setView(cycle.view(performance.now()));
    setRejected(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey]);

  const onHit = useCallback(
    (h: HitMessage) => {
      const now = performance.now();
      setLastHit(h);
      setStatus((s) => (s === "analysing" ? "listening" : s));
      const outcome = cycle.onHit({ freq: h.freq ?? 0, confidence: h.confidence, accepted: h.accepted && h.freq !== null }, strikeAt.current, now);
      // Rien n'est affiché à la volée : seule la stabilisation (ou le rejet) change l'écran.
      setRejected(outcome === "rejected" ? (h.reason ?? "mesure peu fiable") : null);
      setView(cycle.view(now));
    },
    [cycle],
  );

  // Horloge du cycle : fin de la période figée (3 s), oubli des frappes trop anciennes, décompte affiché.
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => {
      const now = performance.now();
      const changed = cycle.tick(now);
      if (changed || cycle.phase === "frozen") setView(cycle.view(now));
    }, 100);
    return () => clearInterval(id);
  }, [running, cycle]);

  const start = async () => {
    setMicError(null);
    setStatus("starting");
    const e = new Engine();
    try {
      await e.start(prefs.deviceId || undefined, workerConfig, {
        onHit,
        onOnset: () => {
          strikeAt.current = performance.now(); // instant du coup : sert à ignorer les coups donnés pendant la période figée
          setStatus((s) => (s === "listening" ? "analysing" : s));
        },
        onLevel: (rms, floor) => setLevel({ rms, floor }),
      });
      engine.current = e;
      setAnalyser(e.analyser);
      setStatus("listening");
      setInputs(await listInputs());
    } catch (err) {
      const me = err instanceof MicError ? err : new MicError("unknown", String(err));
      setMicError({ code: me.code, detail: me.detail });
      setStatus("off");
    }
  };

  const stop = () => {
    engine.current?.stop();
    engine.current = null;
    setAnalyser(null);
    setStatus("off");
    cycle.reset();
    setView(cycle.view(performance.now()));
    setRejected(null);
  };

  useEffect(() => () => engine.current?.stop(), []);
  // Retour sur l'onglet : Chrome a pu suspendre le contexte audio.
  useEffect(() => {
    const onVis = () => document.visibilityState === "visible" && engine.current?.resume();
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  const setMode = (m: Mode) => {
    if (m !== mode) update({ mode: m });
  };

  /** Autre type de fût : on range la config du fût courant (harmonique comprise) et on reprend celle du type choisi. */
  const setType = (t: DrumType) => {
    if (t === drum.type) return;
    setPrefs((p) => ({ ...p, drums: { ...p.drums, [p.drum.type]: p.drum }, drum: p.drums[t] ?? defaultDrum(t) }));
  };
  const cycleType = (dir: 1 | -1) => setType(TYPES[(TYPES.indexOf(drum.type) + dir + TYPES.length) % TYPES.length]);

  const setHead = (h: Head) => {
    if (h !== drum.head) update({ drum: { ...drum, head: h } });
  };
  const setHarmonic = (h: Harmonic) => {
    if (h !== drum.harmonic) update({ drum: { ...drum, harmonic: h } });
  };

  // Valeur affichée : uniquement la fréquence stabilisée, pendant les 3 s où elle est figée.
  const result = view.result;
  const c = result !== null ? cents(result, target) : null;
  const v = verdictOf(c, tol);
  const meanConf = view.coherent.length ? view.coherent.reduce((a, h) => a + h.confidence, 0) / view.coherent.length : 0;
  const settings = engine.current?.settings ?? null;
  const btWarning = settings ? isBluetooth(settings.label) : inputs.some((i) => i.deviceId === prefs.deviceId && isBluetooth(i.label));

  const statusText =
    status === "off"
      ? "Micro coupé"
      : status === "starting"
        ? "Démarrage du micro…"
        : view.phase === "frozen"
          ? "Valeur figée"
          : status === "analysing"
            ? "Analyse du coup…"
            : rejected
              ? `Coup ignoré : ${rejected}`
              : view.coherent.length > 0
                ? `Acquisition : ${view.coherent.length} / ${view.required} frappes cohérentes`
                : mode === "center"
                  ? "Frappez au centre de la peau"
                  : "Frappez devant un tirant, dans l’ordre voulu";

  return (
    <div className="app">
      <header className="hdr">
        <span className="hdr-name">Tune That Drum MF</span>
        <span className="hdr-version" title={`Commit ${__COMMIT__}`}>
          v{__APP_VERSION__} · {__BUILD_DATE__}
        </span>
      </header>

      <div className="drumsel">
        <button type="button" className="drumsel-arrow" onClick={() => cycleType(-1)} aria-label="Type de fût précédent">
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
            <path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" strokeWidth="2.2" />
          </svg>
        </button>
        <div className="drumsel-name" aria-live="polite">
          <span className="drumsel-main" data-testid="drum">
            {drumSummary(drum)}
          </span>
          <span className="drumsel-sub">
            {drum.lugs} tirants · cible {fmtHz(ref)} Hz
          </span>
        </div>
        <button type="button" className="drumsel-arrow" onClick={() => cycleType(1)} aria-label="Type de fût suivant">
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
            <path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" strokeWidth="2.2" />
          </svg>
        </button>
        <button type="button" className="drumsel-more" onClick={() => setPanelOpen(true)} aria-label="Plus de réglages du fût">
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
            <path d="M4 7h10M18 7h2M4 17h4M12 17h8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            <circle cx="16" cy="7" r="2.2" fill="none" stroke="currentColor" strokeWidth="2" />
            <circle cx="10" cy="17" r="2.2" fill="none" stroke="currentColor" strokeWidth="2" />
          </svg>
          <span>Réglages</span>
        </button>
      </div>

      <div className="toggles">
        <div className="seg" role="group" aria-label="Mode de mesure">
          {(["lug", "center"] as Mode[]).map((m) => (
            <button key={m} type="button" className={"seg-btn" + (mode === m ? " on" : "")} aria-pressed={mode === m} onClick={() => setMode(m)}>
              {m === "lug" ? "Lug pitch" : "Center pitch"}
            </button>
          ))}
        </div>
        <div className="seg" role="group" aria-label="Peau">
          {(["batter", "reso"] as Head[]).map((h) => (
            <button key={h} type="button" className={"seg-btn" + (drum.head === h ? " on" : "")} aria-pressed={drum.head === h} onClick={() => setHead(h)}>
              {h === "batter" ? "Frappe" : "Réso"}
            </button>
          ))}
        </div>
      </div>

      <HarmonicBar refHz={ref} value={drum.harmonic} onChange={setHarmonic} />

      <section className="ro well" aria-label="Mesure">
        <div className="ro-line">
          <span className={"ro-freq" + (result !== null ? "" : " empty")} data-testid="freq">
            {result !== null ? result.toFixed(1) : "---.-"}
          </span>
          <span className="ro-unit">Hz</span>
          <span className="ro-side">
            <span className="ro-note">{result !== null ? formatNote(result) : "—"}</span>
            <span className="ro-target">réf. H{drum.harmonic} {target.toFixed(1)} Hz</span>
          </span>
        </div>
        <div className="ro-status">
          <span className={"ro-dot " + status} aria-hidden="true" />
          <span className="ro-status-txt" data-testid="status">
            {statusText}
          </span>
          <span className="ro-conf" title="Confiance moyenne des frappes cohérentes">
            <span className="ro-conf-bar" style={{ width: `${Math.round(meanConf * 100)}%` }} />
          </span>
        </div>
      </section>

      <section className="well meter-well" aria-label="Écart à la cible" data-testid="verdict" data-verdict={v ?? ""}>
        <CentsMeter cents={c} tol={tol} pending={status === "analysing"} />
      </section>

      <section className="well zone" aria-label="Acquisition">
        <Acquisition view={view} mode={mode} running={running} />
      </section>

      <div className="mic">
        <button
          type="button"
          className={"mic-btn" + (running ? " on" : "")}
          onClick={running ? stop : start}
          disabled={status === "starting"}
          aria-label={running ? "Arrêter le micro" : "Démarrer le micro"}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            {running ? (
              <rect x="7" y="7" width="10" height="10" rx="1.5" fill="currentColor" />
            ) : (
              <path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Zm-6 9a6 6 0 0 0 12 0M12 18v3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            )}
          </svg>
        </button>
        <div className="mic-txt">
          <span className="mic-label">{running ? "Arrêter le micro" : "Démarrer le micro"}</span>
          <span className="mic-sub">
            {!running
              ? "Le micro sert seulement à mesurer, rien n’est enregistré."
              : !prefs.keepAwake
                ? "Écran : mise en veille normale"
                : wake === "on"
                  ? "Écran maintenu allumé en ce moment"
                  : wake === "unsupported"
                    ? "Écran : maintien non disponible ici"
                    : "Écran : maintien en attente"}
          </span>
        </div>
        <button type="button" className="mic-zoom" onClick={openZoom} aria-label="Ouvrir le spectre en grand">
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
            <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span>Zoom</span>
        </button>
        <span className="mic-level" aria-hidden="true">
          <span style={{ height: `${Math.min(100, Math.sqrt(level.rms) * 300)}%` }} />
        </span>
      </div>

      <section className="well spectro" style={{ height: STACKED_TOTAL_PX + 2 }} aria-label="Spectrogramme">
        {micError ? (
          <div className="err" role="alert">
            <p className="err-title">{MIC_HELP[micError.code].title}</p>
            <ol className="err-steps">
              {MIC_HELP[micError.code].steps.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
            {micError.detail && <p className="err-detail">{micError.detail}</p>}
          </div>
        ) : zoomOpen ? null /* une seule boucle de dessin à la fois : l'écran zoom a pris le relais */ : (
          <Spectrogram
            analyser={analyser}
            sampleRate={engine.current?.sampleRate ?? 48000}
            target={target}
            detected={result}
            band={band}
            layout={{ kind: "stacked", eqPx: STACKED_EQ_PX }}
            height={STACKED_TOTAL_PX}
          />
        )}
      </section>

      <section className="settings" aria-label="Réglages">
        <h2 className="settings-title">Réglages</h2>

        <div className="set-block">
          <div className="set-row">
            <span className="set-label">Micro</span>
            <span className="set-value">{settings ? (settings.sampleRate ? `${settings.sampleRate} Hz` : "") : "coupé"}</span>
          </div>
          {inputs.length > 1 ? (
            <select
              className="set-select"
              value={prefs.deviceId}
              aria-label="Entrée micro"
              onChange={(e) => {
                update({ deviceId: e.target.value });
                if (running) {
                  stop();
                }
              }}
            >
              <option value="">Micro par défaut</option>
              {inputs.map((i) => (
                <option key={i.deviceId} value={i.deviceId}>
                  {i.label || "Micro sans nom"}
                </option>
              ))}
            </select>
          ) : (
            <p className="set-note">{settings?.label || "Démarrez le micro pour voir les entrées disponibles."}</p>
          )}
          {settings && (
            <p className="set-note">
              Appliqué par le navigateur : annulation d’écho {yesNo(settings.echoCancellation)}, réduction de bruit {yesNo(settings.noiseSuppression)}, gain auto{" "}
              {yesNo(settings.autoGainControl)}.
            </p>
          )}
          {btWarning && (
            <p className="set-warn">
              Micro Bluetooth détecté : il passe en mode téléphone (son étroit, coupé sous ~300 Hz), inutilisable pour un fût. Déconnectez le casque ou choisissez le micro du téléphone.
            </p>
          )}
          {inputs.length > 1 && running && <p className="set-note">Changer d’entrée arrête le micro : redémarrez-le ensuite.</p>}
        </div>

        <div className="set-block">
          <div className="set-row">
            <span className="set-label">Tolérance « accordé »</span>
            <span className="set-value">±{tol} cents</span>
          </div>
          <div className="pills">
            {(["souple", "normal", "strict"] as Tolerance[]).map((t) => (
              <button key={t} type="button" className={"pill" + (prefs.tolerance === t ? " on" : "")} aria-pressed={prefs.tolerance === t} onClick={() => update({ tolerance: t })}>
                {TOLERANCE_LABEL[t]} ±{TOLERANCE_CENTS[t]}
              </button>
            ))}
          </div>
        </div>

        <div className="set-block">
          <div className="set-row">
            <span className="set-label">Filtrage HPF / LPF</span>
            <span className="set-value" data-testid="filter-value">
              {prefs.filter ? `${Math.round(plan.hpf)} – ${Math.round(plan.lpf)} Hz` : "aucun"}
            </span>
          </div>
          <div className="pills">
            <button type="button" className={"pill" + (prefs.filter ? " on" : "")} aria-pressed={prefs.filter} onClick={() => update({ filter: true })}>
              Adaptatif
            </button>
            <button type="button" className={"pill" + (!prefs.filter ? " on" : "")} aria-pressed={!prefs.filter} onClick={() => update({ filter: false })}>
              Aucun (diagnostic)
            </button>
          </div>
          <p className="set-note">
            Coupe-bas et coupe-haut qui suivent le fût, le type d’accordage et l’harmonique choisie, pour ne garder que la zone cherchée. « Aucun » mesure le signal brut du micro, à utiliser pour
            diagnostiquer.
          </p>
        </div>

        <div className="set-block">
          <div className="set-row">
            <span className="set-label">Frappes cohérentes requises</span>
            <span className="set-value">{prefs.hitsRequired}</span>
          </div>
          <Stepper label="Frappes cohérentes requises" value={prefs.hitsRequired} min={LIMITS.hitsRequired[0]} max={LIMITS.hitsRequired[1]} small={1} onChange={(x) => update({ hitsRequired: x })} />
          <div className="set-row">
            <span className="set-label">Tolérance entre frappes</span>
            <span className="set-value">±{prefs.coherencePct} %</span>
          </div>
          <Stepper label="Tolérance entre frappes" value={prefs.coherencePct} min={LIMITS.coherencePct[0]} max={LIMITS.coherencePct[1]} small={0.5} decimals={1} unit=" %" onChange={(x) => update({ coherencePct: x })} />
          <p className="set-note">
            Une fréquence n’est affichée que si ce nombre de frappes donne la même valeur à cette tolérance près ; les valeurs qui s’écartent sont rejetées, l’affichage est la médiane des
            autres. Elle reste figée 3 secondes, puis tout est effacé et la mesure repart.
          </p>
        </div>

        <div className="set-block">
          <div className="set-row">
            <span className="set-label">Attente après l’attaque</span>
            <span className="set-value">{prefs.skipMs} ms</span>
          </div>
          <Stepper label="Attente après l’attaque" value={prefs.skipMs} min={LIMITS.skipMs[0]} max={LIMITS.skipMs[1]} small={5} big={20} unit=" ms" onChange={(x) => update({ skipMs: x })} />
          <p className="set-note">Temps laissé au claquement de la baguette pour s’éteindre avant d’écouter la note.</p>
        </div>

        <div className="set-block">
          <div className="set-row">
            <span className="set-label">Durée d’analyse</span>
            <span className="set-value">{prefs.windowMs} ms</span>
          </div>
          <Stepper label="Durée d’analyse" value={prefs.windowMs} min={LIMITS.windowMs[0]} max={LIMITS.windowMs[1]} small={10} big={50} unit=" ms" onChange={(x) => update({ windowMs: x })} />
          <p className="set-note">Plus long : plus précis sur les fûts graves qui sonnent longtemps. Plus court : résultat plus rapide.</p>
        </div>

        <div className="set-block">
          <label className="set-check">
            <input type="checkbox" checked={prefs.keepAwake} onChange={(e) => update({ keepAwake: e.target.checked })} />
            <span className="set-label">Garder l’écran allumé</span>
          </label>
          <p className="set-note">
            {wake === "on" ? "Écran maintenu allumé en ce moment." : running ? "Pas maintenu en ce moment." : "Actif seulement quand le micro écoute."} Si vous verrouillez
            vous-même le téléphone, Android coupe la page et le micro : aucune appli web ne peut l’empêcher.
          </p>
        </div>

        <h3 className="settings-sub">Affichage</h3>
        <div className="set-block">
          <label className="set-check">
            <input type="checkbox" checked={prefs.debug} onChange={(e) => update({ debug: e.target.checked })} />
            <span className="set-label">Mode debug</span>
          </label>
          {prefs.debug && (
            <dl className="dbg" data-testid="debug">
              <dt>Plage de recherche</dt>
              <dd>
                {plan.fMin.toFixed(0)} – {plan.fMax.toFixed(0)} Hz (H{drum.harmonic})
              </dd>
              <dt>Filtres</dt>
              <dd>{prefs.filter ? `HPF ${plan.hpf.toFixed(0)} Hz · LPF ${plan.lpf.toFixed(0)} Hz` : "aucun (signal brut)"}</dd>
              <dt>Frappes</dt>
              <dd>
                cohérentes : {view.coherent.map((h) => h.freq.toFixed(1)).join(" · ") || "—"} · écartées : {view.outliers.map((h) => h.freq.toFixed(1)).join(" · ") || "—"}
              </dd>
              <dt>Niveau / bruit de fond</dt>
              <dd>
                {dbfs(level.rms)} / {dbfs(level.floor)} dBFS
              </dd>
              <dt>Dernier coup</dt>
              <dd>
                {lastHit
                  ? `${lastHit.freq ? lastHit.freq.toFixed(2) + " Hz" : "rien"} · confiance ${(lastHit.confidence * 100).toFixed(0)} % · ${lastHit.accepted ? "accepté" : "rejeté"}${lastHit.reason ? " (" + lastHit.reason + ")" : ""}`
                  : "—"}
              </dd>
              <dt>Latence d’affichage</dt>
              <dd data-testid="latency">
                {lastHit ? `${lastHit.wallMs.toFixed(0)} ms (dont calcul ${lastHit.computeMs.toFixed(0)} ms, attente + fenêtre ${prefs.skipMs + prefs.windowMs} ms)` : "—"}
              </dd>
              <dt>Pics</dt>
              <dd>{lastHit ? lastHit.peaks.map((p) => p.freq.toFixed(1)).join(" · ") || "—" : "—"}</dd>
            </dl>
          )}
        </div>
      </section>

      {zoomOpen && (
        <ZoomView
          analyser={analyser}
          sampleRate={engine.current?.sampleRate ?? 48000}
          target={target}
          detected={result}
          band={band}
          refHz={ref}
          harmonic={drum.harmonic}
          onHarmonic={setHarmonic}
          layout={prefs.zoomLayout}
          onLayout={(l) => update({ zoomLayout: l })}
          mode={mode}
          view={view}
          cents={c}
          verdict={v}
          running={running}
          starting={status === "starting"}
          onToggleMic={running ? stop : start}
          onClose={closeZoom}
        />
      )}

      {panelOpen && (
        <DrumPanel
          drum={drum}
          presets={presets}
          onChange={(d) => update({ drum: d })}
          onType={setType}
          onSavePreset={(name) => setPresets((ps) => [...ps, { id: `p${Date.now()}`, name, drum }])}
          onDeletePreset={(id) => setPresets((ps) => ps.filter((p) => p.id !== id))}
          onClose={() => setPanelOpen(false)}
        />
      )}
    </div>
  );
}

const yesNo = (b: boolean | null) => (b === null ? "inconnu" : b ? "OUI" : "non");
const dbfs = (rms: number) => (rms > 0 ? (20 * Math.log10(rms)).toFixed(0) : "−∞");
