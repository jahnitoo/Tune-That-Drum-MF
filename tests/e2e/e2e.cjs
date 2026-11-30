// Test de bout en bout (Playwright, Chrome headless, écran 412 × 780 du Galaxy A36).
// Lancer : npm run build && npm run e2e   (sert dist/ en local sur le port 4173).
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
    // Préférences de départ au format v0.2.0 (une seule paire de cibles) : vérifie aussi la reprise
    // des anciennes données. Caisse claire 14", cible center 200 Hz, cible lug 300 Hz, debug actif.
    await ctx.addInitScript(() => {
      if (!localStorage.getItem("drumtuner.prefs.v1"))
        localStorage.setItem(
          "drumtuner.prefs.v1",
          JSON.stringify({ drum: { type: "snare", diameter: 14, lugs: 8, head: "batter", targetCenter: 200, targetLug: 300 }, mode: "center", debug: true }),
        );
    });
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(URL);
    await page.waitForSelector(".mic-btn");

    // --- Mise en page : tout ce qui sert à accorder tient dans le premier écran. ---
    const bottomOf = (sel) => page.evaluate((s) => document.querySelector(s).getBoundingClientRect().bottom, sel);
    const layout = async (label) => {
      const zone = await bottomOf(".zone");
      const mic = await bottomOf(".mic");
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
      check(mic <= 780 && zone <= 780, `${label} : bas des tirants ${Math.round(zone)} px, bas du bouton micro ${Math.round(mic)} px (≤ 780)`);
      check(!overflow, `${label} : pas de débordement horizontal`);
      const spectro = await bottomOf(".spectro");
      check(spectro <= 780, `${label} : bas du spectrogramme ${Math.round(spectro)} px (≤ 780)`);
    };
    await layout("center, micro coupé");
    await page.screenshot({ path: path.join(OUT, "1-accueil.png") });

    // Rien ne bouge au démarrage du micro.
    const before = await page.evaluate(() => [".drumsel", ".toggles", ".ro", ".meter-well", ".zone", ".mic", ".spectro"].map((s) => JSON.stringify(document.querySelector(s).getBoundingClientRect())));
    await page.tap(".mic-btn");
    await page.waitForFunction(() => document.querySelector(".mic-label").textContent.includes("Arrêter"));
    const after = await page.evaluate(() => [".drumsel", ".toggles", ".ro", ".meter-well", ".zone", ".mic", ".spectro"].map((s) => JSON.stringify(document.querySelector(s).getBoundingClientRect())));
    check(JSON.stringify(before) === JSON.stringify(after), "aucun bloc ne bouge au démarrage du micro");

    // --- Center pitch : 200 Hz joué, cible 200 Hz → ACCORDÉ. ---
    await page.waitForFunction(() => document.querySelector("[data-testid=freq]").textContent !== "---.-", null, { timeout: 8000 });
    await page.waitForTimeout(1600); // un deuxième coup
    let f = parseFloat(await page.textContent("[data-testid=freq]"));
    check(Math.abs(centsOf(f, 200)) < 1, `center : ${f} Hz affiché pour 200 Hz joué (écart ${centsOf(f, 200).toFixed(2)} c)`);
    check((await page.getAttribute("[data-testid=verdict]", "data-verdict")) === "good", "verdict ACCORDÉ");
    check((await page.textContent(".meter-verdict")).includes("ACCORDÉ"), "texte ACCORDÉ affiché");
    const lat = await page.textContent("[data-testid=latency]");
    const latMs = parseInt(lat, 10);
    check(latMs > 0 && latMs < 500, `latence d'affichage ${latMs} ms (< 500)`);
    await page.screenshot({ path: path.join(OUT, "2-center-accorde.png") });

    // Trop haut : 212 Hz → DESCENDRE la tension.
    await page.evaluate(() => (window.__fakeF0 = 212));
    await page.waitForFunction(() => parseFloat(document.querySelector("[data-testid=freq]").textContent) > 206, null, { timeout: 5000 });
    f = parseFloat(await page.textContent("[data-testid=freq]"));
    check(Math.abs(centsOf(f, 212)) < 1, `center : ${f} Hz affiché pour 212 Hz joué`);
    check((await page.textContent(".meter-verdict")).includes("DESCENDRE"), "verdict DESCENDRE la tension (+101 c)");
    await page.screenshot({ path: path.join(OUT, "3-center-trop-haut.png") });

    // --- Lug pitch : cible 300 Hz, coups à 297 Hz (−17 c) sur les tirants successifs. ---
    await page.evaluate(() => (window.__fakeF0 = 297));
    await page.tap(".seg-btn:has-text('Lug pitch')");
    await layout("lug, micro actif");
    await page.tap(".lugs-pt >> nth=0");
    const hits0 = await page.evaluate(() => window.__fakeHits);
    await page.waitForFunction((h) => window.__fakeHits >= h + 2, hits0, { timeout: 5000 });
    await page.waitForTimeout(500);
    const dots = await page.$$eval(".lugs-dot-txt", (els) => els.map((e) => e.textContent));
    check(dots[0] === "−17", `tirant 1 enregistré à ${dots[0]} c (attendu −17)`);
    const selIdx = await page.$$eval(".lugs-pt", (els) => els.findIndex((e) => e.classList.contains("sel")));
    check(selIdx >= 1, `passage auto au tirant suivant (sélection sur le tirant ${selIdx + 1})`);
    await page.screenshot({ path: path.join(OUT, "4-lug.png") });

    // --- Sélecteur de fût par flèches, avec mémoire par type. ---
    const drumName = () => page.textContent("[data-testid=drum]");
    check((await drumName()) === 'Caisse claire 14"', "reprise des anciennes prefs : caisse claire 14\"");
    const box0 = JSON.stringify(await page.evaluate(() => document.querySelector(".drumsel").getBoundingClientRect()));
    await page.tap("[aria-label='Type de fût suivant']");
    check((await drumName()) === 'Tom 12"', "flèche suivante : Tom 12\"");
    check((await page.textContent(".drumsel-sub")).includes("cible 192.5 Hz"), "tom 12\" : cible lug Tune-Bot 192,5 Hz");
    await page.tap("[aria-label='Type de fût suivant']");
    await page.tap("[aria-label='Type de fût suivant']");
    check((await drumName()) === 'Grosse caisse 22"', "flèche suivante x3 : Grosse caisse 22\"");
    await page.tap("[aria-label='Type de fût suivant']");
    check((await drumName()) === 'Caisse claire 14"', "retour en boucle à la caisse claire");
    const box1 = JSON.stringify(await page.evaluate(() => document.querySelector(".drumsel").getBoundingClientRect()));
    check(box0 === box1, "le sélecteur ne bouge pas quand le nom change");
    check((await page.textContent(".ro-target")).includes("300.0"), "caisse claire retrouvée avec sa cible lug 300 Hz (mémoire par type)");
    await page.tap("[aria-label='Type de fût précédent']");
    check((await drumName()) === 'Grosse caisse 22"', "flèche précédente : grosse caisse");
    await page.tap("[aria-label='Type de fût suivant']");

    // --- Bascule frappe / résonance : chaque peau a ses cibles. ---
    await page.tap(".seg-btn:has-text('Réso')");
    await page.tap(".drumsel-more");
    for (let i = 0; i < 2; i++) await page.tap("[aria-label='Cible lug +10']");
    await page.tap(".dp-ok");
    const resoTarget = await page.textContent(".ro-target");
    await page.tap(".seg-btn:has-text('Frappe')");
    const batterTarget = await page.textContent(".ro-target");
    check(batterTarget.includes("300.0") && resoTarget !== batterTarget, `cibles séparées : frappe ${batterTarget}, réso ${resoTarget}`);
    await layout("après bascules");
    await page.screenshot({ path: path.join(OUT, "4b-selecteur.png") });

    // --- Panneau du fût et preset. ---
    await page.tap(".drumsel-more");
    check((await page.textContent(".dp-title")) === "Réglages du fût", "bouton Réglages : ouvre le panneau du fût");
    await page.tap(".pill:has-text('Tom basse')");
    check((await page.textContent(".dp-sheet")).includes('16"'), "tom basse : diamètre 16\" par défaut");
    await page.fill(".dp-save-input", "Floor 16 test");
    await page.tap(".dp-save .pill");
    check((await page.textContent(".dp-presets")).includes("Floor 16 test"), "preset enregistré");
    await page.screenshot({ path: path.join(OUT, "5-panneau.png") });
    await page.tap(".dp-ok");
    check((await drumName()).includes("Tom basse"), "fût affiché en haut après fermeture");

    // Persistance après rechargement.
    await page.reload();
    await page.waitForSelector(".mic-btn");
    check((await drumName()).includes("Tom basse 16"), "réglages conservés après rechargement");
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("drumtuner.presets.v1")));
    check(stored.length === 1 && stored[0].name === "Floor 16 test", "preset conservé après rechargement");

    // Anciennes cibles par défaut (estimations v0.1 à v0.3) : remplacées par le guide Tune-Bot.
    await page.evaluate(() =>
      localStorage.setItem("drumtuner.prefs.v1", JSON.stringify({ drum: { type: "snare", diameter: 14, lugs: 10, targetCenter: 220, targetLug: 330 }, mode: "center" })),
    );
    await page.reload();
    await page.waitForSelector(".mic-btn");
    check((await page.textContent(".ro-target")).includes("164.8"), "anciennes cibles par défaut migrées : caisse claire center 164,8 Hz");

    // Valeurs hors limites dans le stockage : bornées, rien ne casse.
    await page.evaluate(() =>
      localStorage.setItem("drumtuner.prefs.v1", JSON.stringify({ drum: { type: "zzz", diameter: 99, lugs: 2, targetCenter: -5 }, windowMs: 5000, tolerance: "nope" })),
    );
    await page.reload();
    await page.waitForSelector(".mic-btn");
    check((await page.textContent("[data-testid=drum]")) === 'Caisse claire 26"', "prefs corrompues : bornées (diamètre 26\")");

    check(errors.length === 0, `aucune erreur JS (${errors.join(" | ")})`);
  } finally {
    await browser.close();
    server.kill();
  }
  console.log(failures ? `\n${failures} échec(s)` : "\nTout est OK");
  process.exit(failures ? 1 : 0);
})();
