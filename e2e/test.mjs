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

section("Accueil");
const settingsTab = () => evaluate(`document.querySelector('#settings [role="tab"][aria-selected="true"]').dataset.settingsTab`);
const settingsOpen = () => evaluate(`document.getElementById("settings").open`);
check("une installation vierge affiche le message d'accueil", await visible("#welcome"));
await tap("#welcome-help");
await sleep(300);
check("« Voir les gestes » ouvre l'aide des réglages", await settingsOpen() && await settingsTab() === "help" && await visible(".gestures"));
check("une seule rubrique est affichée à la fois", await count("#settings [data-settings-panel]:not([hidden])") === 1);
await tap("#settings-close");
check("le message d'accueil se referme", !(await visible("#welcome")));
await page.reload();
await hidePairing();
check("et ne revient pas sur cet appareil", !(await visible("#welcome")));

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

section("Confort des faders");
const toNumber = text => Number(text.replace("−", "-").replace("+", "").replace(",", "."));
const comfort = await box("#strips .fader", 3);           // IN 4, à 0 dB
await page.drag(comfort.x, comfort.y, comfort.x, comfort.y - 9, 9);     // 3 px utiles : +0,6 dB brut
check("près de 0 dB, l'aimant retient le fader", (await gains())[3] === "0,0", await gains());
await page.drag(comfort.x, comfort.y, comfort.x, comfort.y - 16, 16);   // 10 px utiles : +1,9 dB
const afterMagnet = toNumber((await gains())[3]);
check("au-delà, le fader repart", afterMagnet > 1.2 && afterMagnet < 2.6, afterMagnet);

// Réglage fin : le doigt monte franchement de 30 px (le navigateur reconnaît alors un
// réglage, pas un défilement), s'écarte de 90 px sur le côté, puis monte encore de 50 px.
const fineStart = await box("#strips .fader", 3);
await page.touch("touchStart", fineStart.x, fineStart.y);
for (let d = 2; d <= 30; d += 2) { await page.touch("touchMove", fineStart.x, fineStart.y - d); await sleep(8); }
for (let d = 10; d <= 90; d += 10) { await page.touch("touchMove", fineStart.x + d, fineStart.y - 30); await sleep(8); }
await sleep(150);
const beforeFine = toNumber((await gains())[3]);
for (let d = 2; d <= 50; d += 2) { await page.touch("touchMove", fineStart.x + 90, fineStart.y - 30 - d); await sleep(8); }
const during = await evaluate(`(() => {
  const channel = document.querySelectorAll("#strips .channel")[3];
  return { fine: channel.dataset.fine, shown: getComputedStyle(channel.querySelector(".channel-head"), "::after").content, gain: channel.querySelector(".channel-head").dataset.gain };
})()`);
await page.touch("touchEnd");
await sleep(400);
const fineDelta = toNumber((await gains())[3]) - beforeFine;
const coarseDelta = 50 / (fineStart.height - CAP) * GAIN_RANGE;
check("doigt écarté, le fader va cinq fois moins vite", Math.abs(fineDelta - coarseDelta / 5) < 0.4, { fineDelta, coarseDelta });
check("le mode fin est signalé pendant le geste", during.fine === "true", during);
check("la valeur s'affiche en grand à la place du nom", during.shown === `"${during.gain}"`, during);

section("Couleurs");
await tap("#strips .channel-head");
await tap("#sheet-swatches .swatch", 1);                  // rouge
await sleep(400);
const colored = await evaluate(`(() => {
  const channel = document.querySelector("#strips .channel");
  return { color: channel.dataset.color, fill: getComputedStyle(channel.querySelector(".fader-fill")).backgroundColor, pressed: document.querySelectorAll("#sheet-swatches .swatch")[1].getAttribute("aria-pressed") };
})()`);
check("la voie prend la couleur choisie", colored.color === "red" && colored.fill.includes("229, 72, 77") && colored.pressed === "true", colored);
// Couleur libre : on rejoue ce que fait le sélecteur de l'appareil quand on y choisit une teinte.
await page.fill("#sheet-swatches input[type=color]", "#12ab9f");
await sleep(700);
const custom = await evaluate(`(() => {
  const channel = document.querySelector("#strips .channel");
  const swatch = document.querySelector("#sheet-swatches .swatch-custom");
  return {
    color: channel.dataset.color,
    fill: getComputedStyle(channel.querySelector(".fader-fill")).backgroundColor,
    selected: swatch.dataset.selected,
    swatch: getComputedStyle(swatch).backgroundColor,
    presets: document.querySelectorAll('#sheet-swatches button[aria-pressed="true"]').length,
  };
})()`);
check("une couleur libre s'applique à la voie",
  custom.color === "custom" && custom.fill.includes("18, 171, 159") && custom.selected === "true" && custom.swatch === "rgb(18, 171, 159)" && custom.presets === 0, custom);
await tap("#sheet-swatches .swatch", 1);
await sleep(500);
check("revenir à la palette efface la couleur libre",
  await evaluate(`document.querySelector("#strips .channel").dataset.color + "|" + document.querySelector("#strips .channel").style.getPropertyValue("--channel-rgb") + "|" + document.querySelector("#sheet-swatches .swatch-custom").dataset.selected`) === "red||false");
await tap("#sheet-close");

