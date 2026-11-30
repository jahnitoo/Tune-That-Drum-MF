// Étape 1 : seul le module DSP existe. L'écran d'accordage arrive à l'étape 2.
export function App() {
  return (
    <div className="app">
      <header className="hdr">
        <span className="hdr-name">Tune That Drum MF</span>
        <span className="hdr-version" title={`Commit ${__COMMIT__}`}>
          v{__APP_VERSION__} · {__BUILD_DATE__}
        </span>
      </header>
      <main className="wip">
        <p className="wip-title">En construction</p>
        <p className="wip-text">
          Le moteur de mesure (détection du coup, FFT, center pitch et lug pitch) est prêt et testé. L’écran d’accordage
          arrive à la prochaine version.
        </p>
      </main>
    </div>
  );
}
