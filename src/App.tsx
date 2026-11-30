import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Engine } from "./audio/engine";
import { isBluetooth, listInputs, MicError, type MicErrorCode } from "./audio/mic";
import type { HitMessage, WorkerConfig } from "./audio/protocol";
import { CentsMeter, verdictOf } from "./components/CentsMeter";
import { DrumPanel } from "./components/DrumPanel";
import { LugDiagram } from "./components/LugDiagram";
import { Spectrogram } from "./components/Spectrogram";
import { Stepper } from "./components/Stepper";
import { cents, formatCents, formatNote } from "./dsp/cents";
import type { Mode } from "./dsp/detect";
import { searchRange } from "./dsp/ranges";
import { MIC_HELP } from "./lib/micHelp";
import { LIMITS, loadPrefs, loadPresets, savePrefs, savePresets, TOLERANCE_CENTS, TOLERANCE_LABEL, type Prefs, type Tolerance } from "./lib/prefs";
import { defaultDrum, drumSummary, fmtHz, type Drum, type Head, type UserPreset, TYPES } from "./lib/presets";
import type { DrumType } from "./dsp/ranges";
import { useWakeLock } from "./lib/wakeLock";

type Status = "off" | "starting" | "listening" | "analysing";

interface Measure {
  freq: number;
  confidence: number;
  mode: Mode;
  at: number;
}

/** Le spectrogramme occupe le reste du premier écran, entre ces bornes (px CSS). */
const SPECTRO_MIN = 140;
const SPECTRO_MAX = 360;
const HISTORY = 5;

