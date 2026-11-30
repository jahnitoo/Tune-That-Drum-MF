# Tune That Drum MF — notes pour Claude

Web app perso d'accordage de batterie (type Tune-Bot). Un seul utilisateur, Chrome sur Samsung Galaxy A36 (Android), portrait. 100 % client, pas de backend, UI en français (vouvoiement), pas d'emoji, pas d'i18n, pas d'analytics.

Projet frère et référence de look and feel / code micro / mobile : https://github.com/jahnitoo/octavia (Holy Pitch!). Réutiliser ses solutions plutôt que les réinventer.

## Stack
- Vite + React 18 + TypeScript strict. Canvas 2D pour spectrogramme et cents-mètre (pas de lib de charting).
- Vitest (DSP), Playwright Chrome headless (UI, viewport 412 × 780).
- Dev : `vite --host` + `@vitejs/plugin-basic-ssl` (HTTPS pour tester le micro depuis le téléphone en wifi).
- Prod : GitHub Pages via `.github/workflows/pages.yml`, `base: "./"`. URL : https://jahnitoo.github.io/Tune-That-Drum-MF/
- Pas de `vite-plugin-singlefile` (contrairement à Holy Pitch!) : l'AudioWorklet et le Web Worker doivent être des fichiers séparés.
- Version (`package.json`), date de build en heure de Paris et commit injectés via `define` (`__APP_VERSION__`, `__BUILD_DATE__`, `__COMMIT__`), affichés dans l'en-tête.