section("Routage par liens");
// Les liens directs : envois et retours d'effet ont leur section plus bas.
const linkCount = () => count('#patch-board .patch-link[data-kind="route"]');
const sends = await count("#strips .channel-routes span:not(.is-none)");
await tap("#patch-toggle");
await sleep(400);
check("la vue de routage remplace la console", await visible("#patch") && !(await visible("#mixer")));
check("un lien par envoi", await linkCount() === sends, { links: await linkCount(), sends });
const source = await box('#patch-board .patch-pad[data-bank="strips"]', 1);   // Guitare
const destination = await box('#patch-board .patch-pad[data-bank="buses"]', 7);   // B3
await page.drag(source.x, source.y, destination.x, destination.y, 20);
check("tirer d'une entrée vers une sortie crée le lien", await linkCount() === sends + 1, await linkCount());
await page.drag(source.x, source.y, destination.x, destination.y, 20);
check("refaire le même glissé retire le lien", await linkCount() === sends, await linkCount());
check("le retrait est annoncé", (await texts("#toast"))[0] === "Guitare → B3 : lien retiré", await texts("#toast"));
// Dans l'autre sens, de la sortie vers l'entrée, le geste vaut pareil.
await page.drag(destination.x, destination.y, source.x, source.y, 20);
check("le glissé inverse recrée le lien", await linkCount() === sends + 1, await linkCount());
await tap('#patch-board .patch-pad[data-bank="strips"]', 1);
check("un appui sur une pastille met ses liens en avant",
  await count('#patch-board .patch-link[data-kind="route"][data-dim="true"]') === sends + 1 - 2 && await count('#patch-board .patch-link[data-kind="route"][data-dim="false"]') === 2);
await tap('#patch-board .patch-pad[data-bank="strips"]', 1);
// On touche le lien Guitare → B3 pour le retirer, près de la sortie : au milieu, il passe
// derrière les effets.
const middle = await evaluate(`(() => {
  const board = document.getElementById("patch-board").getBoundingClientRect();
  const target = document.querySelectorAll('#patch-board .patch-pad[data-bank="buses"]')[7].getBoundingClientRect();
  const hit = [...document.querySelectorAll("#patch-board .patch-link-hit")].find(path => {
    const end = path.getPointAtLength(path.getTotalLength());
    const start = path.getPointAtLength(0);
    return Math.abs(end.y + board.top - (target.top + target.height / 2)) < 2 && Math.abs(start.y + board.top - ${source.y}) < 2;
  });
  const point = hit.getPointAtLength(hit.getTotalLength() * 0.85);
  return { x: point.x + board.left, y: point.y + board.top };
})()`);
await page.touch("touchStart", middle.x, middle.y);
await page.touch("touchEnd");
await sleep(500);
check("toucher un lien le retire", await linkCount() === sends, await linkCount());

section("Effets dans le routage");
const kindCount = (kind, more = "") => count(`#patch-board .patch-link[data-kind="${kind}"]${more}`);
const stripPad = index => box('#patch-board .patch-pad[data-bank="strips"]', index);
const busPad = index => box('#patch-board .patch-pad[data-bank="buses"]', index);
const effectCard = index => box("#patch-board .patch-effect", index);
const dragBetween = async (from, to) => { await page.drag(from.x, from.y, to.x, to.y, 20); await sleep(300); };
const effectSheetOpen = () => evaluate(`document.getElementById("effect-sheet").open`);
check("les quatre effets de Potato sont au milieu", await evaluate(`[...document.querySelectorAll("#patch-board .patch-effect")].map(card => card.dataset.effect).join()`) === "reverb,delay,fx1,fx2");
check("les effets sont entre les entrées et les sorties", (await stripPad(0)).x < (await effectCard(0)).x && (await effectCard(0)).x < (await busPad(0)).x);
check("la baie prend toute la hauteur", await evaluate(`(() => {
  const bottom = selector => [...document.querySelectorAll(selector)].at(-1).getBoundingClientRect().bottom;
  return Math.abs(bottom(".patch-frame") - document.querySelector("main").getBoundingClientRect().bottom) < 24 && bottom(".patch-frame") - bottom("#patch-board .patch-pad") < 24;
})()`));
const sendsBefore = await kindCount("send");
const returnsBefore = await kindCount("return");
check("les envois et les retours déjà réglés ont leur lien", sendsBefore === 3 && returnsBefore === 3, { sendsBefore, returnsBefore });
await dragBetween(await stripPad(2), await effectCard(1));
check("tirer d'une entrée vers un effet crée l'envoi", await kindCount("send") === sendsBefore + 1, await kindCount("send"));
check("l'envoi est annoncé", (await texts("#toast"))[0].endsWith("→ Délai : lien créé"), await texts("#toast"));
await dragBetween(await effectCard(1), await busPad(6));
check("tirer de l'effet vers une sortie crée le retour", await kindCount("return") === returnsBefore + 1, await kindCount("return"));
check("le retour est annoncé", (await texts("#toast"))[0] === "Délai → B2 : lien créé", await texts("#toast"));
await sleep(700);
check("le serveur garde l'envoi et le retour", await kindCount("send") === sendsBefore + 1 && await kindCount("return") === returnsBefore + 1);
check("le délai est arrêté : ses liens sont en pointillé", await kindCount("send", '[data-muted="true"]') === 2 && await kindCount("return", '[data-muted="true"]') === 2);
await tap('#patch-board .patch-pad[data-bank="strips"]', 1);
check("une entrée mise en avant éclaire ses envois et les retours de ses effets",
  await kindCount("send", '[data-dim="false"]') === 2 && await kindCount("return", '[data-dim="false"]') === returnsBefore + 1,
  { sends: await kindCount("send", '[data-dim="false"]'), returns: await kindCount("return", '[data-dim="false"]') });
await tap('#patch-board .patch-pad[data-bank="strips"]', 1);
await dragBetween(await busPad(6), await effectCard(1));
check("refaire le glissé, même à l'envers, retire le retour", await kindCount("return") === returnsBefore, await kindCount("return"));
await dragBetween(await stripPad(2), await effectCard(1));
check("refaire le glissé retire l'envoi", await kindCount("send") === sendsBefore, await kindCount("send"));
await dragBetween(await stripPad(5), await effectCard(0));
check("une entrée virtuelle ne s'envoie pas vers un effet", await kindCount("send") === sendsBefore && (await texts("#toast"))[0] === "Seules les entrées matérielles s'envoient vers un effet", await texts("#toast"));