export function App() {
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
  const [presets, setPresets] = useState<UserPreset[]>(loadPresets);
  const [status, setStatus] = useState<Status>("off");
  const [micError, setMicError] = useState<{ code: MicErrorCode; detail: string } | null>(null);
  const [last, setLast] = useState<Measure | null>(null);
  const [history, setHistory] = useState<Measure[]>([]);
  const [rejected, setRejected] = useState<string | null>(null);
  const [lastHit, setLastHit] = useState<HitMessage | null>(null);
  const [level, setLevel] = useState({ rms: 0, floor: 0 });
  const [selectedLug, setSelectedLug] = useState(0);
  const [panelOpen, setPanelOpen] = useState(false);
  const [inputs, setInputs] = useState<MediaDeviceInfo[]>([]);
  const engine = useRef<Engine | null>(null);
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);
  const spectroRef = useRef<HTMLElement>(null);
  const [spectroH, setSpectroH] = useState(200);

  // Hauteur du spectrogramme : jusqu'au bas de l'écran (calculée une fois la page posée, et à chaque redimensionnement).
  useLayoutEffect(() => {
    const fit = () => {
      const el = spectroRef.current;
      if (!el) return;
      const top = el.getBoundingClientRect().top + window.scrollY;
      setSpectroH(Math.round(Math.max(SPECTRO_MIN, Math.min(SPECTRO_MAX, window.innerHeight - top - 8))));
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  const running = status === "listening" || status === "analysing";
  const wake = useWakeLock(running && prefs.keepAwake);
  const { drum, mode } = prefs;
  const target = mode === "center" ? drum.targets[drum.head].center : drum.targets[drum.head].lug;
  const tol = TOLERANCE_CENTS[prefs.tolerance];

  useEffect(() => savePrefs(prefs), [prefs]);
  useEffect(() => savePresets(presets), [presets]);
  const update = useCallback((patch: Partial<Prefs>) => setPrefs((p) => ({ ...p, ...patch })), []);

  // Le nombre de tirants change : on ajuste le tableau des mesures et la sélection.
  useEffect(() => {
    if (prefs.lugFreqs.length !== drum.lugs) {
      update({ lugFreqs: Array.from({ length: drum.lugs }, (_, i) => prefs.lugFreqs[i] ?? null) });
    }
    setSelectedLug((s) => Math.min(s, drum.lugs - 1));
  }, [drum.lugs, prefs.lugFreqs, update]);

  // Configuration envoyée au worker : plage de recherche selon le fût, le mode et la cible.
  const workerConfig = useMemo<WorkerConfig>(() => {
    const r = searchRange(drum.type, drum.diameter, mode, target);
    return { mode, fMin: r.fMin, fMax: r.fMax, skipMs: prefs.skipMs, windowMs: prefs.windowMs };
  }, [drum.type, drum.diameter, mode, target, prefs.skipMs, prefs.windowMs]);
  useEffect(() => engine.current?.configure(workerConfig), [workerConfig]);

  // Valeurs lues par le gestionnaire de coups (créé une seule fois au démarrage du micro).
  const live = useRef({ mode, selectedLug, autoAdvance: prefs.autoAdvance, lugs: drum.lugs });
  live.current = { mode, selectedLug, autoAdvance: prefs.autoAdvance, lugs: drum.lugs };

  const onHit = useCallback(
    (h: HitMessage) => {
      setLastHit(h);
      setStatus((s) => (s === "analysing" ? "listening" : s));
      if (!h.accepted || h.freq === null) {
        // Confiance trop faible : on garde la dernière mesure affichée (comme un Tune-Bot).
        setRejected(h.reason ?? "mesure peu fiable");
        return;
      }
      const freq = h.freq;
      const { mode: m, selectedLug: sel, autoAdvance, lugs } = live.current;
      const meas: Measure = { freq, confidence: h.confidence, mode: m, at: Date.now() };
      setRejected(null);
      setLast(meas);
      setHistory((hs) => [meas, ...hs].slice(0, HISTORY));
      if (m === "lug") {
        setPrefs((p) => {
          const lugFreqs = Array.from({ length: p.drum.lugs }, (_, i) => p.lugFreqs[i] ?? null);
          lugFreqs[sel] = freq;
          return { ...p, lugFreqs };
        });
        if (autoAdvance) setSelectedLug((sel + 1) % lugs);
      }
    },
    [],
  );

  const start = async () => {
    setMicError(null);
    setStatus("starting");
    const e = new Engine();
    try {
      await e.start(prefs.deviceId || undefined, workerConfig, {
        onHit,
        onOnset: () => setStatus((s) => (s === "listening" ? "analysing" : s)),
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
  };

  useEffect(() => () => engine.current?.stop(), []);
  // Retour sur l'onglet : Chrome a pu suspendre le contexte audio.
  useEffect(() => {
    const onVis = () => document.visibilityState === "visible" && engine.current?.resume();
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  const clearMeasure = () => {
    setLast(null);
    setRejected(null);
    setHistory([]);
  };

  const setMode = (m: Mode) => {
    if (m === mode) return;
    update({ mode: m });
    clearMeasure();
  };

  /** Autre type de fût : on range la config du fût courant et on reprend celle du type choisi. */
  const setType = (t: DrumType) => {
    if (t === drum.type) return;
    setPrefs((p) => {
      const next: Drum = p.drums[t] ?? defaultDrum(t);
      return { ...p, drums: { ...p.drums, [p.drum.type]: p.drum }, drum: next, lugFreqs: Array.from({ length: next.lugs }, () => null) };
    });
    setSelectedLug(0);
    clearMeasure();
  };
  const cycleType = (dir: 1 | -1) => setType(TYPES[(TYPES.indexOf(drum.type) + dir + TYPES.length) % TYPES.length]);

  /** Frappe / résonance : chaque peau a ses cibles ; les mesures des tirants repartent de zéro. */
  const setHead = (h: Head) => {
    if (h === drum.head) return;
    update({ drum: { ...drum, head: h }, lugFreqs: prefs.lugFreqs.map(() => null) });
    setSelectedLug(0);
    clearMeasure();
  };

  const shown = last && last.mode === mode ? last : null;
  const c = shown ? cents(shown.freq, target) : null;
  const v = verdictOf(c, tol);
  const settings = engine.current?.settings ?? null;
  const btWarning = settings ? isBluetooth(settings.label) : inputs.some((i) => i.deviceId === prefs.deviceId && isBluetooth(i.label));

  const statusText =
    status === "off"
      ? "Micro coupé"
      : status === "starting"
        ? "Démarrage du micro…"
        : status === "analysing"
          ? "Analyse du coup…"
          : rejected
            ? `Coup ignoré : ${rejected}`
            : mode === "center"
              ? "Tapez au centre de la peau"
              : `Tapez devant le tirant ${selectedLug + 1}`;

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
            {drum.lugs} tirants · cible {fmtHz(target)} Hz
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

      <section className="ro well" aria-label="Mesure">
        <div className="ro-line">
          <span className={"ro-freq" + (shown ? "" : " empty")} data-testid="freq">
            {shown ? shown.freq.toFixed(1) : "---.-"}
          </span>
          <span className="ro-unit">Hz</span>
          <span className="ro-side">
            <span className="ro-note">{shown ? formatNote(shown.freq) : "—"}</span>
            <span className="ro-target">cible {target.toFixed(1)} Hz</span>
          </span>
        </div>
        <div className="ro-status">
          <span className={"ro-dot " + status} aria-hidden="true" />
          <span className="ro-status-txt" data-testid="status">
            {statusText}
          </span>
          <span className="ro-conf" title="Confiance de la dernière mesure">
            <span className="ro-conf-bar" style={{ width: `${Math.round((shown?.confidence ?? 0) * 100)}%` }} />
          </span>
        </div>
      </section>

      <section className="well meter-well" aria-label="Écart à la cible" data-testid="verdict" data-verdict={v ?? ""}>
        <CentsMeter cents={c} tol={tol} pending={status === "analysing"} />
      </section>

      <section className="well zone" aria-label={mode === "lug" ? "Tirants" : "Historique"}>
        {mode === "lug" ? (
          <div className="lugs">
            <LugDiagram freqs={prefs.lugFreqs} target={target} tol={tol} selected={selectedLug} onSelect={setSelectedLug} />
            <div className="lugs-side">
              <p className="zone-hint">Touchez un tirant, puis tapez à 2–3 cm du bord, devant lui.</p>
              <button type="button" className={"pill" + (prefs.autoAdvance ? " on" : "")} aria-pressed={prefs.autoAdvance} onClick={() => update({ autoAdvance: !prefs.autoAdvance })}>
                Passage auto
              </button>
              <button type="button" className="pill" onClick={() => update({ lugFreqs: prefs.lugFreqs.map(() => null) })}>
                Reset tirants
              </button>
            </div>
          </div>
        ) : (
          <div className="hist">
            <p className="zone-hint">Tapez au centre de la peau et laissez sonner. Dernières mesures :</p>
            <ol className="hist-list">
              {Array.from({ length: HISTORY }, (_, i) => {
                const h = history.filter((x) => x.mode === "center")[i];
                const hc = h ? cents(h.freq, target) : null;
                return (
                  <li key={i} className="hist-row">
                    <span className="hist-f">{h ? `${h.freq.toFixed(1)} Hz` : "—"}</span>
                    <span className={"hist-c " + (verdictOf(hc, tol) ?? "")}>{hc === null ? "" : formatCents(hc)}</span>
                  </li>
                );
              })}
            </ol>
          </div>
        )}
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
        <span className="mic-level" aria-hidden="true">
          <span style={{ height: `${Math.min(100, Math.sqrt(level.rms) * 300)}%` }} />
        </span>
      </div>

      <section ref={spectroRef} className="well spectro" style={{ height: spectroH }} aria-label="Spectrogramme">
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
        ) : (
          <Spectrogram analyser={analyser} sampleRate={engine.current?.sampleRate ?? 48000} target={target} detected={shown?.freq ?? null} height={spectroH - 2} />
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
                {workerConfig.fMin?.toFixed(0)} – {workerConfig.fMax?.toFixed(0)} Hz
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
