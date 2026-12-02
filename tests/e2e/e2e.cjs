// Test de bout en bout (Playwright, Chrome headless, écran 412 × 780 du Galaxy A36).
// Lancer : npm run build && npm run e2e   (sert dist/ en local sur le port 4173).
// Un faux micro joue un coup de fût synthétique toutes les 1,5 s (voir fakeMic.js).
const { chromium } = require("playwright");
const { spawn } = require("node:child_process");
const path = require("node:path");
const fs = require("node:fs");

const ROOT = path.resolve(__dirname, "../..");
const OUT = process.env.E2E_OUT || path.join(ROOT, "tests/e2e/out");
const URL = "https://localhost:4173/";
let failures = 0;
const check = (ok, msg) => {
  console.log(`${ok ? "OK  " : "FAIL"} ${msg}`);
  if (!ok) failures++;
};
const centsOf = (f, t) => 1200 * Math.log2(f / t);

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const server = spawn("npx", ["vite", "preview", "--port", "4173", "--strictPort"], { cwd: ROOT, stdio: "ignore" });
  await new Promise((r) => setTimeout(r, 2500));
  const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required", "--ignore-certificate-errors"] });
  try {
    const ctx = await browser.newContext({ viewport: { width: 412, height: 780 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, ignoreHTTPSErrors: true });
    await ctx.addInitScript({ path: path.join(__dirname, "fakeMic.js") });
    // Préférences de départ au format v0.2.0 (une seule paire de cibles) : vérifie aussi la reprise des anciennes
    // données. Caisse claire 14", cible center 200 Hz, cible lug 300 Hz, 3 frappes cohérentes pour aller vite.
    await ctx.addInitScript(() => {
      if (!localStorage.getItem("drumtuner.prefs.v1"))
        localStorage.setItem(
          "drumtuner.prefs.v1",
          JSON.stringify({ drum: { type: "snare", diameter: 14, lugs: 8, head: "batter", targetCenter: 200, targetLug: 300 }, mode: "center", debug: true, autoMeasure: true }),
        );
    });
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(URL);
    await page.waitForSelector(".mic-btn");

    const txt = (sel) => page.textContent(sel);
    const freq = async () => (await txt("[data-testid=freq]")).trim();
    // Sélection d'harmoniques active ("1", "2", "3", "12", "23" ou "123"), sur l'accordeur ou dans un conteneur donné.
    const onH = (scope = "") => page.getAttribute(`${scope} .harm .on`.trim(), "data-h");
    const selectH = async (code) => {
      await page.tap(`.harm [data-h='${code}']`);
      return page
        .waitForFunction(() => document.querySelector("[data-testid=freq]").textContent.trim() === "---.-", null, { timeout: 3000 })
        .then(() => true, () => false);
    };
    const beatActive = () => page.getAttribute("[data-testid=beat]", "data-active");
    // Mesures de la dernière valeur figée : "H1 200.1 H2 400.2 ..." -> [[1, 200.1], [2, 400.2]]
    const partsOf = async () => [...(await txt("[data-testid=acq]")).matchAll(/H(\d) (\d+\.\d)/g)].map((m) => [+m[1], +m[2]]);
    const waitShown = (ms = 20000) => page.waitForFunction(() => document.querySelector("[data-testid=freq]").textContent.trim() !== "---.-", null, { timeout: ms });
    const waitCleared = (ms = 8000) => page.waitForFunction(() => document.querySelector("[data-testid=freq]").textContent.trim() === "---.-", null, { timeout: ms });
    const bottomOf = (sel) => page.evaluate((s) => document.querySelector(s).getBoundingClientRect().bottom, sel);

    // --- Mise en page : les contrôles d'accordage tiennent dans le premier écran ; les graphiques, triplés en hauteur, le prolongent. ---
    const layout = async (label) => {
      const [zone, mic] = [await bottomOf(".zone"), await bottomOf(".mic")];
      const sp = await page.evaluate(() => {
        const r = document.querySelector(".spectro").getBoundingClientRect();
        const c = document.querySelector(".spectro canvas").dataset;
        return { top: r.top + scrollY, h: r.height, eq: +c.eqH, wf: +c.wfH };
      });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
      check(zone <= 780 && mic <= 780, `${label} : bas de l'acquisition ${Math.round(zone)} px, bas du bouton micro ${Math.round(mic)} px (≤ 780)`);
      check(sp.top < 700, `${label} : les graphiques démarrent dans le premier écran (y = ${Math.round(sp.top)} px)`);
      check(sp.eq === 192 && sp.wf === 300 && Math.abs(sp.h - 510) <= 2, `${label} : EQ ${sp.eq} px + spectrogramme ${sp.wf} px (triple de 64 et ~100), bloc de ${Math.round(sp.h)} px`);
      check(!overflow, `${label} : pas de débordement horizontal`);
    };
    await layout("accueil");
    await page.screenshot({ path: path.join(OUT, "1-accueil.png") });

    const blocks = [".drumsel", ".toggles", ".harm-wrap", ".ro", ".meter-well", ".zone", ".mic"]; // le bloc des graphiques est vérifié à part
    const rects = () => page.evaluate((b) => b.map((s) => JSON.stringify(document.querySelector(s).getBoundingClientRect())), blocks);
    const before = await rects();
    await page.tap(".mic-btn");
    await page.waitForFunction(() => document.querySelector(".mic-label").textContent.includes("Arrêter"));

    // --- Sélecteur H1 | H2 | H3 : trois références calculées à partir de la cible ---
    const harmTxt = await txt(".harm");
    check(harmTxt.includes("H1") && harmTxt.includes("200 Hz") && harmTxt.includes("H2") && harmTxt.includes("400 Hz") && harmTxt.includes("H3") && harmTxt.includes("600 Hz"), `H1 / H2 / H3 = 200 / 400 / 600 Hz (${harmTxt})`);

    // --- Acquisition : rien d'affiché à la volée. ---
    await page.waitForFunction(() => /^[1-9] \/ 3$/.test(document.querySelector("[data-testid=acq-count]").textContent.trim()), null, { timeout: 8000 });
    check((await freq()) === "---.-", "après la 1re frappe : aucune fréquence affichée (acquisition en cours)");
    check((await page.getAttribute("[data-testid=verdict]", "data-verdict")) === "", "cents-mètre neutre pendant l'acquisition");
    const during = await rects();
    check(JSON.stringify(before) === JSON.stringify(during), "aucun bloc ne bouge pendant l'acquisition");
    await page.screenshot({ path: path.join(OUT, "2-acquisition.png") });

    // --- Stabilisation : valeur réelle, ACCORDÉ, figée 3 s, effacée, retour en attente. ---
    await waitShown();
    const tShown = Date.now();
    let f = parseFloat(await freq());
    check(Math.abs(centsOf(f, 200)) < 1, `center H1 : ${f} Hz affiché pour 200 Hz joué (écart ${centsOf(f, 200).toFixed(2)} c)`);
    check((await page.getAttribute("[data-testid=verdict]", "data-verdict")) === "good", "verdict ACCORDÉ");
    check((await txt(".meter-verdict")).includes("ACCORDÉ"), "texte ACCORDÉ affiché");
    check((await txt(".ro-status-txt")).includes("figée"), "statut : valeur figée");
    check((await txt("[data-testid=acq]")).includes("Valeur figée"), "indicateur : valeur figée avec décompte");
    const latMs = parseInt(await txt("[data-testid=latency]"), 10);
    check(latMs > 0 && latMs < 500, `latence d'affichage ${latMs} ms (< 500)`);
    await page.screenshot({ path: path.join(OUT, "3-figee.png") });

    // Pendant la période figée, des coups différents sont ignorés : la valeur ne bouge pas.
    const hits0 = await page.evaluate(() => (window.__fakeF0 = 300, window.__fakeHits));
    await page.waitForTimeout(1700);
    const hits1 = await page.evaluate(() => window.__fakeHits);
    check(hits1 > hits0, "des coups ont bien été joués pendant la période figée");
    check((await freq()) === String(f.toFixed(1)), `valeur toujours figée à ${f.toFixed(1)} Hz malgré de nouveaux coups à 300 Hz`);
    await waitCleared();
    const frozenMs = Date.now() - tShown;
    check(frozenMs >= 2500 && frozenMs <= 4200, `valeur effacée après ${frozenMs} ms (≈ 3 s)`);
    check((await txt(".ro-note")).trim() === "—", "note effacée aussi");
    check((await page.getAttribute("[data-testid=verdict]", "data-verdict")) === "", "cents-mètre remis à zéro");
    const fixed = await rects();
    check(JSON.stringify(before) === JSON.stringify(fixed), "aucun bloc ne bouge après le cycle complet");

    // Retour automatique : une nouvelle mesure repart, avec les mêmes paramètres.
    await page.evaluate(() => (window.__fakeF0 = 212));
    await waitShown(25000);
    f = parseFloat(await freq());
    check(Math.abs(centsOf(f, 212)) < 1, `2e cycle : ${f} Hz affiché pour 212 Hz joué`);
    check((await txt(".meter-verdict")).includes("DESCENDRE"), "verdict DESCENDRE la tension (+101 c)");
    check((await onH()) === "1" && (await txt(".seg-btn.on")).includes("Lug") === false, "paramètres conservés après le cycle (H1, center)");

    // --- Valeur aberrante rejetée : 200, 200, 262 (aberrante), 200 ---
    await waitCleared();
    await page.evaluate(() => {
      window.__fakeF0 = 200;
      window.__fakeSeq = [200, 200, 262, 200];
    });

    // --- Diode de rythme : un flash à chaque temps, au tempo conseillé pour ce fût ---
    check((await page.getAttribute("[data-testid=beat]", "data-interval")) === "850" && (await txt("[data-testid=acq-rhythm]")).trim() === "0,85 s", `rythme conseillé pour la caisse claire (cible 200 Hz) : ${(await txt("[data-testid=acq-rhythm]")).trim()}`);
    check((await beatActive()) === "1", "la diode clignote pendant l'attente de frappes");
    const flashes = await page.evaluate(
      () =>
        new Promise((resolve) => {
          const el = document.querySelector("[data-testid=beat]");
          const lit = (c) => /^rgb\(255, 1[67]\d, /.test(c); // ambre
          const t0 = performance.now();
          let prev = false;
          let rises = 0;
          const times = [];
          const tick = () => {
            const on = lit(getComputedStyle(el).backgroundColor);
            if (on && !prev) {
              rises++;
              times.push(Math.round(performance.now() - t0));
            }
            prev = on;
            if (performance.now() - t0 < 3000) requestAnimationFrame(tick);
            else resolve({ rises, times });
          };
          tick();
        }),
    );
    check(flashes.rises >= 3 && flashes.rises <= 4, `la diode flashe ${flashes.rises} fois en 3 s (rythme 0,85 s)`);
    const gaps = flashes.times.slice(1).map((t, i) => t - flashes.times[i]);
    check(gaps.length > 0 && gaps.every((g) => Math.abs(g - 850) < 120), `intervalle entre flashs ≈ 850 ms (${gaps.join(", ")} ms)`);
    await page.waitForFunction(() => document.querySelector(".acq-note.out"), null, { timeout: 15000 });
    check((await txt(".acq-note")).includes("1 valeur aberrante"), "la frappe à 262 Hz est signalée aberrante");
    check((await freq()) === "---.-", "rien n'est affiché tant que 3 frappes cohérentes manquent");
    await waitShown();
    f = parseFloat(await freq());
    check(Math.abs(centsOf(f, 200)) < 1, `valeur aberrante rejetée : médiane des cohérentes = ${f} Hz`);
    check((await beatActive()) === "0", "diode éteinte pendant la période où la valeur est figée");
    await waitCleared();
    check((await beatActive()) === "1", "diode repartie quand la valeur s'efface : signal pour recommencer");
    await page.screenshot({ path: path.join(OUT, "4-aberrante.png") });

    // --- H2 : mesure dans la zone ×2, écart calculé à la référence ×2 ---
    await waitCleared();
    await page.evaluate(() => (window.__fakeF0 = 400));
    await page.tap(".harm [data-h='2']");
    check((await txt("[data-testid=acq-rhythm]")).trim() === "0,7 s", `H2 : rythme conseillé ajusté au fût (${(await txt("[data-testid=acq-rhythm]")).trim()})`);
    check((await txt(".ro-target")).includes("H2") && (await txt(".ro-target")).includes("400.0"), `H2 : référence affichée (${(await txt(".ro-target")).trim()})`);
    check((await freq()) === "---.-", "changement d'harmonique : acquisition purgée");
    await waitShown(25000);
    f = parseFloat(await freq());
    check(Math.abs(centsOf(f, 400)) < 1, `H2 : ${f} Hz affiché pour 400 Hz joué, écart à la référence ×2 : ${centsOf(f, 400).toFixed(2)} c`);
    check((await page.getAttribute("[data-testid=verdict]", "data-verdict")) === "good", "H2 : verdict ACCORDÉ");
    await page.screenshot({ path: path.join(OUT, "5-h2.png") });

    // --- Écran zoom : EQ et spectrogramme 50 / 50 sur un seul écran, H1 H2 H3, combiné, retour ---
    check((await page.$$(".zoom")).length === 0, "écran zoom fermé par défaut");
    await page.tap(".mic-zoom");
    await page.waitForSelector(".zoom");
    const zr = await page.evaluate(() => {
      const r = (s) => document.querySelector(s).getBoundingClientRect();
      const c = document.querySelector(".zoom-graph canvas").dataset;
      return { zoom: r(".zoom"), graph: r(".zoom-graph"), c: { layout: c.layout, eq: +c.eqH, wf: +c.wfH, h: +c.h }, scrollW: document.documentElement.scrollWidth > innerWidth };
    });
    check(Math.round(zr.zoom.height) === 780 && zr.graph.bottom <= 780 && !zr.scrollW, `écran zoom : tient dans un seul écran (haut ${Math.round(zr.zoom.height)} px, graphiques jusqu'à ${Math.round(zr.graph.bottom)} px)`);
    check(zr.c.layout === "half" && Math.abs(zr.c.eq - zr.c.wf) <= 1, `EQ ${zr.c.eq} px et spectrogramme ${zr.c.wf} px : 50 % / 50 % (à 1 px près)`);
    check(zr.graph.height > 340, `graphiques en grand : ${Math.round(zr.graph.height)} px de haut`);
    check((await page.$$(".spectro canvas")).length === 0, "une seule boucle de dessin : le graphique de l'accordeur est retiré pendant le zoom");
    check((await txt(".zoom .harm")).includes("H1") && (await txt(".zoom .harm")).includes("H3"), "H1 | H2 | H3 présents sur l'écran zoom");
    check((await onH(".zoom")) === "2", "le réglage H2 de l'accordeur est retrouvé sur l'écran zoom");
    await page.screenshot({ path: path.join(OUT, "5b-zoom-50-50.png") });

    // La mesure s'affiche aussi sur l'écran zoom.
    await page.waitForFunction(() => document.querySelector("[data-testid=zoom-freq]").textContent.trim() !== "---.-", null, { timeout: 25000 });
    const zf = parseFloat(await txt("[data-testid=zoom-freq]"));
    check(Math.abs(centsOf(zf, 400)) < 1 && (await txt("[data-testid=zoom-verdict]")).includes("ACCORDÉ"), `écran zoom : ${zf} Hz affiché, ACCORDÉ (référence H2 400 Hz)`);

    // H1 | H2 | H3 depuis l'écran zoom : c'est le même réglage que sur l'accordeur.
    await page.tap(".zoom .harm [data-h='3']");
    check((await onH(".zoom")) === "3", "H3 choisi depuis l'écran zoom");
    // La purge passe par un effet React : on attend l'affichage effacé (au plus 1 s) au lieu de lire dans la même milliseconde.
    const purged = await page
      .waitForFunction(() => document.querySelector("[data-testid=zoom-freq]").textContent.trim() === "---.-", null, { timeout: 1000 })
      .then(() => true, () => false);
    check(purged, "changement d'harmonique depuis le zoom : acquisition purgée");

    // Combiné : un seul graphique.
    await page.tap(".zoom-modes .seg-btn:has-text('Combiné')");
    const cb = await page.evaluate(() => {
      const c = document.querySelector(".zoom-graph canvas").dataset;
      return { layout: c.layout, h: +c.h, eq: +c.eqH, wf: +c.wfH };
    });
    check(cb.layout === "overlay" && cb.wf === cb.h - 16 && cb.eq > 0 && cb.eq < cb.wf, `combiné : un seul graphique (waterfall ${cb.wf} px, spectre superposé sur ${cb.eq} px)`);
    // Le canvas est recréé au changement de disposition : on laisse tourner un instant, puis on compte les pixels dessinés.
    const drawn = () =>
      page.evaluate(() => {
        const c = document.querySelector(".zoom-graph canvas");
        const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
        let lit = 0;
        for (let i = 0; i < d.length; i += 4) if (d[i] > 40 || d[i + 1] > 40 || d[i + 2] > 60) lit++;
        return lit;
      });
    await page.waitForTimeout(1800);
    check((await drawn()) > 3000, "combiné : le graphique est bien dessiné (graduations, waterfall, spectre superposé)");
    await page.screenshot({ path: path.join(OUT, "5c-zoom-combine.png") });
    await page.tap(".zoom-modes .seg-btn:has-text('50 / 50')");
    check((await page.evaluate(() => document.querySelector(".zoom-graph canvas").dataset.layout)) === "half", "retour à la disposition 50 / 50");
    await page.waitForTimeout(1800);
    check((await drawn()) > 3000, "50 / 50 : les deux graphiques sont dessinés");

    // Retour à l'accordeur : tout est retrouvé.
    await page.tap(".zoom-back");
    check((await page.$$(".zoom")).length === 0, "bouton Retour : écran zoom fermé");
    check((await onH()) === "3" && (await txt(".ro-target")).includes("H3"), "retour à l'accordeur : H3 choisi dans le zoom retrouvé");
    check((await page.$$(".spectro canvas")).length === 1, "graphique de l'accordeur de retour");
    check((await txt(".mic-label")).includes("Arrêter"), "le micro tourne toujours après le zoom");
    // Le geste « retour » d'Android ferme aussi l'écran zoom au lieu de quitter la page.
    await page.tap(".mic-zoom");
    await page.waitForSelector(".zoom");
    await page.goBack();
    await page.waitForFunction(() => !document.querySelector(".zoom"));
    check((await txt("[data-testid=drum]")).includes("Caisse claire"), "retour système : ferme le zoom et reste sur l'accordeur");
    await page.tap(".harm [data-h='2']"); // on remet H2 pour la suite
    await page.evaluate(() => (window.__fakeF0 = 400));


    // --- Harmoniques combinées : H1 & H2, H2 & H3, H1 & H2 & H3 ---
    // Fût aux modes exactement harmoniques (1, 2, 3) pour valider la combinaison sans l'écart propre aux vraies peaux.
    await page.evaluate(() => {
      window.__fakeModes = [[1, 1, 0.35], [2, 0.8, 0.3], [3, 0.6, 0.25]];
      window.__fakeF0 = 200;
    });
    check((await page.$$(".harm [data-h]")).length === 6, "six choix : H1, H2, H3, H1 & H2, H2 & H3, H1 & H2 & H3");
    const labels = await page.$$eval(".harm-mix .harm-btn", (els) => els.map((e) => e.textContent.trim()));
    check(labels.join("|") === "H1 & H2|H2 & H3|H1 & H2 & H3", `trois boutons supplémentaires : ${labels.join(" | ")}`);
    check(await selectH("123"), "H1 & H2 & H3 : acquisition purgée au changement");
    check((await onH()) === "123", "H1 & H2 & H3 sélectionné");
    check((await txt(".ro-target")).includes("éq. H1") && (await txt(".ro-target")).includes("200.0"), `affichage à l'échelle de H1 (${(await txt(".ro-target")).trim()})`);
    await waitShown(25000);
    f = parseFloat(await freq());
    check(Math.abs(centsOf(f, 200)) < 1, `H1 & H2 & H3 : ${f} Hz (équivalent H1) pour un fût à 200 Hz`);
    check((await page.getAttribute("[data-testid=verdict]", "data-verdict")) === "good", "H1 & H2 & H3 : verdict ACCORDÉ");
    const p3 = await partsOf();
    check(p3.length === 3 && p3.every(([h, hz]) => Math.abs(centsOf(hz, 200 * h)) < 1.5), `fréquence réellement mesurée dans chaque harmonique : ${p3.map(([h, hz]) => `H${h} ${hz}`).join(", ")}`);
    check(/H1 [−+]?\d+c · H2 [−+]?\d+c · H3 [−+]?\d+c/.test(await txt("[data-testid=acq-note]")), `écart de chaque harmonique affiché : ${(await txt("[data-testid=acq-note]")).trim()}`);
    await page.screenshot({ path: path.join(OUT, "5d-combine-123.png") });

    // Fût désaccordé de +101 cents : toutes les harmoniques suivent, le combiné aussi.
    await page.evaluate(() => (window.__fakeF0 = 212));
    await waitCleared();
    await waitShown(25000);
    f = parseFloat(await freq());
    check(Math.abs(centsOf(f, 212)) < 1 && (await txt(".meter-verdict")).includes("DESCENDRE"), `H1 & H2 & H3 : fût à 212 Hz mesuré ${f} Hz, DESCENDRE`);

    // H1 & H2
    await page.evaluate(() => (window.__fakeF0 = 200));
    check((await selectH("12")) && (await onH()) === "12", "H1 & H2 : sélectionné, acquisition purgée au changement");
    await waitShown(25000);
    f = parseFloat(await freq());
    const p12 = await partsOf();
    check(Math.abs(centsOf(f, 200)) < 1 && p12.map(([h]) => h).join("") === "12", `H1 & H2 : ${f} Hz, harmoniques mesurées ${p12.map(([h, hz]) => `H${h} ${hz}`).join(", ")}`);

    // H2 & H3
    check((await selectH("23")) && (await onH()) === "23", "H2 & H3 : sélectionné, acquisition purgée au changement");
    await waitShown(25000);
    f = parseFloat(await freq());
    const p23 = await partsOf();
    check(Math.abs(centsOf(f, 200)) < 1 && p23.map(([h]) => h).join("") === "23", `H2 & H3 : ${f} Hz, harmoniques mesurées ${p23.map(([h, hz]) => `H${h} ${hz}`).join(", ")}`);

    // Grosse caisse dont le micro n'entend pas le grave : pas de fondamental, H2 et H3 tiennent la mesure.
    await page.evaluate(() => (window.__fakeModes = [[2, 1, 0.35], [3, 0.7, 0.3]]));
    await selectH("123");
    await waitShown(25000);
    f = parseFloat(await freq());
    const pk = await partsOf();
    check(Math.abs(centsOf(f, 200)) < 1 && pk.map(([h]) => h).join("") === "23", `fondamental inaudible : H2 et H3 donnent ${f} Hz, sans H1`);

    // Une seule harmonique détectée sur trois : trop peu fiable, aucune valeur.
    await page.evaluate(() => (window.__fakeModes = [[2, 1, 0.35]]));
    await selectH("12"); // purge, puis 123 à nouveau
    await selectH("123");
    await page.waitForFunction(() => document.querySelector(".ro-status-txt").textContent.includes("1 harmonique sur 3"), null, { timeout: 15000 });
    check((await freq()) === "---.-", "une seule harmonique détectée sur trois : coup ignoré, aucune valeur affichée");

    // Retour à l'état attendu par la suite : H2 seul, fût à 400 Hz.
    await page.evaluate(() => {
      window.__fakeModes = null;
      window.__fakeSeq = [];
      window.__fakeF0 = 400;
    });
    await page.tap(".harm [data-h='2']");


    // --- Zoom en fréquence, RTA à maximum figé, référence perso ---
    await page.tap(".harm [data-h='1']");
    await page.evaluate(() => (window.__fakeF0 = 200));
    const prefsNow = () => page.evaluate(() => JSON.parse(localStorage.getItem("drumtuner.prefs.v1")));
    const labBefore = JSON.stringify((await prefsNow()).drum.targets);
    await page.tap(".mic-zoom");
    await page.waitForSelector(".zoom");
    const zinfo = () =>
      page.evaluate(() => {
        const d = document.querySelector(".zoom-graph canvas").dataset;
        return { min: +d.fmin, max: +d.fmax, showMax: d.showMax, hasRef: d.hasRef, lab: +d.labMarks, eqH: +d.eqH };
      });
    // Pixels d'une couleur dans la zone des courbes (au-dessus du bandeau des graduations).
    const colorCount = (rgb) =>
      page.evaluate((t) => {
        const c = document.querySelector(".zoom-graph canvas");
        const eqH = +c.dataset.eqH;
        const d = c.getContext("2d").getImageData(0, 0, c.width, eqH).data;
        let n = 0;
        for (let i = 0; i < d.length; i += 4) if (d[i] >= t.r[0] && d[i] <= t.r[1] && d[i + 1] >= t.g[0] && d[i + 1] <= t.g[1] && d[i + 2] >= t.b[0] && d[i + 2] <= t.b[1]) n++;
        return n;
      }, rgb);
    const YELLOW = { r: [235, 255], g: [195, 225], b: [80, 135] }; // max figé
    const VIOLET = { r: [150, 215], g: [105, 175], b: [215, 255] }; // référence perso
    const waitHit = async () => {
      const h0 = await page.evaluate(() => window.__fakeHits);
      await page.waitForFunction((h) => window.__fakeHits > h, h0, { timeout: 5000 });
      await page.waitForTimeout(700);
    };

    // Zoom en fréquence : bande H1–H2 par défaut, vue complète au choix, H3 élargit la bande.
    let zi = await zinfo();
    check(Math.abs(zi.min - 150) < 0.2 && Math.abs(zi.max - 500) < 0.2, `zoom sur la bande H1–H2 par défaut : ${zi.min}–${zi.max} Hz (0,75 à 2,5 × la référence 200 Hz)`);
    await page.tap(".zoom-modes .seg-btn:has-text('Complet')");
    zi = await zinfo();
    check(zi.min === 30 && zi.max === 2000, `vue complète : ${zi.min}–${zi.max} Hz`);
    await page.tap(".zoom-modes .seg-btn:has-text('Bande H1')");
    await page.tap(".zoom .harm [data-h='3']");
    zi = await zinfo();
    check(Math.abs(zi.max - 750) < 0.2, `H3 choisie : la bande monte jusqu'à ${zi.max} Hz (3,75 ×)`);
    await page.tap(".zoom .harm [data-h='1']");
    await page.waitForTimeout(300);

    // RTA à maximum figé : tracé jaune, masquable, remise à zéro.
    check(zi.showMax === "1" || (await zinfo()).showMax === "1", "max figé affiché par défaut");
    await waitHit();
    const yellowOn = await colorCount(YELLOW);
    check(yellowOn > 150, `max figé : tracé jaune visible (${yellowOn} px)`);
    await page.tap(".zoom-refbar .pill:has-text('Max figé')");
    await page.waitForTimeout(250);
    const yellowOff = await colorCount(YELLOW);
    check((await zinfo()).showMax === "0" && yellowOff < 30, `max figé masqué : plus de tracé jaune (${yellowOff} px)`);
    await page.tap(".zoom-refbar .pill:has-text('Max figé')");
    await page.tap(".zoom-refbar .pill:has-text('RAZ')");
    check((await zinfo()).showMax === "1", "RAZ du max figé sans erreur, affichage conservé");

    // Mémoriser ce son : centre de la bosse H1, pic H2, forme ; couleur perso ; références laboratoire intactes.
    check((await zinfo()).hasRef === "0" && /Pas de référence perso/.test(await txt("[data-testid=zoom-ref]")), "aucune référence perso au départ");
    await waitHit();
    await page.tap(".zoom-memo");
    await page.waitForFunction(() => /^Mémorisé/.test(document.querySelector("[data-testid=zoom-ref]").textContent), null, { timeout: 3000 });
    const memo = (await prefsNow()).refs["snare|14|batter|center"];
    check(!!memo && Math.abs(memo.f1 - 200) < 8, `référence perso (center) : H1 ${memo && memo.f1.toFixed(1)} Hz pour un fût à 200 Hz`);
    check(!!memo && memo.f2 !== null && Math.abs(memo.f2 - 427) < 8, `H2 = pic net au-dessus de H1 : ${memo && memo.f2 && memo.f2.toFixed(1)} Hz (le mode 1,59 × H1 est écarté)`);
    check(!!memo && memo.shape.length === 128 && memo.fLo < memo.f1 && memo.fHi > memo.f1, "forme mémorisée : 128 points autour de H1");
    check((await zinfo()).hasRef === "1", "référence perso affichée");
    await page.waitForTimeout(300);
    const violet = await colorCount(VIOLET);
    check(violet > 80, `repères et fantôme en violet (${violet} px), distincts de l'ambre des références laboratoire`);
    check(JSON.stringify((await prefsNow()).drum.targets) === labBefore && (await zinfo()).lab === 1, "références laboratoire intactes après la mémorisation");
    await page.screenshot({ path: path.join(OUT, "5e-reference-perso.png") });

    // Une référence par fût, peau ET mode : le lug a la sienne.
    await page.tap(".zoom-back");
    await page.tap(".seg-btn:has-text('Lug pitch')");
    await page.evaluate(() => (window.__fakeF0 = 297));
    await page.tap(".mic-zoom");
    await page.waitForSelector(".zoom");
    check((await zinfo()).hasRef === "0", "mode lug : pas de référence (celle du center ne s'applique pas)");
    await waitHit();
    await page.tap(".zoom-memo");
    await page.waitForFunction(() => /^Mémorisé/.test(document.querySelector("[data-testid=zoom-ref]").textContent), null, { timeout: 3000 });
    const refsTwo = (await prefsNow()).refs;
    check(Object.keys(refsTwo).sort().join(",") === "snare|14|batter|center,snare|14|batter|lug" && Math.abs(refsTwo["snare|14|batter|lug"].f1 - 297) < 10, "deux références distinctes : center et lug");

    // Effacer ne touche que la référence perso du mode courant.
    await page.tap(".zoom-back");
    await page.tap(".seg-btn:has-text('Center pitch')");
    await page.tap(".mic-zoom");
    await page.waitForSelector(".zoom");
    check((await zinfo()).hasRef === "1", "retour en center : sa référence est retrouvée");
    await page.tap(".zoom-refbar .pill:has-text('Effacer réf.')");
    await page.waitForFunction(() => document.querySelector(".zoom-graph canvas").dataset.hasRef === "0", null, { timeout: 2000 });
    const afterClear = await prefsNow();
    check(!("snare|14|batter|center" in afterClear.refs) && "snare|14|batter|lug" in afterClear.refs, "référence center effacée, celle du lug conservée");
    check(JSON.stringify(afterClear.drum.targets) === labBefore && (await zinfo()).lab === 1, "références laboratoire toujours intactes après l'effacement");
    check(await page.$eval(".zoom-refbar .pill:has-text('Effacer réf.')", (b) => b.disabled), "« Effacer réf. » grisé quand il n'y a plus rien à effacer");

    // Retour à l'état attendu par la suite : center, H2 seul, fût à 400 Hz.
    await page.tap(".zoom-back");
    await page.tap(".harm [data-h='2']");
    await page.evaluate(() => (window.__fakeF0 = 400));

    // --- Filtrage : adaptatif par défaut, désactivable pour le diagnostic ---
    const filterVal = await txt("[data-testid=filter-value]");
    check(/^\d+ – \d+ Hz$/.test(filterVal.trim()), `filtre adaptatif actif : ${filterVal.trim()}`);
    const [hpfH2, lpfH2] = filterVal.match(/\d+/g).map(Number);
    await page.tap(".harm [data-h='1']");
    const [hpfH1, lpfH1] = (await txt("[data-testid=filter-value]")).match(/\d+/g).map(Number);
    check(hpfH2 > hpfH1 && lpfH2 > lpfH1, `coupures adaptées à l'harmonique : H1 ${hpfH1}–${lpfH1} Hz, H2 ${hpfH2}–${lpfH2} Hz`);
    await page.tap(".pill:has-text('Aucun (diagnostic)')");
    check((await txt("[data-testid=filter-value]")).trim() === "aucun", "mode sans filtrage : réglage affiché « aucun »");
    check((await txt("[data-testid=debug]")).includes("aucun (signal brut)"), "debug : filtres désactivés");
    await page.evaluate(() => (window.__fakeF0 = 200));
    await waitShown(25000);
    f = parseFloat(await freq());
    check(Math.abs(centsOf(f, 200)) < 1, `sans filtrage : ${f} Hz affiché pour 200 Hz joué`);
    await page.tap(".pill:has-text('Adaptatif')");
    check(/^\d+ – \d+ Hz$/.test((await txt("[data-testid=filter-value]")).trim()), "filtre adaptatif rétabli");

    // --- Lug : aucune logique par tirant, libre de frapper dans n'importe quel ordre ---
    await page.tap(".seg-btn:has-text('Lug pitch')");
    check((await page.$$(".lugs-svg, .lugs-pt")).length === 0, "mode lug : plus de schéma de tirants ni de sélection de tirant");
    check((await txt("[data-testid=acq]")).includes("n’importe quel tirant"), "mode lug : consigne « n'importe quel tirant, dans l'ordre voulu »");
    const txtAll = await txt("body");
    check(!/Passage auto|Reset tirants/.test(txtAll), "plus de passage automatique ni de reset des tirants");
    check((await txt(".ro-target")).includes("300.0"), "mode lug : référence H1 = cible lug 300 Hz");
    await page.evaluate(() => (window.__fakeF0 = 297));
    await waitShown(25000);
    f = parseFloat(await freq());
    check(Math.abs(centsOf(f, 297)) < 1, `lug : ${f} Hz mesuré (frappes sur n'importe quel tirant), écart ${centsOf(f, 300).toFixed(1)} c`);
    check((await txt(".meter-verdict")).includes("MONTER"), "lug : verdict MONTER la tension (−17 c)");
    await layout("lug");
    await page.screenshot({ path: path.join(OUT, "6-lug.png") });

    // --- Sélecteur de fût : harmonique mémorisée par type ---
    const drumName = () => txt("[data-testid=drum]");
    check((await drumName()) === 'Caisse claire 14"', "reprise des anciennes prefs : caisse claire 14\"");
    await page.tap("[aria-label='Type de fût suivant']");
    check((await drumName()) === 'Tom 12"', "flèche suivante : Tom 12\"");
    await page.tap("[aria-label='Type de fût suivant']");
    await page.tap("[aria-label='Type de fût suivant']");
    check((await drumName()) === 'Grosse caisse 22"', "flèche suivante x3 : Grosse caisse 22\"");
    check((await txt(".harm")).includes("61 Hz") && (await txt(".harm")).includes("122 Hz") && (await txt(".harm")).includes("183 Hz"), "grosse caisse lug frappe : H1 61 / H2 122 / H3 183 Hz");
    await page.tap(".seg-btn:has-text('Center pitch')");
    check((await txt(".harm")).includes("41.2 Hz") && (await txt(".harm")).includes("82.4 Hz") && (await txt(".harm")).includes("123.6 Hz"), "grosse caisse center : H1 41,2 / H2 82,4 / H3 123,6 Hz");
    await page.tap(".harm [data-h='2']");
    await page.tap("[aria-label='Type de fût suivant']");
    check((await drumName()) === 'Caisse claire 14"' && (await onH()) === "1", "retour caisse claire : harmonique H1 (propre à ce fût)");
    await page.tap("[aria-label='Type de fût précédent']");
    check((await onH()) === "2", "retour grosse caisse : H2 retrouvée (mémoire par fût)");
    await layout("grosse caisse H2");

    // --- Table H1 / H2 / H3 dans le panneau du fût + presets ---
    await page.tap(".drumsel-more");
    const table = await txt("[data-testid=freq-table]");
    check(["Center frappe", "Center réso", "Lug frappe", "Lug réso", "41.2", "82.4", "123.6", "61", "91", "273"].every((t) => table.includes(t)), "table des fréquences : 4 lignes × H1 / H2 / H3 (grosse caisse)");
    await page.tap(".pill:has-text('Tom basse')");
    check((await txt(".dp-sheet")).includes('16"'), "tom basse : diamètre 16\" par défaut");
    check((await txt("[data-testid=freq-table]")).includes("220.2"), "table mise à jour pour le tom basse (center 73,4 × 3 = 220,2)");
    await page.fill(".dp-save-input", "Floor 16 test");
    await page.tap(".dp-save .pill");
    check((await txt(".dp-presets")).includes("Floor 16 test"), "preset enregistré");
    await page.screenshot({ path: path.join(OUT, "7-panneau.png") });
    await page.tap(".dp-ok");

    // --- Persistance : fût, harmonique, filtre, mode ---
    await page.tap(".harm [data-h='3']");
    await page.tap(".pill:has-text('Aucun (diagnostic)')");
    await page.reload();
    await page.waitForSelector(".mic-btn");
    check((await drumName()).includes("Tom basse 16") && (await onH()) === "3", "fût et harmonique conservés après rechargement");
    check((await txt("[data-testid=filter-value]")).trim() === "aucun", "réglage de filtrage conservé");
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("drumtuner.presets.v1")));
    check(stored.length === 1 && stored[0].name === "Floor 16 test", "preset conservé après rechargement");
    const storedRefs = (await page.evaluate(() => JSON.parse(localStorage.getItem("drumtuner.prefs.v1")))).refs;
    check(Object.keys(storedRefs).join(",") === "snare|14|batter|lug", "référence perso (lug de la caisse claire) conservée après rechargement");

    // --- Anciennes cibles par défaut migrées ; prefs corrompues bornées ---
    await page.evaluate(() => localStorage.setItem("drumtuner.prefs.v1", JSON.stringify({ autoMeasure: true, drum: { type: "snare", diameter: 14, lugs: 10, targetCenter: 220, targetLug: 330 }, mode: "center" })));
    await page.reload();
    await page.waitForSelector(".mic-btn");
    check((await txt(".ro-target")).includes("164.8"), "anciennes cibles par défaut migrées : caisse claire center 164,8 Hz");
    check((await txt("[data-testid=acq-count]")).trim() === "0 / 3", "valeurs par défaut : 3 frappes cohérentes requises");
    const count = async (prefs) => {
      await page.evaluate((v) => localStorage.setItem("drumtuner.prefs.v1", JSON.stringify({ autoMeasure: true, ...v })), prefs);
      await page.reload();
      await page.waitForSelector(".mic-btn");
      return (await txt("[data-testid=acq-count]")).trim();
    };
    check((await count({ defaultsVersion: 2, hitsRequired: 5 })) === "0 / 3", "ancien réglage par défaut (5 frappes) migré vers 3");
    check((await count({ defaultsVersion: 2, hitsRequired: 4 })) === "0 / 4", "réglage choisi à la main (4 frappes) conservé");
    check((await count({ defaultsVersion: 3, hitsRequired: 5 })) === "0 / 5", "5 frappes choisies après la migration : conservées");
    await count({ drum: { type: "snare", diameter: 14, harmonic: 2 } });
    check((await onH()) === "2", "ancien réglage à une seule harmonique repris");
    await count({ drum: { type: "snare", diameter: 14, harmonics: [3, 1, 3] } });
    check((await page.$(".harm .on")) === null && (await page.$$(".harm [data-h]")).length === 6, "sélection non proposée (H1 & H3) : aucun bouton actif, l'écran ne casse pas");
    await page.evaluate(() =>
      localStorage.setItem("drumtuner.prefs.v1", JSON.stringify({
          autoMeasure: true,
          drum: { type: "zzz", diameter: 99, lugs: 2, targetCenter: -5, harmonic: 9 },
          windowMs: 5000,
          tolerance: "nope",
          hitsRequired: 99,
          coherencePct: 40,
          refs: { "snare|14|batter|center": { f1: "x", shape: [1, 2, 3] }, "bidon": { f1: 200 } },
        }),
      ),
    );
    await page.reload();
    await page.waitForSelector(".mic-btn");
    check((await drumName()) === 'Caisse claire 26"' && (await onH()) === "1", "prefs corrompues : diamètre borné à 26\", harmonique ramenée à H1");
    check((await txt("[data-testid=acq-count]")).trim() === "0 / 8", "prefs corrompues : frappes requises bornées à 8");
    check((await page.$$eval("canvas", (c) => c[0].dataset.hasRef)) === "0", "références perso corrompues ignorées, sans casser l'écran");

    // --- Mesure automatique éteinte par défaut : l'EQ est l'instrument ---
    await page.evaluate(() => localStorage.setItem("drumtuner.prefs.v1", JSON.stringify({ drum: { type: "snare", diameter: 14 }, mode: "center" })));
    await page.reload();
    await page.waitForSelector(".mic-btn");
    check((await page.$("[data-testid=auto-off]")) !== null && (await page.$(".zone")) === null && (await page.$(".ro")) === null && (await page.$(".meter-well")) === null, "mesure automatique éteinte par défaut : une bande d'information remplace valeur, cents-mètre et acquisition");
    check(!/ACCORDÉ/.test(await txt("body")), "aucun verdict « ACCORDÉ » affiché quand la mesure est éteinte");
    const topOff = await page.evaluate(() => document.querySelector(".spectro").getBoundingClientRect().top + scrollY);
    check(topOff < 520, `les graphiques remontent dans l'écran (y = ${Math.round(topOff)} px)`);
    await page.tap(".mic-zoom");
    await page.waitForSelector(".zoom");
    check((await page.$("[data-testid=zoom-read]")) === null && (await page.$("[data-testid=beat]")) === null, "écran zoom sans mesure automatique ni diode");
    await page.tap(".zoom-memo");
    await page.waitForFunction(() => /Démarrez le micro/.test(document.querySelector("[data-testid=zoom-ref]").textContent), null, { timeout: 2000 });
    check(true, "micro coupé : « Mémoriser ce son » explique quoi faire");
    await page.tap(".zoom-back");
    await page.tap(".auto-off .pill");
    check((await page.$(".zone")) !== null && (await page.$("[data-testid=auto-off]")) === null, "« Activer la mesure auto » rétablit la mesure complète");
    check(await page.$eval(".settings input[type=checkbox]", (c) => c.checked), "réglage « Mesure automatique » coché");


    check(errors.length === 0, `aucune erreur JS (${errors.join(" | ")})`);
  } finally {
    await browser.close();
    server.kill();
  }
  console.log(failures ? `\n${failures} échec(s)` : "\nTout est OK");
  process.exit(failures ? 1 : 0);
})();
