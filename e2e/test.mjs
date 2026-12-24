// Tests de bout en bout de Régie, en émulation tactile (tablette puis téléphone).
//
// Préparation :
//   1. lancer Régie en mode démo :   regie --demo --background --listen 127.0.0.1:8787
//   2. lancer Chrome sans fenêtre :  chrome --headless=new --remote-debugging-port=9333 about:blank
//   3. node e2e/test.mjs "http://127.0.0.1:8787/?k=<code d'accès>"
// Le mode démo repart toujours du même état : relancer Régie avant chaque passage.

import { createChecks, openPage, sleep } from "./harness.mjs";

const pageUrl = process.argv[2];
if (!pageUrl) {
  console.error("usage : node e2e/test.mjs <lien complet de Régie en mode démo>");
  process.exit(2);
}

const CAP = 28;           // longueur du bouton de fader en vue console (--cap)
const GAIN_RANGE = 72;    // de -60 à +12 dB
const page = await openPage();
const { check, section, summary } = createChecks();
const { evaluate, tap, texts, count, pressed, visible, box, api } = page;

const gains = () => texts("#strips .gain-value");
const mixerLayout = () => evaluate(`(() => {
  const mixer = document.getElementById("mixer");
  return {
    scrollable: mixer.scrollWidth - mixer.clientWidth,
    scrollLeft: Math.round(mixer.scrollLeft),
    macrosWidth: Math.round(document.getElementById("macros").getBoundingClientRect().width),
    macroColumns: getComputedStyle(document.getElementById("macro-list")).gridTemplateColumns.split(" ").length,
  };
})()`);
const hidePairing = () => evaluate(`document.getElementById("pairing").hidden = true`);

// ───────────── Tablette en paysage ─────────────
await page.device(1080, 810);
await page.theme("dark");
await page.navigate(pageUrl);
// Verrou et largeur des macros sont retenus par le navigateur : on repart de zéro.
await evaluate(`localStorage.clear()`);
await page.reload();

section("Liaison (page ouverte sur le PC)");
const pairing = await evaluate(`(async () => {
  const info = await (await fetch("/api/info")).json();
  const drawn = document.querySelector(".qr path").getAttribute("d").split("M").length - 1;
  return { links: info.links.length, expected: info.links[0].qr.join("").split("1").length - 1, drawn };
})()`);
check("un seul lien est proposé", pairing.links === 1, pairing);
check("le QR code dessiné a tous ses modules", pairing.drawn === pairing.expected && pairing.drawn > 100, pairing);
await hidePairing();

section("Console");
check("8 entrées et 8 sorties", await count("#strips .channel") === 8 && await count("#buses .channel") === 8);
check("les voies tiennent sans défilement", (await mixerLayout()).scrollable === 0, await mixerLayout());
const marks = await evaluate(`(() => {
  const fader = document.querySelector("#strips .fader").getBoundingClientRect();
  return { height: fader.height, centers: [...document.querySelectorAll(".scale-marks span")].map(mark => { const r = mark.getBoundingClientRect(); return r.y + r.height / 2 - fader.y; }) };
})()`);
check("l'échelle en dB est alignée sur la course des faders",
  Math.abs(marks.centers[0] - CAP / 2) < 1.5 && Math.abs(marks.centers[6] - (marks.height - CAP / 2)) < 1.5, marks);

section("Faders");
const fader = await box("#strips .fader", 1);
await page.touch("touchStart", fader.x, fader.y);
await page.touch("touchEnd");
await sleep(400);
check("poser le doigt ne change pas le gain", (await gains())[1] === "−6,0", await gains());
await page.drag(fader.x, fader.y, fader.x, fader.y - 56, 28);   // pas de 2 px : 6 px d'engagement puis 50 px de course
const expected = Math.round((-6 + 50 / (fader.height - CAP) * GAIN_RANGE) * 10) / 10;
const reached = Number((await gains())[1].replace("−", "-").replace("+", "").replace(",", "."));
check("un glissé vertical règle le gain au dixième de dB près", Math.abs(reached - expected) <= 0.2, { reached, expected });
const music = await box("#strips .fader", 5);
for (let i = 0; i < 2; i++) {
  await page.touch("touchStart", music.x, music.y);
  await page.touch("touchEnd");
  await sleep(90);
}
await sleep(500);
check("un double appui remet la voie à 0 dB", (await gains())[5] === "0,0", await gains());

section("Mute, solo et voie coupée");
await tap("#strips .mute");
check("le bouton Mute coupe la voie", await pressed("#strips .mute") === "true");
const muted = await evaluate(`getComputedStyle(document.querySelector('.channel[data-muted="true"] .fader-meter-level')).backgroundImage`);
check("une voie coupée perd ses couleurs", muted === "none", muted);
await tap("#strips .mute");
await tap("#strips .solo", 2);
check("un solo fait apparaître l'alerte", await visible("#solo-alert"));
await tap("#solo-alert");
await sleep(400);
check("l'alerte désactive le solo", !(await visible("#solo-alert")) && await pressed("#strips .solo", 2) === "false");

section("Panneau d'une voie");
await tap("#strips .channel-head");
check("un appui sur le nom ouvre le panneau", await evaluate(`document.getElementById("sheet").open`));
await tap("#sheet-routes .route", 6);
await tap(`#sheet [data-step="0.5"]`);
await tap(`#sheet [data-step="0.5"]`);
await sleep(500);
check("le réglage fin ajoute un demi-dB par appui", (await texts("#sheet-gain"))[0] === "+1,0 dB", await texts("#sheet-gain"));
await tap("#sheet-close");
check("l'envoi vers B2 apparaît sous le nom de la voie", (await texts("#strips .channel-routes"))[0] === "A1B1B2", await texts("#strips .channel-routes"));

