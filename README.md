# Tune That Drum MF

Accordeur de batterie perso, façon Tune-Bot, dans le navigateur (Chrome Android, portrait).
Deux modes : **center pitch** (fondamental de la peau) et **lug pitch** (tap devant chaque tirant).

En ligne : https://jahnitoo.github.io/Tune-That-Drum-MF/

## Lancer

```bash
npm install
npm run dev      # https://<ip-du-pc>:5173 depuis le téléphone (certificat auto-signé à accepter)
npm test         # tests Vitest de la DSP
npm run build    # dist/
npm run e2e      # Playwright sur dist/ : faux micro qui joue des coups de fût, écran 412 × 780
```

Le micro exige HTTPS (ou `localhost`). En prod, GitHub Pages (workflow `.github/workflows/pages.yml`) déploie à chaque push sur `main`.

## Structure

```
src/dsp/          module pur, sans DOM, testé
  fft.ts          FFT radix-2 (65536 points)
  spectrum.ts     Hann + zero-padding → spectre en dB
  peaks.ts        pics, prominence, interpolation parabolique en log
  detect.ts       choix center / lug, confiance
  onset.ts        détection de coup (seuil adaptatif, période réfractaire)
  pipeline.ts     flux d'échantillons → coups analysés
  ranges.ts       plages de recherche par fût (valeurs à ajuster)
  cents.ts        cents, noms de notes
  synthDrum.ts    coup de fût synthétique (tests)
src/audio/
  mic.ts          accès micro (contraintes, repli, erreurs), Bluetooth
  capture.worklet.ts  AudioWorklet : transmet les échantillons bruts au worker
  dsp.worker.ts   Web Worker : tout le pipeline de mesure
  engine.ts       micro → AnalyserNode (affichage) + worklet → worker (mesure)
src/components/   cents-mètre LED, schéma des tirants, spectrogramme, panneau du fût, pas à pas
src/lib/          préférences et presets (localStorage), aide micro, Wake Lock
tests/            Vitest (dsp.test.ts), Playwright (e2e/)
```

Choix techniques et leçons reprises de Holy Pitch! : voir `CLAUDE.md`.