await tap("#patch-board .patch-effect", 0);
await sleep(300);
check("un appui sur un effet ouvre son panneau", await effectSheetOpen() && (await texts("#effect-title"))[0] === "Réverbération");
check("un niveau par entrée matérielle et par sortie", await count('#effect-sheet .effect-level[data-side="send"]') === 5 && await count('#effect-sheet .effect-level[data-side="return"]') === 8);
const inFour = '#effect-sheet .effect-level[data-side="send"][data-index="3"]';
await page.fill(`${inFour} input`, "7");
await sleep(700);
check("monter un niveau crée le lien", await kindCount("send") === sendsBefore + 1 && (await texts(`${inFour} output`))[0] === "7,0", await texts(`${inFour} output`));
await page.fill(`${inFour} input`, "0");
await sleep(700);
check("le ramener à zéro le retire", await kindCount("send") === sendsBefore, await kindCount("send"));
check("la réverbération est allumée", await pressed("#effect-on") === "true" && await kindCount("send", '[data-muted="true"]') === 1);
await tap("#effect-on");
await sleep(700);
check("l'interrupteur arrête l'effet", await pressed("#effect-on") === "false" && await kindCount("send", '[data-muted="true"]') === sendsBefore
  && await evaluate(`document.querySelector('#patch-board .patch-effect[data-effect="reverb"]').dataset.stopped`) === "true");
await tap("#effect-on");
await sleep(700);
check("et le rallume", await pressed("#effect-on") === "true" && await kindCount("send", '[data-muted="true"]') === 1);
await tap("#effect-close");
check("le panneau se referme", !(await effectSheetOpen()));
// La dernière carte est sous la fenêtre qui s'ouvre : le même appui ne doit pas la refermer.
await tap("#patch-board .patch-effect", 3);
await sleep(300);
check("le panneau reste ouvert quand l'appui tombe à côté de la fenêtre", await effectSheetOpen() && (await texts("#effect-title"))[0] === "FX 2");
await page.touch("touchStart", 6, 400);
await page.touch("touchEnd");
await sleep(400);
check("un appui en dehors de la fenêtre la ferme", !(await effectSheetOpen()));
await tap("#patch-board .patch-effect", 2);
await sleep(300);
check("un effet externe n'a pas d'interrupteur", await effectSheetOpen() && (await texts("#effect-title"))[0] === "FX 1" && await count("#effect-on") === 0);
await tap("#effect-close");
await tap("#patch-toggle");
check("on revient à la console", await visible("#mixer") && !(await visible("#patch")));

section("Réorganisation des voies");
await tap("#settings-open");
await tap("#reorder-start");
check("le mode réorganisation s'ouvre", await visible("#reorder-bar") && !(await evaluate(`document.getElementById("settings").open`)));
const moved = await box("#strips .channel", 0);
await page.drag(moved.x, moved.y, moved.x + moved.width * 2.4, moved.y, 24);
const reordered = (await texts("#strips .channel-title")).slice(0, 3);
check("glisser une voie la déplace", reordered.join(" ") === "Guitare IN 3 Micro", reordered);
await tap("#reorder-done");
await page.reload();
await hidePairing();
check("l'ordre est retenu", (await texts("#strips .channel-title")).slice(0, 3).join(" ") === "Guitare IN 3 Micro");
await api("/api/order", { target: "strip", order: [] });
await sleep(500);
check("l'ordre de Voicemeeter revient à la demande", (await texts("#strips .channel-title"))[0] === "Micro");

section("Réglages : voies affichées et scènes");
await tap("#settings-open");
check("les réglages s'ouvrent sur les voies, en cinq rubriques",
  await settingsTab() === "channels" && (await texts("#settings [role='tab']")).join(" ") === "Voies Scènes Macros Aide Régie");
for (const index of [2, 3, 10, 11, 12]) await tap("#settings-channels .visibility", index);
const settingsHeight = async () => Math.round((await box("#settings")).height);
const heightOnChannels = await settingsHeight();
await tap("#settings [data-settings-tab='scenes']");
check("la fenêtre garde sa taille d'une rubrique à l'autre", await settingsHeight() === heightOnChannels, { before: heightOnChannels, after: await settingsHeight() });
check("sans scène, la rubrique le dit", await visible("#settings-scenes-empty"));
await page.type("#scene-name", "Jeu");
await tap("#scene-form button");
await sleep(400);
check("la scène est enregistrée", (await texts("#settings-scenes li span")).includes("Jeu") && !(await visible("#settings-scenes-empty")));
check("la confirmation s'affiche par-dessus la fenêtre",
  (await texts("#toast"))[0] === "Scène « Jeu » enregistrée" && await visible("#toast") && await evaluate(`document.getElementById("toast").parentElement.id`) === "settings",
  await texts("#toast"));
await tap("#settings [data-settings-tab='app']");
check("la version est affichée", /^Version /.test((await texts("#update-status"))[0] ?? ""), await texts("#update-status"));
await tap("#settings-close");
check("le message ne reste pas dans la fenêtre fermée", await evaluate(`document.getElementById("toast").closest("dialog") === null`));
await tap("#settings-open");
check("les réglages rouvrent sur la dernière rubrique", await settingsTab() === "app");