section("Réglages : voies affichées et scènes");
await tap("#settings-open");
check("la version est affichée", /^Version /.test((await texts("#update-status"))[0] ?? ""), await texts("#update-status"));
for (const index of [2, 3, 10, 11, 12]) await tap("#settings-channels .visibility", index);
await page.type("#scene-name", "Jeu");
await tap("#scene-form button");
await sleep(400);
check("la scène est enregistrée", (await texts("#settings-scenes li span")).includes("Jeu"));
await tap("#settings-close");
check("les voies masquées disparaissent", await count("#strips .channel") === 6 && await count("#buses .channel") === 5);
await tap("#strips .channel-head");
const routes = await evaluate(`[...document.querySelectorAll("#sheet-routes .route")].filter(b => !b.hidden).map(b => b.querySelector("strong").textContent)`);
check("le routage ne propose plus les sorties masquées", routes.join(" ") === "A1 A2 B1 B2 B3", routes);
await tap("#sheet-close");

const savedGains = await gains();
await tap("#strips .mute", 1);
await tap("#scenes .scene");
check("le premier appui arme la scène sans rien changer",
  (await texts("#scenes .scene"))[0] === "Rappeler Jeu ?" && await pressed("#strips .mute", 1) === "true");
await tap("#scenes .scene");
await sleep(700);
check("le second appui rappelle la scène", await pressed("#strips .mute", 1) === "false" && (await gains()).join() === savedGains.join());

section("Macros, défilement et poignée");
await api("/api/visibility", { strips: [], buses: [] });
await tap("#settings-open");
await page.type("#macro-index", "3");
await page.type("#macro-label", "Micro coupé");
await evaluate(`document.getElementById("macro-kind").value = "toggle"`);
await tap("#macro-form button");
await sleep(400);
for (const [index, label] of [[7, "Jingle"], [8, "Applaudissements"], [9, "Rires"]]) await api("/api/macros/save", { index, label, toggle: false });
await sleep(400);
await tap("#settings-close");
check("les boutons macro apparaissent avec leur poignée", await count("#macro-list .macro") === 4 && await visible("#splitter"));
await tap("#macro-list .macro");
await sleep(500);
check("un bouton à deux positions s'allume", await pressed("#macro-list .macro") === "true");
await tap("#macro-list .macro");
await sleep(500);
check("puis s'éteint", await pressed("#macro-list .macro") === "false");
await tap("#macro-list .macro", 1);
check("un bouton à impulsion n'a pas d'état", await pressed("#macro-list .macro", 1) === null);

const before = await mixerLayout();
check("avec les macros, les voies défilent", before.scrollable > 0, before);
const gainsBeforeSwipe = await gains();
const swiped = await box("#strips .fader", 4);
await page.drag(swiped.x, swiped.y, swiped.x - 220, swiped.y);
check("un balayage horizontal fait défiler sans toucher aux gains",
  (await mixerLayout()).scrollLeft > 0 && (await gains()).join() === gainsBeforeSwipe.join(), await mixerLayout());
const grip = await box("#splitter");
await page.drag(grip.x, grip.y, grip.x - 150, grip.y);
const widened = await mixerLayout();
check("la poignée élargit la colonne des macros", widened.macrosWidth === before.macrosWidth + 150 && widened.macroColumns === 2, widened);
await page.reload();
await hidePairing();
check("la largeur choisie est retenue", (await mixerLayout()).macrosWidth === widened.macrosWidth, await mixerLayout());

section("Verrouillage");
await tap("#lock");
await tap("#strips .mute");
check("verrouillé, les réglages ne répondent plus", await pressed("#strips .mute") === "false" && await evaluate(`document.querySelector("main").inert`));
await tap("#lock");
check("un appui court ne déverrouille pas", await pressed("#lock") === "true");
await page.hold("#lock", 1100);
check("un appui maintenu déverrouille", await pressed("#lock") === "false" && !(await evaluate(`document.querySelector("main").inert`)));

section("Reprise au réveil");
const wake = state => evaluate(`Object.defineProperty(document, "visibilityState", { value: "${state}", configurable: true }); document.dispatchEvent(new Event("visibilitychange")); document.body.dataset.stale`);
await wake("hidden");
await sleep(600);
check("au réveil, l'affichage est d'abord tenu pour périmé", await wake("visible") === "true");
await sleep(900);
check("puis il se remet à jour tout seul", await evaluate(`document.body.dataset.stale`) === "false");

section("Moteur audio");
await tap("#settings-open");
await tap("#engine-restart");
check("le redémarrage demande confirmation", (await texts("#engine-restart"))[0] === "Couper le son un instant ?");
await tap("#engine-restart");
await sleep(400);
check("puis il est envoyé", (await texts("#toast"))[0] === "Redémarrage du moteur audio demandé");
await tap("#settings-close");

// ───────────── Téléphone à la verticale ─────────────
await page.device(390, 844);
await page.reload();
await hidePairing();

section("Téléphone");
check("la page ne déborde pas en largeur", await evaluate(`document.documentElement.scrollWidth - window.innerWidth`) === 0);
check("trois onglets, sans poignée", (await texts(".tabs button:not([hidden])")).join(" ") === "Entrées Sorties Macros" && !(await visible("#splitter")));
await tap("#tab-macros");
check("l'onglet Macros remplace les entrées", await visible("#macros") && !(await visible("#strips")));
await tap("#tab-buses");
check("l'onglet Sorties affiche les 8 sorties", await visible("#buses") && await count("#buses .channel") === 8);

section("Erreurs JavaScript");
check("aucune erreur dans la page", page.errors.length === 0, page.errors);

const exitCode = summary();
await page.close();
process.exit(exitCode);
