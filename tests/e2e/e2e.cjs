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
          JSON.stringify({ drum: { type: "snare", diameter: 14, lugs: 8, head: "batter", targetCenter: 200, targetLug: 300 }, mode: "center", debug: true, hitsRequired: 3 }),
        );
    });
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(URL);
    await page.waitForSelector(".mic-btn");

    const txt = (sel) => page.textContent(sel);
    const freq = async () => (await txt("[data-testid=freq]")).trim();
    const waitShown = (ms = 20000) => page.waitForFunction(() => document.querySelector("[data-testid=freq]").textContent.trim() !== "---.-", null, { timeout: ms });
    const waitCleared = (ms = 8000) => page.waitForFunction(() => document.querySelector("[data-testid=freq]").textContent.trim() === "---.-", null, { timeout: ms });
    const bottomOf = (sel) => page.evaluate((s) => document.querySelector(s).getBoundingClientRect().bottom, sel);

    // --- Mise en page : tout tient dans le premier écran. ---
    const layout = async (label) => {
      const [zone, mic, spectro] = [await bottomOf(".zone"), await bottomOf(".mic"), await bottomOf(".spectro")];
      const h = await page.evaluate(() => document.querySelector(".spectro").getBoundingClientRect().height);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
      check(zone <= 780 && mic <= 780 && spectro <= 780, `${label} : bas acquisition ${Math.round(zone)}, micro ${Math.round(mic)}, spectrogramme ${Math.round(spectro)} px (≤ 780)`);
      check(h >= 110, `${label} : spectrogramme de ${Math.round(h)} px de haut (≥ 110)`);
      check(!overflow, `${label} : pas de débordement horizontal`);
    };
    await layout("accueil");
    await page.screenshot({ path: path.join(OUT, "1-accueil.png") });

    const blocks = [".drumsel", ".toggles", ".harm", ".ro", ".meter-well", ".zone", ".mic", ".spectro"];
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
    check((await txt(".harm-btn.on")).includes("H1") && (await txt(".seg-btn.on")).includes("Lug") === false, "paramètres conservés après le cycle (H1, center)");

    // --- Valeur aberrante rejetée : 200, 200, 262 (aberrante), 200 ---
    await waitCleared();
    await page.evaluate(() => {
      window.__fakeF0 = 200;
      window.__fakeSeq = [200, 200, 262, 200];
    });
    await page.waitForFunction(() => document.querySelector(".acq-note.out"), null, { timeout: 15000 });
    check((await txt(".acq-note")).includes("1 valeur aberrante"), "la frappe à 262 Hz est signalée aberrante");
    check((await freq()) === "---.-", "rien n'est affiché tant que 3 frappes cohérentes manquent");
    await waitShown();
    f = parseFloat(await freq());
    check(Math.abs(centsOf(f, 200)) < 1, `valeur aberrante rejetée : médiane des cohérentes = ${f} Hz`);
    await page.screenshot({ path: path.join(OUT, "4-aberrante.png") });

    // --- H2 : mesure dans la zone ×2, écart calculé à la référence ×2 ---
    await waitCleared();
    await page.evaluate(() => (window.__fakeF0 = 400));
    await page.tap(".harm-btn:has-text('H2')");
    check((await txt(".ro-target")).includes("H2") && (await txt(".ro-target")).includes("400.0"), `H2 : référence affichée (${(await txt(".ro-target")).trim()})`);
    check((await freq()) === "---.-", "changement d'harmonique : acquisition purgée");
    await waitShown(25000);
    f = parseFloat(await freq());
    check(Math.abs(centsOf(f, 400)) < 1, `H2 : ${f} Hz affiché pour 400 Hz joué, écart à la référence ×2 : ${centsOf(f, 400).toFixed(2)} c`);
    check((await page.getAttribute("[data-testid=verdict]", "data-verdict")) === "good", "H2 : verdict ACCORDÉ");
    await page.screenshot({ path: path.join(OUT, "5-h2.png") });

    // --- Filtrage : adaptatif par défaut, désactivable pour le diagnostic ---
    const filterVal = await txt("[data-testid=filter-value]");
    check(/^\d+ – \d+ Hz$/.test(filterVal.trim()), `filtre adaptatif actif : ${filterVal.trim()}`);
    const [hpfH2, lpfH2] = filterVal.match(/\d+/g).map(Number);
    await page.tap(".harm-btn:has-text('H1')");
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
    await page.tap(".harm-btn:has-text('H2')");
    await page.tap("[aria-label='Type de fût suivant']");
    check((await drumName()) === 'Caisse claire 14"' && (await txt(".harm-btn.on")).includes("H1"), "retour caisse claire : harmonique H1 (propre à ce fût)");
    await page.tap("[aria-label='Type de fût précédent']");
    check((await txt(".harm-btn.on")).includes("H2"), "retour grosse caisse : H2 retrouvée (mémoire par fût)");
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
    await page.tap(".harm-btn:has-text('H3')");
    await page.tap(".pill:has-text('Aucun (diagnostic)')");
    await page.reload();
    await page.waitForSelector(".mic-btn");
    check((await drumName()).includes("Tom basse 16") && (await txt(".harm-btn.on")).includes("H3"), "fût et harmonique conservés après rechargement");
    check((await txt("[data-testid=filter-value]")).trim() === "aucun", "réglage de filtrage conservé");
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("drumtuner.presets.v1")));
    check(stored.length === 1 && stored[0].name === "Floor 16 test", "preset conservé après rechargement");

    // --- Anciennes cibles par défaut migrées ; prefs corrompues bornées ---
    await page.evaluate(() => localStorage.setItem("drumtuner.prefs.v1", JSON.stringify({ drum: { type: "snare", diameter: 14, lugs: 10, targetCenter: 220, targetLug: 330 }, mode: "center" })));
    await page.reload();
    await page.waitForSelector(".mic-btn");
    check((await txt(".ro-target")).includes("164.8"), "anciennes cibles par défaut migrées : caisse claire center 164,8 Hz");
    check((await txt("[data-testid=acq-count]")).trim() === "0 / 5", "valeurs par défaut : 5 frappes cohérentes requises");
    await page.evaluate(() =>
      localStorage.setItem("drumtuner.prefs.v1", JSON.stringify({ drum: { type: "zzz", diameter: 99, lugs: 2, targetCenter: -5, harmonic: 9 }, windowMs: 5000, tolerance: "nope", hitsRequired: 99, coherencePct: 40 })),
    );
    await page.reload();
    await page.waitForSelector(".mic-btn");
    check((await drumName()) === 'Caisse claire 26"' && (await txt(".harm-btn.on")).includes("H1"), "prefs corrompues : diamètre borné à 26\", harmonique ramenée à H1");
    check((await txt("[data-testid=acq-count]")).trim() === "0 / 8", "prefs corrompues : frappes requises bornées à 8");

    check(errors.length === 0, `aucune erreur JS (${errors.join(" | ")})`);
  } finally {
    await browser.close();
    server.kill();
  }
  console.log(failures ? `\n${failures} échec(s)` : "\nTout est OK");
  process.exit(failures ? 1 : 0);
})();