section("Clavier virtuel");
// Chrome sans fenêtre n'a pas de clavier : on rejoue ce qu'il fait à la zone visible.
const keyboard = height => evaluate(`(() => {
  if (${height}) Object.defineProperty(visualViewport, "height", { value: ${height}, configurable: true });
  else delete visualViewport.height;
  visualViewport.dispatchEvent(new Event("resize"));
  const sheet = document.getElementById("settings").getBoundingClientRect();
  return { open: document.body.dataset.keyboard, bottom: Math.round(sheet.bottom), top: Math.round(sheet.top), scrollY: window.scrollY };
})()`);
await tap("#settings [data-settings-tab='scenes']");
const raised = await keyboard(430);
check("clavier ouvert, la fenêtre tient dans la zone restée visible", raised.open === "true" && raised.top >= 0 && raised.bottom <= 430, raised);
const lowered = await keyboard(0);
check("clavier fermé, elle reprend sa place", lowered.open === "false" && lowered.bottom > 430, lowered);
check("la page elle-même ne peut pas défiler", await evaluate(`(window.scrollTo(0, 300), document.scrollingElement.scrollTop = 300, window.scrollY)`) === 0);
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
await tap("#settings [data-settings-tab='macros']");
check("sans bouton, la rubrique le dit", await visible("#settings-macros-empty") && !(await visible("#macro-form")));
await tap("#macro-add");
check("« Ajouter un bouton » ouvre l'éditeur à la place de la liste", await visible("#macro-form") && !(await visible("#macro-browser")));
await page.type("#macro-index", "3");
await page.type("#macro-label", "Micro coupé");
await page.fill("#macro-kind", "toggle");
await tap("#macro-icons button");                 // 🎤
await tap("#macro-swatches .swatch", 1);          // rouge
await tap("#macro-wide");
const preview = await evaluate(`(() => {
  const button = document.querySelector("#macro-preview .macro");
  return [button.querySelector(".macro-label").textContent, button.querySelector(".macro-icon").textContent, button.dataset.color, button.dataset.mode, button.dataset.wide].join("|");
})()`);
check("l'aperçu suit la saisie", preview === "Micro coupé|🎤|red|toggle|true", preview);
await tap("#macro-test");
await sleep(300);
check("« Tester » envoie un appui au numéro saisi", (await texts("#toast"))[0] === "Appui envoyé au bouton n° 3", await texts("#toast"));
await tap("#macro-submit");
await sleep(400);
check("le bouton est ajouté et la liste revient",
  (await texts("#toast"))[0] === "Bouton « Micro coupé » ajouté" && await visible("#macro-browser") && !(await visible("#macro-form"))
  && (await texts("#settings-macros li small"))[0] === "N° 3 · deux positions", await texts("#settings-macros li small"));
for (const macro of [
  { index: 7, label: "Jingle", mode: "pulse", color: "#1d3557" },
  { index: 8, label: "Applaudissements", mode: "pulse", group: "Sons", confirm: true },
  { index: 9, label: "Rires", mode: "pulse", group: "Sons" },
]) await api("/api/macros/save", macro);
await sleep(400);
await tap("#settings-close");
check("les boutons macro apparaissent avec leur poignée", await count("#macro-list .macro") === 4 && await visible("#splitter"));
check("un groupe a son intertitre, après les boutons sans groupe",
  (await texts("#macro-list > *")).join("|") === "🎤Micro coupé|Jingle|Sons|Applaudissements|Rires", await texts("#macro-list > *"));
const inks = await evaluate(`[...document.querySelectorAll("#macro-list .macro")].slice(0, 2).map(button => button.dataset.ink + " " + getComputedStyle(button).color + " sur " + getComputedStyle(button).backgroundColor)`);
check("le texte s'adapte à la couleur : sombre sur le rouge, blanc sur le bleu nuit",
  inks[0] === "dark rgb(16, 20, 26) sur rgb(229, 72, 77)" && inks[1] === "light rgb(255, 255, 255) sur rgb(29, 53, 87)", inks);
await tap("#macro-list .macro");
await sleep(500);
check("un bouton à deux positions s'allume", await pressed("#macro-list .macro") === "true");
await tap("#macro-list .macro");
await sleep(500);
check("puis s'éteint", await pressed("#macro-list .macro") === "false");
await tap("#macro-list .macro", 1);
check("un bouton à impulsion n'a pas d'état", await pressed("#macro-list .macro", 1) === null);
const armed = () => evaluate(`(() => { const b = document.querySelectorAll("#macro-list .macro")[2]; return [b.dataset.armed, b.dataset.flash ?? "false", b.querySelector(".macro-label").textContent].join("|"); })()`);
await tap("#macro-list .macro", 2);
check("un bouton à confirmation s'arme au premier appui, sans agir", await armed() === "true|false|Confirmer ?", await armed());
// L'éclair d'un bouton à impulsion ne dure qu'un quart de seconde : on note son passage.
await evaluate(`(() => {
  const button = document.querySelectorAll("#macro-list .macro")[2];
  window.flashed = false;
  new MutationObserver(() => { if (button.dataset.flash === "true") window.flashed = true; }).observe(button, { attributes: true });
})()`);
await tap("#macro-list .macro", 2);
check("et agit au second", await evaluate(`window.flashed`) === true && (await armed()).startsWith("false|") && (await armed()).endsWith("|Applaudissements"), await armed());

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

section("Bouton maintenu, modification et ordre");
await api("/api/macros/save", { index: 10, label: "Toux", mode: "hold" });
await sleep(500);
const cough = await box("#macro-list .macro", 2);
const coughState = () => evaluate(`(() => { const b = document.querySelectorAll("#macro-list .macro")[2]; return b.dataset.held + "|" + b.getAttribute("aria-pressed"); })()`);
await page.touch("touchStart", cough.x, cough.y);
await sleep(500);
check("un bouton maintenu s'active tant que le doigt est posé", await coughState() === "true|true", await coughState());
await sleep(1800);
check("et le reste au-delà du délai de sécurité du PC", await coughState() === "true|true", await coughState());
await page.touch("touchEnd");
await sleep(500);
check("il se relâche quand le doigt se lève", await coughState() === "false|false", await coughState());

await tap("#settings-open");
await tap("#settings [data-settings-tab='macros']");
await tap("#settings-macros [data-action='edit']", 1);
check("« Modifier » ouvre l'éditeur prérempli",
  (await texts("#macro-editor-title"))[0] === "Modifier « Jingle »" && await evaluate(`document.getElementById("macro-index").value + "|" + document.getElementById("macro-label").value + "|" + document.getElementById("macro-submit").textContent`) === "7|Jingle|Enregistrer");