## Architecture audio
- `getUserMedia` dans le geste utilisateur, `AudioContext({ latencyHint: "interactive" })` + `resume()`.
- Graphe : source → AnalyserNode (affichage spectrogramme uniquement) et source → AudioWorklet `capture` (échantillons bruts).
- Le worklet ne fait rien de lourd : il pousse des blocs de 128 échantillons, regroupés, vers un Web Worker via un `MessagePort` dédié (transféré au worklet et au worker, le thread de rendu n'est pas sur le chemin).
- Le worker fait tout le pipeline : onset, attente post-attaque, fenêtre de decay, FFT 65536, pics, sélection, confiance. Il renvoie un résultat (ou un rejet) au thread principal.
- `src/dsp/` est pur (aucun DOM, aucune API Web Audio) et testé par Vitest.

## Algorithme (src/dsp)
Peau non harmonique : modes ≈ f, 1,59f, 2,14f, 2,30f, 2,65f. L'attaque est large bande, le fondamental est ce qui tient le plus longtemps.
1. Onset : saut de RMS au-dessus d'un seuil adaptatif (bruit de fond suivi en continu), période réfractaire (cf. `OnsetDetector` de Holy Pitch!).
2. Ignorer 40 ms après l'onset (réglable).
3. Fenêtre de 250 à 400 ms, Hann, zero-padding à 65536.
4. Pics dans une plage dépendant du type de fût et du diamètre.
5. Raffinement sub-bin : interpolation parabolique sur la magnitude en log (objectif ±1 cent).
6. Center pitch : pic le plus bas avec prominence suffisante ET persistant (présent dans la sous-fenêtre tardive) ; bonus de confiance si pic vers 1,59f. Lug pitch : pic dominant de la plage.
7. Confiance faible → pas de mise à jour. Sinon la mesure reste figée jusqu'au coup suivant.
- cents = 1200 · log2(f / cible).
- Latence : on mesure le signal lui-même, aucune compensation de latence entrée/sortie. Seul compte le délai d'affichage (onset → résultat), mesuré et affiché en mode debug, cible < 500 ms.

## Leçons de Holy Pitch! (à appliquer d'office)
### Micro
- `echoCancellation: false, noiseSuppression: false, autoGainControl: false`. Dans le repli `OverconstrainedError`, garder ces trois contraintes (sinon Chrome réactive tout).
- Afficher ce que le navigateur a réellement appliqué (`track.getSettings()`).
- Erreurs traduites en aide pas à pas (`MicError` + `micHelp`) : permission refusée (icône à gauche de l'URL), refus système Android, aucun micro, micro occupé, `file://` ou aperçu hors HTTPS.
- Sélecteur d'entrée si plusieurs micros. Micro Bluetooth détecté par libellé → avertissement (profil téléphone, coupe sous ~300 Hz), recommander le micro du téléphone.
- Jamais de mesure de hauteur sur l'AnalyserNode.
### Écran
- Wake Lock demandé seulement quand le micro écoute, relâché à l'arrêt, re-demandé sur `visibilitychange`. Option "Garder l'écran allumé" cochée par défaut, état affiché en direct. Rappel : verrouiller soi-même le téléphone coupe page et micro.
### Mobile / stabilité
- Écran de référence 412 × 780 px CSS : sélection du fût, mode, fréquence, cents-mètre, schéma des tirants tiennent sans scroller. Vérifié par Playwright à chaque livraison (bas du dernier élément clé ≤ 780).
- Rien ne bouge quand un état change : largeurs fixes pour les boutons à libellé variable, zones réservées à hauteur fixe même vides, griser plutôt que masquer.
- Curseurs : `SafeSlider` (on attrape la pastille, geste horizontal seulement). Valeurs précises : boutons pas à pas (-10 / -1 / valeur / +1 / +10). Cibles tactiles ≥ 44 px.
- Classes CSS préfixées par composant (`.meter-…`, `.lugs-…`, `.spectro-…`).
- Réglages : un bloc par réglage (titre + valeur à droite, contrôle dessous, séparateur), réglages d'affichage en bas.
- Tolérance réglable Souple ±6c / Normal ±3c / Strict ±1,5c, **défaut Souple** (validé). Fenêtre d'analyse 300 ms par défaut, réglable 250–400 ms.
### Données
- Cibles par défaut (MVP, un seul accordage) : batterie rock 22 / 14 / 12 / 16 du guide Tune-Bot (© Overtone Labs 2012, https://tune-bot.com/tunebottuningguide.pdf), détail et références dans `src/lib/presets.ts`. Autres configs et variantes d'accordage seulement une fois le MVP validé sur la vraie batterie. Les anciennes cibles par défaut sont migrées (`defaultsVersion`), jamais celles modifiées par l'utilisateur.
- localStorage, clés versionnées `drumtuner.prefs.v1`, `drumtuner.presets.v1`. Fusion avec les défauts au chargement et bornage de chaque valeur lue.
- Écran principal : sélecteur de type de fût à flèches (comme le sélecteur d'exercice de Holy Pitch!) + bouton « Réglages » qui ouvre la config du fût ; dessous, bascules Lug / Center et Frappe / Réso. Chaque type garde sa dernière config (`prefs.drums`), chaque peau ses cibles (`drum.targets.batter|reso`). Les anciennes prefs v0.2.0 (`targetCenter`/`targetLug`) sont reprises comme cibles de frappe.

## Look and feel (identique à Holy Pitch!)
Tokens : `--bg #131820`, `--surface #19212c`, `--surface-2 #1f2937`, `--well #0b0f15`, `--ink #dfe7f0`, `--muted #8494a8`, `--line #263140`, `--accent #ffb03b`, `--accent-ink #1a1205`, `--accent-soft rgba(255,176,59,.14)`, `--voice #46d2ff`, `--good #3ddc84`, `--warn #ffd166`, `--bad #ff5d5d`. Polices Space Grotesk (400–700) et JetBrains Mono (500, 700).
Puits sombres pour les affichages, chiffres en mono, valeur principale grande en ambre, mesure en cyan, cible en ambre, verdicts vert/jaune/rouge, boutons d'action ronds, options en pills (ambre quand actives).

## Façon de travailler
- Une version semver par livraison, commit en français (ce qui change + comment c'est testé), push sur `main`, vérifier le run GitHub Actions.
- Tester avant de dire fini : `npm test` (Vitest), `npm run e2e` (Playwright, faux `getUserMedia` qui joue un coup de fût synthétique).
- Réglages du repo (Pages, etc.) : pas modifiables par Claude, donner les clics à faire.
- Réponses courtes : ce qui a changé, comment c'est vérifié, quoi tester sur le téléphone.
