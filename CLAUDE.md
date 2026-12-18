# Tune That Drum MF — notes pour Claude

Web app perso d'accordage de batterie (type Tune-Bot). Un seul utilisateur, Chrome sur Samsung Galaxy A36 (Android), portrait. 100 % client, pas de backend, UI en français (vouvoiement), pas d'emoji, pas d'i18n, pas d'analytics.

Projet frère et référence de look and feel / code micro / mobile : https://github.com/jahnitoo/octavia (Holy Pitch!). Réutiliser ses solutions plutôt que les réinventer.

## Expérience partagée
Mes applications partagent un document d'expérience commun : « XP pour création d'application digitale », https://claude.ai/artifact/SDq6oKBZjYrccqHAzviH3i . C'est un document Claude Docs : le lire et le modifier avec les outils Claude Docs (`read` / `update`), jamais par un téléchargement web ni WebFetch.
- **Début de chaque session** : lire ce document EN ENTIER, en particulier son « Mode d'emploi », avant de proposer quoi que ce soit.
- **Fin de chaque livraison, ou quand l'utilisateur dit « capitalise »** : y ajouter ce qui a été appris, en suivant son Mode d'emploi :
  - ajouter sans rien effacer ni réécrire (une information devenue fausse se corrige par une ligne datée qui la remplace) ;
  - dans la bonne section, préfixé par [Tune That Drum] ;
  - seulement ce qui servira à une autre app : une décision, un pattern réutilisable, un piège (problème, cause, solution), un chiffre mesuré. Pas de récit de session ;
  - mettre à jour la fiche de l'app dans « Portefeuille » (statut, version, adresse) et ajouter une ligne en haut du « Journal des contributions ».
- **Relire le document juste avant d'écrire** : une autre session a pu le modifier (lecture `view` avec `sinceRev` = dernière révision connue).
- **Aucun secret dans le document** : ni mot de passe, ni clé d'API, ni jeton.
- Si les outils Claude Docs ne sont pas disponibles dans la session : le dire à l'utilisateur et lui donner le texte à ajouter, section par section, prêt à coller.
- Dernière capitalisation : 18/12/2026, jusqu'à la v0.8.0 incluse (révision 16 du document).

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
- Le worker fait tout le pipeline : filtres HPF/LPF, onset, attente post-attaque, fenêtre de decay, FFT 65536, pics, sélection, confiance. Il renvoie un résultat (ou un rejet) par frappe au thread principal ; la stabilisation sur plusieurs frappes et le cycle autonome vivent côté interface (`MeasureCycle`, pur).
- `src/dsp/` est pur (aucun DOM, aucune API Web Audio) et testé par Vitest.

## Principe produit
Instrument de mesure autonome, pas un assistant qui impose un parcours : aucune supposition sur le tirant frappé, aucun ordre imposé, aucun état « tirant suivant ». Chaque mesure est indépendante.
**L'EQ est l'instrument** (retour du test en conditions réelles) : l'utilisateur accorde surtout à l'œil (environ 6/10 visuel, 4/10 auditif), l'oreille a le dernier mot. La mesure automatique est donc OPTIONNELLE, éteinte par défaut ; l'appli ne dit jamais « accordé » tant qu'elle est éteinte.

## Accordage visuel (v0.8.0)
- Couches sur les graphiques : spectre vivant, RTA à **maximum figé** (jaune, ne décroît jamais, RAZ manuelle ou à chaque frappe), références **laboratoire** (ambre, repères étiquetés H1/H2/H3, calculées du tableau Tune-Bot, **jamais modifiées ni écrasées**), référence **perso** (violet, `--ref`), mesure automatique (cyan) si active.
- Référence perso (`dsp/reference.ts`) : bouton « Mémoriser ce son » sur l'écran zoom, à partir du max figé. On garde le centre de la BOSSE H1 (sommet du spectre lissé, 0,65 à 1,5 × la cible), le PIC H2 (net, cherché de 1,7 à 2,8 × f1 : le mode 1,59 est exclu, H2 n'est jamais forcé à 2 × H1) et la FORME du spectre autour de H1 (128 points en log, de 0,6 à 2,6 × f1, normalisée à 0 dB sur la bosse H1). Affichée en repères violets pointillés + fantôme de forme calé sur le sommet H1 du moment. Une seule référence par fût, diamètre, peau et mode (`refs["type|diamètre|peau|mode"]`), dernière frappe uniquement. « Effacer réf. » n'efface que le violet.
- Zoom en fréquence (`dsp/viewband.ts`) sur l'écran zoom : « Bande H1–H2 » (0,75 à 2,5 × la référence H1, jusqu'à 3,75 × si H3 est choisie) ou « Complet » (30 Hz – 2 kHz). Graduations rondes adaptées à la plage. L'AnalyserNode (affichage seulement) est à fftSize 16384 : cases de 2,9 Hz.
- Pistes NON décidées, à ne pas coder sans accord : suivi du pic en direct (porte, persistance, bande étroite), score de forme, paires « ça sonne / ça sonne pas », journal copiable, plusieurs sons nommés par fût, référence moyennée sur plusieurs frappes, remplacement du mode combiné par des repères libres + double lecture H1 large / H2 serré.
- Point de retour avant la v0.8.0 : commit `8201bf4` (v0.7.0). Le dépôt refuse les tags (403).