await page.fill("#macro-label", "Générique");
await tap("#macro-submit");
await sleep(500);
check("le bouton modifié garde sa place et sa couleur",
  (await texts("#toast"))[0] === "Bouton « Générique » modifié" && (await texts("#macro-list .macro-label")).join("|") === "Micro coupé|Générique|Toux|Applaudissements|Rires"
  && await evaluate(`getComputedStyle(document.querySelectorAll("#macro-list .macro")[1]).backgroundColor`) === "rgb(29, 53, 87)", await texts("#macro-list .macro-label"));
const firstGrip = await box("#settings-macros .grip", 0);
const secondRow = await box("#settings-macros li", 1);
// La ligne tirée prend la place de celle qu'elle recouvre le plus : on la dépose sur la deuxième.
await page.drag(firstGrip.x, firstGrip.y, firstGrip.x, secondRow.y + 6, 16);
await sleep(500);
check("glisser une ligne par sa poignée change l'ordre des boutons",
  (await texts("#settings-macros li strong")).slice(0, 2).join("|") === "Générique|Micro coupé" && (await texts("#macro-list .macro-label")).slice(0, 2).join("|") === "Générique|Micro coupé",
  await texts("#macro-list .macro-label"));
await tap("#settings-macros [data-action='delete']", 4);   // Toux, dernier déclaré
await sleep(400);
check("supprimer retire le bouton", (await texts("#macro-list .macro-label")).join("|") === "Générique|Micro coupé|Applaudissements|Rires", await texts("#macro-list .macro-label"));
await tap("#settings-close");

section("Actions de Régie et détection du numéro");
const tapMacro = async label => tap("#macro-list .macro", (await texts("#macro-list .macro-label")).indexOf(label));
const macroPressed = async label => pressed("#macro-list .macro", (await texts("#macro-list .macro-label")).indexOf(label));
const chooseAction = kind => page.fill("#macro-action", kind);
await tap("#settings-open");
await tap("#settings [data-settings-tab='macros']");
await tap("#macro-add");
await page.type("#macro-label", "Silence");
await chooseAction("mute");
const shownFields = () => evaluate(`[...document.querySelectorAll("#macro-form [data-action-fields]")].filter(f => !f.hidden).map(f => f.dataset.actionFields).join("|")`);
check("l'éditeur ne montre que les champs de l'action choisie", await shownFields() === "mute gain", await shownFields());
await tap("#macro-submit");
await sleep(300);
check("une action sur les voies exige au moins une voie", (await texts("#toast"))[0] === "Choisis au moins une voie" && await visible("#macro-form"), await texts("#toast"));
await tap("#macro-channels .visibility", 0);
await tap("#macro-channels .visibility", 1);
await page.type("#macro-group", "Régie");
await tap("#macro-submit");
await sleep(400);
check("le bouton d'action est décrit dans la liste", (await texts("#settings-macros li small")).at(-1) === "Coupe 2 voies · Régie", await texts("#settings-macros li small"));
await api("/api/macros/save", { label: "Rappel Jeu", kind: "scene", scene: "Jeu", group: "Régie" });
await api("/api/macros/save", { label: "Fond", kind: "gain", gain: -30, channels: [{ target: "strip", index: 5 }], group: "Régie" });
await sleep(400);
check("scène et niveau aussi", (await texts("#settings-macros li small")).slice(-2).join("|") === "Rappelle la scène « Jeu » · Régie|Met 1 voie à −30,0 dB · Régie", await texts("#settings-macros li small"));
await tap("#settings-macros [data-action='edit']", 6);   // Fond, dernier déclaré
check("l'éditeur rouvre une action avec ses réglages",
  await shownFields() === "mute gain|gain" && await evaluate(`document.getElementById("macro-gain").value + "|" + document.querySelectorAll('#macro-channels .visibility[aria-pressed="true"]').length`) === "-30|1");
await tap("#macro-cancel");
await tap("#settings-close");

const mutes = async () => [await pressed("#strips .mute", 0), await pressed("#strips .mute", 1), await pressed("#strips .mute", 2)].join("|");
await tapMacro("Silence");
await sleep(600);
check("le bouton de coupure coupe ses voies d'un coup et s'allume", await mutes() === "true|true|false" && await macroPressed("Silence") === "true", await mutes());
await tap("#strips .mute", 1);
await sleep(600);
check("il s'éteint dès qu'une de ses voies est rétablie à la main", await macroPressed("Silence") === "false" && await mutes() === "true|false|false", await mutes());
await tap("#strips .mute", 0);
await sleep(400);
await tapMacro("Fond");
await sleep(600);
check("le bouton de niveau règle sa voie", (await gains())[5].includes("30,0"), await gains());
await tapMacro("Rappel Jeu");
await sleep(700);
check("le bouton de scène la rappelle", !(await gains())[5].includes("30,0") && await mutes() === "false|false|false", await gains());

await tap("#settings-open");
await tap("#settings [data-settings-tab='macros']");
await tap("#macro-add");
await tap("#macro-learn");
check("« Détecter » attend un appui dans MacroButtons",
  await evaluate(`document.getElementById("macro-learn").disabled + "|" + document.getElementById("macro-learn").textContent`) === "true|Appuie dans MacroButtons…");
await api("/api/macros/test", { index: 12 });   // tient lieu d'appui dans MacroButtons
await sleep(700);
check("et remplit le numéro du bouton actionné",
  await evaluate(`document.getElementById("macro-index").value + "|" + document.getElementById("macro-learn").disabled`) === "12|false" && (await texts("#toast"))[0] === "Bouton n° 12 détecté", await texts("#toast"));
await tap("#macro-cancel");
await tap("#settings-close");

section("Pavé de boutons");
const padLayout = () => evaluate(`(() => {
  const list = document.getElementById("macro-list");
  const wide = [...list.querySelectorAll(".macro")].find(button => button.dataset.wide === "true").getBoundingClientRect();
  const normal = [...list.querySelectorAll(".macro")].find(button => button.dataset.wide !== "true").getBoundingClientRect();
  const cells = [...list.querySelectorAll(".macro-cell")].map(cell => cell.getBoundingClientRect());
  const overlap = cells.some((a, i) => cells.some((b, j) => j > i && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1));
  return { view: document.body.dataset.view, cells: cells.length, overlap, ratio: Math.round(wide.width / normal.width * 10) / 10, height: Math.round(normal.height), width: Math.round(list.getBoundingClientRect().width) };
})()`);
// Place à l'écran d'un bouton du pavé, par son rang dans la liste.
const padCell = nth => evaluate(`(() => {
  const r = document.querySelectorAll("#macro-list .macro-cell")[${nth}].getBoundingClientRect();
  return { left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height), x: r.left + r.width / 2, y: r.top + r.height / 2 };
})()`);
const arranging = () => evaluate(`document.querySelector(".macro-pad").dataset.arranging`);
await tap("#pad-toggle");
await sleep(300);
const pad = await padLayout();
check("le pavé met les boutons en plein écran, sur une grille",
  pad.view === "pad" && !(await visible("#mixer")) && pad.cells >= 4 && !pad.overlap && pad.height >= 112 && pad.width > 1000, pad);
check("un bouton double largeur occupe deux cases", pad.ratio > 2 && pad.ratio < 2.2, pad);
await tap("#macro-list .macro", 1);
await sleep(500);
check("les boutons du pavé agissent", await pressed("#macro-list .macro", 1) === "true");
await tap("#macro-list .macro", 1);

section("Rangement du pavé");
const padBefore = await padCell(1);
const padNeighbour = await padCell(0);
await tap("#pad-arrange");
check("« Organiser » ouvre le rangement, avec son quadrillage", await arranging() === "true" && await count("#macro-list .macro-grid-cells") === 1);
await tap("#macro-list .macro", 1);
await sleep(400);
check("pendant le rangement, un bouton n'agit pas", await pressed("#macro-list .macro", 1) !== "true");
// Le deuxième bouton descend dans une zone libre du pavé.
await page.drag(padBefore.x, padBefore.y, padBefore.x + 320, padBefore.y + 380, 20);
const padMoved = await padCell(1);
check("un bouton se pose où on le lâche", padMoved.left > padBefore.left + 250 && padMoved.top > padBefore.top + 300 && padMoved.width === padBefore.width, { padBefore, padMoved });
check("sans déranger ses voisins", JSON.stringify(await padCell(0)) === JSON.stringify(padNeighbour) && !(await padLayout()).overlap);
// Tiré par son coin, il s'agrandit.
await page.drag(padMoved.left + padMoved.width - 8, padMoved.top + padMoved.height - 8, padMoved.left + padMoved.width + 160, padMoved.top + padMoved.height + 54, 20);
const padGrown = await padCell(1);
check("un bouton s'agrandit par son coin", padGrown.width > padMoved.width + 120 && padGrown.height > padMoved.height + 40 && padGrown.left === padMoved.left && padGrown.top === padMoved.top, { padMoved, padGrown });
// Lâché sur un autre bouton, il ne prend pas sa place.
await page.drag(padNeighbour.x, padNeighbour.y, padGrown.x, padGrown.y, 20);
check("deux boutons ne se chevauchent jamais", !(await padLayout()).overlap, await padCell(0));
await tap("#pad-arrange-done");
check("« Terminé » referme le rangement", await arranging() === "false" && await count("#macro-list .macro-grid-cells") === 0);
await tap("#macro-list .macro", 1);
await sleep(500);
check("et les boutons agissent de nouveau", await pressed("#macro-list .macro", 1) === "true");
await tap("#macro-list .macro", 1);
await page.reload();
await hidePairing();
await sleep(400);
check("le pavé est retenu d'une ouverture à l'autre", (await padLayout()).view === "pad" && await pressed("#pad-toggle") === "true");
check("le rangement aussi : il est enregistré sur le PC", JSON.stringify(await padCell(1)) === JSON.stringify(padGrown), await padCell(1));
await tap("#pad-arrange");
await tap("#pad-auto");
check("le rangement automatique demande confirmation", (await texts("#pad-auto"))[0] === "Tout ranger ?" && JSON.stringify(await padCell(1)) === JSON.stringify(padGrown));
await tap("#pad-auto");
await sleep(600);
check("puis remet chaque bouton à sa place d'origine", JSON.stringify(await padCell(1)) === JSON.stringify(padBefore), await padCell(1));
await tap("#pad-arrange-done");
await tap("#patch-toggle");
check("le routage prend la place du pavé", await visible("#patch") && await pressed("#pad-toggle") === "false" && await evaluate(`document.body.dataset.view`) === "patch");
await tap("#patch-toggle");
check("puis on revient à la console", await visible("#mixer") && await evaluate(`document.body.dataset.view`) === "console");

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
await tap("#settings [data-settings-tab='app']");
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
await tap("#settings-open");
await sleep(300);
const phoneSettings = await evaluate(`(() => {
  const sheet = document.getElementById("settings").getBoundingClientRect();
  const tabs = [...document.querySelectorAll("#settings [role='tab']")].map(tab => tab.scrollWidth - tab.clientWidth);
  return { top: Math.round(sheet.top), bottom: Math.round(sheet.bottom), width: Math.round(sheet.width), clipped: tabs.filter(extra => extra > 0).length };
})()`);
check("les réglages tiennent sur le téléphone, rubriques lisibles",
  phoneSettings.top >= 0 && phoneSettings.bottom === 844 && phoneSettings.width === 390 && phoneSettings.clipped === 0, phoneSettings);