## Algorithme (src/dsp)
Peau non harmonique : modes ≈ f, 1,59f, 2,14f, 2,30f, 2,65f. L'attaque est large bande, le fondamental est ce qui tient le plus longtemps. Les harmoniques H2 / H3 (cible ×2, ×3) sont des RÉFÉRENCES THÉORIQUES : les modes d'une peau ne sont pas des multiples exacts, on affiche toujours la fréquence réellement mesurée et l'écart à la référence.
0. Harmoniques : H1 | H2 | H3, ou combinées H1 & H2, H2 & H3, H1 & H2 & H3 (`drum.harmonics`, mémorisées avec le fût). Une harmonique : plage centrée sur cible × H (±1 oct. en center, ±0,7 en lug pour H1 ; ±0,6 oct. pour H2/H3), pour monter quand le micro n'entend pas les graves (grosse caisse, tom basse).
   Combinaison (`dsp/combine.ts`) : une plage par harmonique (±0,5 oct., coupées au milieu géométrique √(h·h')·réf. pour qu'un pic ne soit jamais compté deux fois), UNE seule FFT par frappe (`analyzeBands`). Chaque harmonique donne son écart en cents à SA référence cible × h ; l'écart de la frappe est la MÉDIANE des écarts, valeur affichée à l'échelle de H1 (« éq. H1 »). Au moins 2 harmoniques détectées par frappe (le grave manquant d'une grosse caisse ne bloque pas, une seule harmonique sur trois ne suffit pas). Jamais de division de fréquence par h : un décalage systématique d'une harmonique (modes non harmoniques) reste visible dans l'écart par harmonique affiché et pèse sur la médiane.
0 bis. Filtrage : HPF + LPF Butterworth ordre 4 (`dsp/filter.ts`), appliqués au flux AVANT onset et analyse. Coupures = plage × 0,8 et × 1,25, calculées par `analysisPlan` (fût, mode, cible, harmonique). Mode « Aucun » = signal brut, pour diagnostiquer. Le spectrogramme affiche toujours le signal brut, les zones coupées sont assombries.
1. Onset : saut de RMS au-dessus d'un seuil adaptatif (bruit de fond suivi en continu), période réfractaire (cf. `OnsetDetector` de Holy Pitch!).
2. Ignorer 40 ms après l'onset (réglable).
3. Fenêtre de 250 à 400 ms, Hann, zero-padding à 65536.
4. Pics dans une plage dépendant du type de fût et du diamètre.
5. Raffinement sub-bin : interpolation parabolique sur la magnitude en log (objectif ±1 cent).
6. Center pitch : pic le plus bas avec prominence suffisante ET persistant (présent dans la sous-fenêtre tardive) ; bonus de confiance si pic vers 1,59f. Lug pitch : pic dominant de la plage.
   La période réfractaire couvre toute la capture (attente + fenêtre + marge) : chaque frappe est identifiée une seule fois.
7. Confiance faible → la frappe est rejetée (elle ne compte pas).
8. Stabilisation (`dsp/stabilizer.ts`) : on n'affiche jamais une frappe isolée. Plus grand groupe de frappes à ±tol de leur médiane (défaut : 3 frappes, ±2 %, réglables), les autres sont des valeurs aberrantes ; la valeur affichée est la médiane du groupe. Fenêtre GLISSANTE : seules les `required + 2` dernières frappes comptent (3 cohérentes parmi les 5 dernières), une frappe ratée ne force pas à recommencer.
9. Cycle autonome (`dsp/cycle.ts`) : acquisition → valeur figée 3 s (les frappes pendant ces 3 s sont ignorées, y compris celles dont le résultat arrive après : on compare l'instant du coup) → valeur effacée, acquisition purgée, retour en attente. Les préférences sont conservées. Frappes de plus de 20 s oubliées. Tout changement de fût / peau / mode / harmonique / cible / filtre / seuil purge l'acquisition.
10. Rythme de frappe (`dsp/tempo.ts`) : une diode façon métronome flashe au rythme conseillé, 1100 ms × (100 Hz / plus basse fréquence mesurée)^0,35, borné 700–2000 ms (grosse caisse ≈ 1,5 s, caisse claire ≈ 0,9 s), + décalage réglable. Visuel seulement (un clic sonore serait capté par le micro). Éteinte pendant la période figée, elle repart au premier flash quand la valeur s'efface. Valeurs de départ, pas des constantes physiques.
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
- Écran de référence 412 × 780 px CSS : sélection du fût, mode, peau, harmonique, fréquence, cents-mètre, indicateur d'acquisition et bouton micro tiennent sans scroller. Les graphiques (EQ 192 px + spectrogramme 300 px, triple de la v0.5.0) démarrent dans ce premier écran et le prolongent en défilant. Vérifié par Playwright à chaque livraison (bas du bouton micro ≤ 780).
- Rien ne bouge quand un état change : largeurs fixes pour les boutons à libellé variable, zones réservées à hauteur fixe même vides, griser plutôt que masquer.
- Curseurs : `SafeSlider` (on attrape la pastille, geste horizontal seulement). Valeurs précises : boutons pas à pas (-10 / -1 / valeur / +1 / +10). Cibles tactiles ≥ 44 px.
- Classes CSS préfixées par composant (`.meter-…`, `.lugs-…`, `.spectro-…`).
- Réglages : un bloc par réglage (titre + valeur à droite, contrôle dessous, séparateur), réglages d'affichage en bas.
- Stabilisation réglable : frappes cohérentes requises (2 à 8, défaut 3, fenêtre glissante), tolérance entre frappes (±1 à ±5 %, défaut ±2 %). Rythme de la diode : décalage de −300 à +700 ms.
- Tolérance réglable Souple ±6c / Normal ±3c / Strict ±1,5c, **défaut Souple** (validé). Fenêtre d'analyse 300 ms par défaut, réglable 250–400 ms.
### Données
- Cibles par défaut (MVP, un seul accordage) : batterie rock 22 / 14 / 12 / 16 du guide Tune-Bot (© Overtone Labs 2012, https://tune-bot.com/tunebottuningguide.pdf), détail et références dans `src/lib/presets.ts`. Autres configs et variantes d'accordage seulement une fois le MVP validé sur la vraie batterie. Les anciennes valeurs par défaut sont migrées (`defaultsVersion` : 2 = cibles Tune-Bot, 3 = 3 frappes au lieu de 5), jamais celles modifiées par l'utilisateur.
- localStorage, clés versionnées `drumtuner.prefs.v1`, `drumtuner.presets.v1`. Fusion avec les défauts au chargement et bornage de chaque valeur lue.
- Écran principal : sélecteur de type de fût à flèches (comme le sélecteur d'exercice de Holy Pitch!) + bouton « Réglages » qui ouvre la config du fût ; dessous, bascules Lug / Center et Frappe / Réso, puis H1 | H2 | H3 avec les fréquences et, dessous, les trois combinaisons H1 & H2, H2 & H3, H1 & H2 & H3. Chaque type garde sa dernière config, harmonique comprise (`prefs.drums`), chaque peau ses cibles (`drum.targets.batter|reso`). Les anciennes prefs v0.2.0 (`targetCenter`/`targetLug`) sont reprises comme cibles de frappe.
- Table des fréquences (`frequencyTable` dans `presets.ts`) : center frappe, center réso, lug frappe, lug réso, chacune en H1 / H2 / H3, affichée dans le panneau du fût.
- Écran zoom (v0.6.0) : bouton « Zoom » à côté du micro, ouvre un écran fixe sans défilement (Retour, micro, harmoniques et combinaisons, mesure du moment, disposition, graphiques). Dispositions : « 50 / 50 » ou « Combiné » (spectre superposé au waterfall). Barres : Bande H1–H2 / Complet, Max figé, RAZ, Mémoriser ce son, Effacer réf. La mesure du moment et la diode n'apparaissent que si la mesure automatique est activée. L'harmonique est le MÊME réglage que sur l'accordeur. L'ouverture ajoute une entrée d'historique (`#spectre`) : le retour système d'Android ferme le zoom. Un seul `Spectrogram` dessine à la fois (celui de l'accordeur est retiré pendant le zoom).
- Plus de schéma des tirants (v0.5.0) : le mode lug est une mesure libre, sans tirant sélectionné ni mémorisé.

## Look and feel (identique à Holy Pitch!)
Tokens : `--bg #131820`, `--surface #19212c`, `--surface-2 #1f2937`, `--well #0b0f15`, `--ink #dfe7f0`, `--muted #8494a8`, `--line #263140`, `--accent #ffb03b`, `--accent-ink #1a1205`, `--accent-soft rgba(255,176,59,.14)`, `--voice #46d2ff`, `--good #3ddc84`, `--warn #ffd166`, `--bad #ff5d5d`. Polices Space Grotesk (400–700) et JetBrains Mono (500, 700).
Puits sombres pour les affichages, chiffres en mono, valeur principale grande en ambre, mesure en cyan, cible en ambre, verdicts vert/jaune/rouge, boutons d'action ronds, options en pills (ambre quand actives).

## Façon de travailler
- Une version semver par livraison, commit en français (ce qui change + comment c'est testé), push sur `main`, vérifier le run GitHub Actions.
- Tester avant de dire fini : `npm test` (Vitest), `npm run e2e` (Playwright, faux `getUserMedia` qui joue un coup de fût synthétique).
- Réglages du repo (Pages, etc.) : pas modifiables par Claude, donner les clics à faire.
- Réponses courtes : ce qui a changé, comment c'est vérifié, quoi tester sur le téléphone.