await tap("#settings-close");
await tap("#patch-toggle");
await sleep(400);
const phonePatch = await evaluate(`(() => {
  const rect = selector => [...document.querySelectorAll(selector)].at(-1).getBoundingClientRect();
  const titles = [...document.querySelectorAll("#patch-board .patch-effect .patch-pad-title")];
  return {
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    gap: Math.round(window.innerHeight - rect("#patch-board .patch-pad").bottom),
    clipped: titles.filter(title => title.scrollWidth > title.clientWidth).length,
    columns: new Set([...document.querySelectorAll("#patch-board .react-flow__node")].map(node => Math.round(node.getBoundingClientRect().left))).size,
  };
})()`);
check("la vue des liens tient sur le téléphone, en trois colonnes et sur toute la hauteur",
  phonePatch.overflow === 0 && phonePatch.gap < 40 && phonePatch.clipped === 0 && phonePatch.columns === 3, phonePatch);
// Le panneau s'ouvre sous le doigt : l'appui qui l'ouvre ne doit toucher à aucun de ses curseurs.
await tap("#patch-board .patch-effect", 0);
await sleep(300);
const phoneLevels = await texts('#effect-sheet .effect-level[data-side="send"] output');
check("ouvrir le panneau d'un effet ne change aucun niveau", await evaluate(`document.getElementById("effect-sheet").open`) && phoneLevels.join(" ") === "4,0 6,0 0,0 0,0 0,0", phoneLevels);
const phoneSheet = await evaluate(`(() => {
  const sheet = document.getElementById("effect-sheet").getBoundingClientRect();
  const values = [...document.querySelectorAll("#effect-sheet .effect-level output")].map(output => output.getBoundingClientRect().right);
  return { bottom: Math.round(sheet.bottom), width: Math.round(sheet.width), right: Math.round(Math.max(...values)) };
})()`);
check("le panneau tient sur le téléphone", phoneSheet.bottom === 844 && phoneSheet.width === 390 && phoneSheet.right <= 390 - 12, phoneSheet);
await tap("#effect-close");
await tap("#patch-toggle");

// ───────────── Retour sur tablette : ouverture, mise à jour, contours ─────────────
section("Ouverture et mise à jour");
await page.device(1080, 810);
await page.reload();
await hidePairing();
check("l'écran de chargement s'efface une fois le PC joint", await count("#loading") === 1 && await evaluate(`document.getElementById("loading").hidden`) === true);
// Une page restée ouverte pendant une mise à jour doit se recharger. On garde la main sur
// le flux d'événements pour annoncer à la page une autre version que la sienne.
await page.send("Page.enable");   // sans quoi le script ci-dessous n'est pas injecté
const spy = await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `(() => {
  const Native = window.EventSource;
  window.EventSource = class extends Native {
    constructor(...args) {
      super(...args);
      window.__source = this;
      this.addEventListener("state", event => { window.__state = event.data; });
    }
  };
})()` });
await page.reload();
await evaluate(`window.__marker = true`);
await evaluate(`__source.dispatchEvent(new MessageEvent("state", { data: __state }))`);
await sleep(600);
check("le même numéro de version ne recharge rien", await evaluate(`window.__marker === true && typeof __source`) === "object");
await evaluate(`__source.dispatchEvent(new MessageEvent("state", { data: JSON.stringify({ ...JSON.parse(__state), version: "v99.0.0" }) }))`);
await sleep(1200);
await page.ready();
check("la page se recharge quand le PC annonce une autre version", await evaluate(`window.__marker === undefined && document.getElementById("loading").hidden`) === true);
await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: spy.identifier });
await hidePairing();
await tap("#settings-open");
await tap("#settings [data-settings-tab='app']");
await sleep(400);
await evaluate(`document.getElementById("update-status").textContent = "…"`);
await tap("#update-check");
await sleep(600);
check("« Vérifier les mises à jour » repose la question au PC",
  /^Version /.test((await texts("#update-status"))[0] ?? "") && await evaluate(`document.getElementById("update-check").disabled`) === false, await texts("#update-status"));

section("Réglages : hauteur et contours");
await tap("#settings [data-settings-tab='channels']");
const reorderGap = await evaluate(`Math.round(document.getElementById("reorder-start").getBoundingClientRect().top - document.getElementById("settings-channels").getBoundingClientRect().bottom)`);
check("« Réorganiser les voies » est détaché des voies", reorderGap >= 12, reorderGap);
// Mesure la zone défilante des réglages, amenée en bout de course.
const settingsFit = selector => evaluate(`(() => {
  const sheet = document.getElementById("settings"), body = sheet.querySelector(".settings-body");
  body.scrollTop = 99999;
  const bottom = element => Math.round(element.getBoundingClientRect().bottom);
  return { sheet: bottom(sheet), body: bottom(body), last: bottom(document.querySelector(${JSON.stringify(selector)})) };
})()`);
await tap("#settings [data-settings-tab='help']");
const helpFit = await settingsFit("#settings [data-settings-panel='help'] dd:last-of-type");
check("l'aide occupe la fenêtre jusqu'en bas", helpFit.sheet - helpFit.body <= 24 && helpFit.last <= helpFit.body && helpFit.sheet <= 810, helpFit);
await tap("#settings [data-settings-tab='macros']");
await tap("#macro-add");
const pinnedActions = await evaluate(`(() => {
  const body = document.querySelector("#settings .settings-body");
  body.scrollTop = 0;
  const area = body.getBoundingClientRect();
  const room = id => Math.round(area.bottom - document.getElementById(id).getBoundingClientRect().bottom);
  return { scrollable: body.scrollHeight > body.clientHeight, submit: room("macro-submit"), cancel: room("macro-cancel") };
})()`);
check("« Annuler » et « Ajouter » se voient sans défiler", pinnedActions.scrollable && pinnedActions.submit >= 0 && pinnedActions.cancel >= 0, pinnedActions);
const editorFit = await settingsFit("#macro-submit");
check("l'éditeur de bouton défile jusqu'à « Ajouter »", editorFit.sheet - editorFit.body <= 24 && editorFit.last <= editorFit.body, editorFit);
const swatchRing = await evaluate(`(() => {
  const body = document.querySelector("#settings .settings-body").getBoundingClientRect();
  const swatch = document.querySelector('#macro-swatches [aria-pressed="true"]').getBoundingClientRect();
  return Math.round(swatch.left - 5 - body.left);
})()`);
check("le contour de la pastille choisie n'est pas rogné", swatchRing >= 0, swatchRing);
await keyboard(430);
const keyboardFit = await settingsFit("#macro-submit");
check("clavier ouvert, l'éditeur défile encore jusqu'au bout", keyboardFit.sheet <= 430 && keyboardFit.last <= keyboardFit.body && keyboardFit.body <= keyboardFit.sheet, keyboardFit);
await keyboard(0);
await tap("#macro-cancel");
await tap("#settings-close");
await api("/api/macros/save", { index: 40, label: "Halo", mode: "toggle", color: "red" });
await sleep(400);
await tapMacro("Halo");
await sleep(600);
const clippedHalo = await evaluate(`(() => {
  const button = [...document.querySelectorAll('#macro-list .macro[aria-pressed="true"]')].find(b => b.textContent.includes("Halo"));
  if (!button) return "bouton non allumé";
  const ring = button.getBoundingClientRect();
  for (let parent = button.parentElement; parent; parent = parent.parentElement) {
    const style = getComputedStyle(parent);
    if (style.overflowX === "visible" && style.overflowY === "visible") continue;
    const box = parent.getBoundingClientRect();
    const left = box.left + parent.clientLeft, top = box.top + parent.clientTop;
    if (ring.left - 3 < left || ring.top - 3 < top || ring.right + 3 > left + parent.clientWidth) return "rogné par #" + parent.id;
  }
  return "";
})()`);
check("le halo d'un bouton allumé n'est pas rogné", clippedHalo === "", clippedHalo);

section("Boutons d'application");
await tap("#settings-open");
await tap("#settings [data-settings-tab='macros']");
await tap("#macro-add");
await page.type("#macro-label", "Parties");
await chooseAction("app");
await sleep(700);
await evaluate(`document.getElementById("macro-apps").scrollIntoView({ block: "center" })`);
await sleep(500);
check("l'éditeur propose les applications du menu Démarrer du PC",
  (await texts("#macro-apps .app-choice")).join("|") === "Bloc-notes|Discord|Échecs|Navigateur|OBS Studio|Spotify", await texts("#macro-apps .app-choice"));
check("chaque application a son icône", await evaluate(`[...document.querySelectorAll("#macro-apps img")].filter(image => image.complete && image.naturalWidth === 96).length`) === 6);
await tap("#macro-submit");
await sleep(300);
check("un bouton d'application exige une application", (await texts("#toast"))[0] === "Choisis une application" && await visible("#macro-form"), await texts("#toast"));
await page.type("#macro-app-search", "echec");
check("la recherche ignore accents et majuscules", (await texts("#macro-apps .app-choice")).join("|") === "Échecs", await texts("#macro-apps .app-choice"));
await tap("#macro-apps .app-choice");
const chosenApp = await evaluate(`(() => {
  const preview = document.querySelector("#macro-preview .macro");
  return [document.querySelector("#macro-apps [aria-selected='true']")?.textContent.trim(), document.getElementById("macro-label").value,
    decodeURIComponent(preview.querySelector("img.app-icon")?.getAttribute("src") ?? "")].join("|");
})()`);
check("l'application choisie met son icône sur l'aperçu, sans toucher au libellé saisi", chosenApp === "Échecs|Parties|/api/apps/icon?id=demo:Jeux/Echecs.url", chosenApp);
await page.fill("#macro-app-search", "spot");
check("elle reste en tête de liste quand la recherche change", (await texts("#macro-apps .app-choice")).join("|") === "Échecs|Spotify", await texts("#macro-apps .app-choice"));
await tap("#macro-submit");
await sleep(400);
check("le bouton est décrit dans la liste des réglages", (await texts("#settings-macros li small")).at(-1) === "Ouvre Echecs", await texts("#settings-macros li small"));
check("avec l'icône de l'application", await evaluate(`Boolean(document.querySelector("#settings-macros li:last-child .macro-chip img.app-icon"))`));
await tap("#settings-close");
await sleep(400);
const appButton = `[...document.querySelectorAll("#macro-list .macro")].find(button => button.textContent.includes("Parties"))`;
check("le bouton porte l'icône de l'application", await evaluate(`(() => { const image = ${appButton}.querySelector("img.app-icon"); return Boolean(image) && image.complete && image.naturalWidth === 96; })()`));
await evaluate(`document.getElementById("toast").hidden = true`);
await tapMacro("Parties");
await sleep(500);
check("l'appui ouvre l'application sans erreur", !(await visible("#toast")), await texts("#toast"));
await api("/api/macros/save", { label: "Disparue", kind: "app", app: "demo:Ancienne.lnk" });
await api("/api/macros/save", { label: "Manette", kind: "app", app: "demo:Discord.lnk", icon: "🎮" });
await sleep(700);
const otherIcons = await evaluate(`["Disparue", "Manette"].map(label => {
  const button = [...document.querySelectorAll("#macro-list .macro")].find(candidate => candidate.textContent.includes(label));
  return button.querySelectorAll("img").length + ":" + button.querySelector(".macro-icon").textContent;
}).join("|")`);
check("application disparue : pas d'image cassée ; émoji choisi : il remplace l'icône", otherIcons === "0:|0:🎮", otherIcons);
await tapMacro("Disparue");
await sleep(500);
check("ouvrir une application disparue est signalé", /introuvable/.test((await texts("#toast"))[0] ?? ""), await texts("#toast"));

section("Erreurs JavaScript");
check("aucune erreur dans la page", page.errors.length === 0, page.errors);

const exitCode = summary();
await page.close();
process.exit(exitCode);
