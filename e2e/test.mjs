// Tests de bout en bout de Régie, en émulation tactile (tablette puis téléphone).
//
// Préparation :
//   1. lancer Régie en mode démo :   regie --demo --background --listen 127.0.0.1:8787
//   2. lancer Chrome sans fenêtre :  chrome --headless=new --remote-debugging-port=9333 about:blank
//   3. node e2e/test.mjs "http://127.0.0.1:8787/?k=<code d'accès>"
// Le mode démo repart toujours du même état : relancer Régie avant chaque passage.

import { createChecks, openPage, sleep } from "./harness.mjs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// Une grande image du dépôt, pour l'essai d'envoi. Quand les tests tournent dans WSL et le
// navigateur sous Windows, il lui faut le chemin tel que Windows le voit.
const bigPicture = (() => {
  const path = fileURLToPath(new URL("../web/public/icon-512.png", import.meta.url));
  try {
    return execFileSync("wslpath", ["-w", path], { encoding: "utf8" }).trim();
  } catch {
    return path;
  }
})();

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
// L'éditeur de bouton va en trois étapes (action, réglages, apparence) : on s'y déplace par
// leurs pastilles. Chaque aide se rend d'abord à l'étape où se trouve ce qu'elle touche.
const editorStep = () => evaluate(`document.querySelector('#macro-steps [aria-current="step"]')?.dataset.step`);
const goStep = name => tap(`#macro-steps [data-step="${name}"]`);
const chooseAction = async kind => {
  await goStep("action");
  await tap(`#macro-actions [data-kind="${kind}"]`);
  await goStep("settings");
};
const typeLabel = async text => {
  await goStep("look");
  await page.type("#macro-label", text);
};
// Un choix dans une bande de boutons (type, façon de couper, affichage, taille).
const pick = (group, value) => tap(`#${group} [data-option="${value}"]`);
const picked = group => evaluate(`document.getElementById(${JSON.stringify(group)})?.dataset.value`);
// Le texte tel qu'il est lu : sans les morceaux d'animation, masqués aux lecteurs d'écran.
const spoken = selector => evaluate(`(node => { if (!node) return ""; const copy = node.cloneNode(true); copy.querySelectorAll('[aria-hidden="true"]').forEach(piece => piece.remove()); return copy.textContent.replace(/\\s+/g, " ").trim(); })(document.querySelector(${JSON.stringify(selector)}))`);
const label = selector => evaluate(`document.querySelector(${JSON.stringify(selector)})?.getAttribute("aria-label") ?? ""`);
const openMore = async () => {
  await goStep("look");
  if (await evaluate(`document.getElementById("macro-more-toggle").getAttribute("aria-expanded")`) !== "true") await tap("#macro-more-toggle");
};
const submitMacro = async () => {
  await goStep("look");
  await tap("#macro-submit");
};
// Choisit le premier émoji proposé (🎤) : il passe par le sélecteur d'icône, en second plan.
const pickFirstEmoji = async () => {
  await goStep("look");
  await tap("#macro-icon-open");
  await tap("#icon-emoji-toggle");
  await tap("#icon-emojis .icon-choices button");
  await tap("#icon-picker-close");
};
// Dans la fenêtre ouverte, ce qui pourrait encore glisser de côté sous le doigt (iOS tire
// puis ramène en place toute zone qui défile dans les deux sens).
const slidesSideways = () => evaluate(`(() => {
  // La dernière ouverte est celle du dessus (le sélecteur d'icône s'ouvre par-dessus les réglages).
  // Sur tablette, réglages et applications sont des pages, le panneau d'un lien est ancré,
  // le détail d'une voie se pose à droite de la console.
  const dialog = [...document.querySelectorAll("dialog[open]")].at(-1) ?? document.querySelector(".page:not([hidden]), .dock:not([hidden]), .side:not([hidden])");
  if (!dialog) return ["aucune fenêtre ouverte"];
  return [dialog, ...dialog.querySelectorAll("*")].filter(element => {
    const style = getComputedStyle(element);
    const scrolls = element === dialog || /auto|scroll/.test(style.overflowX + style.overflowY);
    return scrolls && (style.overflowX !== "hidden" || style.touchAction !== "pan-y");
  }).map(element => element.id || element.className);
})()`);
const hidePairing = () => evaluate(`document.getElementById("pairing").hidden = true`);

// ───────────── Tablette en paysage ─────────────
await page.device(1080, 810);
await page.theme("dark");
await page.navigate(pageUrl);
// Verrou et largeur des macros sont retenus par le navigateur : on repart de zéro. La colonne
// de boutons à droite de la console ne s'affiche plus que sur demande : la plupart des
// essais passent par elle, on la demande donc d'entrée.
await evaluate(`localStorage.clear()`);
await evaluate(`localStorage.setItem("regie-console-macros", "1")`);
// Sur tablette, le pavé est teinté d'origine ; les essais d'apparence partent du style plein.
await evaluate(`localStorage.setItem("regie-pad-style", "solid")`);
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
const sceneNames = () => texts("#scene-cards .scene-card[data-scene] h3");
const settingsTab = () => evaluate(`document.querySelector('#settings [role="tab"][aria-selected="true"]').dataset.settingsTab`);
// Réglages, applications et panneau d'un lien : des fenêtres sur téléphone ; sur tablette,
// des pages et un panneau ancré, qui ne sont plus des <dialog>.
const isOpen = id => `(element => element.open ?? !element.hidden)(document.getElementById("${id}"))`;
// Sur téléphone on ferme la fenêtre ; sur tablette on quitte la page d'un second appui sur le rail.
// Sur tablette, le détail d'une voie range ses réglages en rubriques ; sur téléphone, tout se suit.
const sheetTab = async name => { if (await count(`#sheet [data-sheet-tab="${name}"]`)) await tap(`#sheet [data-sheet-tab="${name}"]`); };
const leave = async name => {
  if (await count(`#${name}-close`)) return tap(`#${name}-close`);
  // Sur tablette, la Bibliothèque est un onglet : on la quitte en allant au mixage.
  if (name === "scenes" && await count("#mix-toggle")) return tap("#mix-toggle");
  return tap(`#${name}-open`);
};
// Sur tablette, les rubriques des réglages ont chacune leur place : l'apparence par le pinceau,
// les voies à côté de la console, les boutons à côté du pavé, le reste dans la page « Régie ».
// Sur téléphone, elles sont toutes dans la fenêtre des réglages.
const shownSide = () => evaluate(`(side => (side && !side.hidden ? side.dataset.side : ""))(document.querySelector("aside#settings"))`);
const openRubric = async tab => {
  if (await count("#mix-toggle") === 0) {
    if (!(await evaluate(isOpen("settings")))) await tap("#settings-open");
    await tap(`#settings [data-settings-tab='${tab}']`);
    return;
  }
  if (tab === "interface") {
    if (await shownSide() !== "interface") await tap("#look-open");
  } else if (tab === "channels") {
    if (await shownSide() !== "channels") {
      await nav("nav-console");
      await sleep(300);
      await tap("#channels-open");
    }
  } else if (tab === "macros") {
    if (await shownSide() !== "macros") {
      if (await evaluate(`document.querySelector('.nav-tab[aria-current="page"]')?.id`) !== "pad-toggle") {
        await tap("#pad-toggle");
        await sleep(400);
      }
      const arranging = await count("#pad-list") > 0;
      if (!arranging) {
        await tap("#pad-arrange");
        await sleep(300);
      }
      await tap("#pad-list");
      if (!arranging) {
        await sleep(200);
        await tap("#pad-arrange-done");
      }
    }
  } else {
    if (await count("section#settings:not([hidden])") === 0) await tap("#settings-open");
    await sleep(300);
    await tap(`#settings [data-settings-tab='${tab}']`);
  }
  await sleep(300);
};
// La console, le câblage et les applications : trois vues de l'onglet Mixage sur tablette.
const nav = async id => {
  if (await count(`#${id}`) === 0 && await count("#mix-toggle")) {
    await tap("#mix-toggle");
    await sleep(400);
  }
  await tap(`#${id}`);
};
const settingsOpen = () => evaluate(isOpen("settings"));
check("une installation vierge affiche le message d'accueil", await visible("#welcome"));
await tap("#welcome-help");
await sleep(300);
check("« Voir les gestes » ouvre l'aide des réglages", await settingsOpen() && await settingsTab() === "help" && await visible(".gestures"));
check("une seule rubrique est affichée à la fois", await count("#settings [data-settings-panel]:not([hidden])") === 1);
await leave("settings");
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
check("un appui sur le nom ouvre le panneau", await evaluate(isOpen("sheet")));
check("le panneau d'une voie ne glisse pas de côté", (await slidesSideways()).length === 0, await slidesSideways());
await sheetTab("routes");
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
await sheetTab("look");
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
const linkCount = () => count('#patch-board .patch-link[data-kind="route"]');
// Un point d'un lien, à une fraction de sa longueur : là où un doigt le touche.
const linkPoint = (strip, bus, share = 0.4) => evaluate(`(() => {
  const path = document.querySelector('#patch-board .patch-link[data-strip="${strip}"][data-bus="${bus}"] .patch-link-hit');
  if (!path) return null;
  const point = path.getPointAtLength(path.getTotalLength() * ${share});
  const matrix = path.getScreenCTM();
  return { x: point.x * matrix.a + matrix.e, y: point.y * matrix.d + matrix.f };
})()`);
const tapLink = async (strip, bus, share) => {
  const point = await linkPoint(strip, bus, share);
  await page.touch("touchStart", point.x, point.y);
  await page.touch("touchEnd");
  await sleep(400);
};
const linkSheetOpen = () => evaluate(`${isOpen("link-sheet")}`);
const linkTitle = async () => (await texts("#link-title"))[0];
const linkScopes = () => evaluate(`[...document.querySelectorAll("#link-sheet .link-column")].map(column => column.dataset.scope).join()`);
const stripPad = index => `#patch-board .patch-pad[data-bank="strips"][data-index="${index}"]`;
const busPad = index => `#patch-board .patch-pad[data-bank="buses"][data-index="${index}"]`;
const sends = await count("#strips .channel-routes span:not(.is-none)");
await nav("patch-toggle");
await sleep(400);
check("la vue de routage remplace la console", await visible("#patch") && !(await visible("#mixer")));
check("un lien par envoi", await linkCount() === sends, { links: await linkCount(), sends });
check("deux colonnes : les entrées à gauche, les sorties à droite",
  await evaluate(`new Set([...document.querySelectorAll("#patch-board .react-flow__node")].map(node => Math.round(node.getBoundingClientRect().left))).size`) === 2
  && (await box(stripPad(0))).x < (await box(busPad(0))).x);
check("la baie prend toute la hauteur", await evaluate(`(() => {
  const bottom = selector => [...document.querySelectorAll(selector)].at(-1).getBoundingClientRect().bottom;
  return Math.abs(bottom(".patch-frame") - document.querySelector("main").getBoundingClientRect().bottom) < 24 && bottom(".patch-frame") - bottom("#patch-board .patch-pad") < 24;
})()`));
const source = await box(stripPad(1));   // Guitare
const destination = await box(busPad(7));   // B3
await page.drag(source.x, source.y, destination.x, destination.y, 20);
check("tirer d'une entrée vers une sortie crée le lien", await linkCount() === sends + 1, await linkCount());
await page.drag(source.x, source.y, destination.x, destination.y, 20);
check("refaire le même glissé retire le lien", await linkCount() === sends, await linkCount());
check("le retrait est annoncé", (await texts("#toast"))[0] === "Guitare → B3 : lien retiré", await texts("#toast"));
// Dans l'autre sens, de la sortie vers l'entrée, le geste vaut pareil.
await page.drag(destination.x, destination.y, source.x, source.y, 20);
check("le glissé inverse recrée le lien", await linkCount() === sends + 1, await linkCount());
check("un glissé n'ouvre pas de panneau", !(await linkSheetOpen()));
// Là où des liens se croisent, c'est celui du dessus qui répond : on touche celui-ci sur
// son bout droit, où il arrive seul.
await tapLink(1, 7, 0.9);
check("toucher un lien ouvre son panneau, sans le retirer", await linkSheetOpen() && await linkTitle() === "Guitare→B3" && await linkCount() === sends + 1, await linkTitle());
check("le lien choisi ressort, les autres s'estompent",
  await count('#patch-board .patch-link[data-dim="false"]') === 1 && await count('#patch-board .patch-link[data-dim="true"]') === sends
  && await evaluate(`document.querySelector(".patch-frame").dataset.selecting`) === "true");
check("ses deux voies sont entourées", await count('#patch-board .patch-pad[data-selected="true"]') === 2);
const linkSheetBox = await evaluate(`(() => {
  const round = element => { const r = element.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), width: Math.round(r.width) }; };
  return { sheet: round(document.getElementById("link-sheet")), board: round(document.querySelector("main")), strip: round(document.getElementById("player-strip")), modal: document.querySelector("dialog#link-sheet") !== null };
})()`);
check("le panneau s'ancre sous la baie, sur toute sa largeur, au-dessus du bandeau",
  !linkSheetBox.modal && linkSheetBox.sheet.bottom === linkSheetBox.strip.top && linkSheetBox.sheet.width === linkSheetBox.board.width && linkSheetBox.sheet.top === linkSheetBox.board.bottom, linkSheetBox);
check("la baie reste visible au-dessus de lui", linkSheetBox.board.bottom - linkSheetBox.board.top >= 250, linkSheetBox);
check("trois colonnes dans l'ordre du signal", await linkScopes() === "strip,link,bus", await linkScopes());
await tap("#link-remove");
await sleep(500);
check("« Retirer le lien » le retire et referme le panneau", await linkCount() === sends && !(await linkSheetOpen()), await linkCount());
check("ce retrait est annoncé", (await texts("#toast"))[0] === "Guitare → B3 : lien retiré", await texts("#toast"));
check("panneau fermé, plus rien n'est estompé", await count('#patch-board .patch-link[data-dim="true"]') === 0);

section("Effets et niveau par lien");
const brickList = selector => evaluate(`[...document.querySelectorAll(${JSON.stringify(selector + " .patch-brick")})].map(brick => brick.dataset.brick).join()`);
const linkBricks = (strip, bus) => brickList(`.patch-link-bricks[data-strip="${strip}"][data-bus="${bus}"]`);
const brickText = async selector => (await texts(selector))[0] ?? "";
const inStrip = '#link-sheet .link-column[data-scope="strip"]';
const inLink = '#link-sheet .link-column[data-scope="link"]';
const inBus = '#link-sheet .link-column[data-scope="bus"]';
const inShared = '#link-sheet .link-column[data-scope="shared"]';
const settle = () => sleep(700);   // le temps que le serveur renvoie l'état

check("les effets d'une entrée sont des briques sur sa carte", await brickList(stripPad(0)) === "gate,comp,denoiser,fx-reverb", await brickList(stripPad(0)));
check("une brique donne son réglage", await brickText(`${stripPad(0)} [data-brick="gate"]`) === "Porte 3,0", await brickText(`${stripPad(0)} [data-brick="gate"]`));
check("les effets d'une sortie aussi", await brickList(busPad(0)) === "eq,fx-reverb,fx-delay", await brickList(busPad(0)));
check("un effet arrêté a sa brique en pointillé", await evaluate(`document.querySelector(${JSON.stringify(`${busPad(0)} [data-brick="fx-delay"]`)}).dataset.muted`) === "true");
check("un lien porte son niveau et les effets partagés qui s'y entendent", await linkBricks(0, 0) === "gain,fx-reverb" && (await brickText('.patch-link-bricks[data-strip="0"][data-bus="0"] [data-brick="gain"]')).endsWith("6,0 dB"), await linkBricks(0, 0));
check("un lien sans effet n'a pas de brique", await linkBricks(3, 0) === "");
// Les briques d'un lien se posent sur son bout droit, juste avant la sortie : elles ne
// couvrent pas le milieu de la baie, où les liens se croisent.
const brickPlace = await evaluate(`(() => {
  const bricks = document.querySelector('.patch-link-bricks[data-strip="0"][data-bus="0"]').getBoundingClientRect();
  const from = document.querySelector(${JSON.stringify(stripPad(0))}).getBoundingClientRect();
  const to = document.querySelector(${JSON.stringify(busPad(0))}).getBoundingClientRect();
  return { left: Math.round(bricks.left), right: Math.round(bricks.right), middle: Math.round((from.right + to.left) / 2), target: Math.round(to.left) };
})()`);
check("les briques d'un lien sont au bout du lien, hors du milieu de la baie", brickPlace.left > brickPlace.middle && brickPlace.right <= brickPlace.target, brickPlace);

await tapLink(0, 0);
check("le panneau du lien Micro → A1", await linkSheetOpen() && await linkTitle() === "Micro→A1 Casque", await linkTitle());
check("l'entrée dit à quels liens ses effets s'appliquent", (await brickText(`${inStrip} .link-scope`)).includes("A1, B1"), await brickText(`${inStrip} .link-scope`));
check("la sortie dit ce qui y arrive", (await brickText(`${inBus} .link-scope`)).includes("Micro"), await brickText(`${inBus} .link-scope`));
check("le niveau du lien est affiché", await evaluate(`document.getElementById("link-gain").value`) === "-6");
await page.fill("#link-gain", "-12");
await settle();
check("régler le niveau du lien met sa brique à jour", (await brickText('.patch-link-bricks[data-strip="0"][data-bus="0"] [data-brick="gain"]')).endsWith("12,0 dB"), await linkBricks(0, 0));
await page.fill("#link-gain", "0");
await settle();
check("à 0 dB, la brique de niveau disparaît", await linkBricks(0, 0) === "fx-reverb", await linkBricks(0, 0));

await page.fill(`${inStrip} .link-effect[data-insert="gate"] input`, "5");
await settle();
check("régler un effet de l'entrée met sa brique à jour", await brickText(`${stripPad(0)} [data-brick="gate"]`) === "Porte 5,0", await brickText(`${stripPad(0)} [data-brick="gate"]`));
await tap(`${inStrip} .link-effect[data-insert="gate"] .link-effect-remove`);
await settle();
check("retirer un effet enlève sa brique et le propose à l'ajout",
  await brickList(stripPad(0)) === "comp,denoiser,fx-reverb" && await count(`${inStrip} .link-add [data-add="gate"]`) === 1 && await count(`${inStrip} .link-effect[data-insert="gate"]`) === 0, await brickList(stripPad(0)));
await tap(`${inStrip} .link-add [data-add="gate"]`);
await settle();
check("l'ajouter le remet, à son réglage de départ", await brickList(stripPad(0)) === "gate,comp,denoiser,fx-reverb" && await brickText(`${stripPad(0)} [data-brick="gate"]`) === "Porte 3,0", await brickList(stripPad(0)));
await tap(`${inStrip} .link-add [data-add="pitch"]`);
await settle();
check("un effet à plusieurs réglages les montre tous", await count(`${inStrip} .link-effect[data-insert="pitch"] .link-row`) === 5 && (await brickList(stripPad(0))).includes("pitch"), await count(`${inStrip} .link-effect[data-insert="pitch"] .link-row`));
await tap(`${inStrip} .link-effect[data-insert="pitch"] .link-effect-remove`);
await settle();
check("et se retire d'un coup", !(await brickList(stripPad(0))).includes("pitch"), await brickList(stripPad(0)));
check("les effets réservés aux entrées virtuelles sont nommés", (await texts(`${inStrip} .link-note`)).some(note => note.startsWith("Réservé aux entrées virtuelles")), await texts(`${inStrip} .link-note`));

await tap(`${inBus} .link-add [data-add="limit"]`);
await settle();
check("ajouter un effet à la sortie pose sa brique", await brickList(busPad(0)) === "eq,limit,fx-reverb,fx-delay" && (await brickText(`${busPad(0)} [data-brick="limit"]`)).endsWith("3,0 dB"), await brickList(busPad(0)));
await tap(`${inBus} .link-add [data-add="mode"]`);
await settle();
const busMode = `${inBus} .link-effect[data-insert="mode"] select`;
check("le mode de sortie se choisit dans une liste", await evaluate(`document.querySelector(${JSON.stringify(busMode)}).value`) === "1" && await evaluate(`document.querySelector(${JSON.stringify(busMode)}).options.length`) === 14);
await page.fill(busMode, "4");
await settle();
check("le choix est gardé par le serveur", await evaluate(`document.querySelector(${JSON.stringify(busMode)}).value`) === "4" && (await brickList(busPad(0))).includes("mode"), await brickList(busPad(0)));
await tap(`${inBus} .link-effect[data-insert="mode"] .link-effect-remove`);
await tap(`${inBus} .link-effect[data-insert="limit"] .link-effect-remove`);
await settle();
check("retirer les effets de la sortie", await brickList(busPad(0)) === "eq,fx-reverb,fx-delay", await brickList(busPad(0)));

const reverb = `${inLink} .link-effect[data-effect="reverb"]`;
const delay = `${inLink} .link-effect[data-effect="delay"]`;
check("l'effet partagé du lien a son envoi et son retour", (await texts(`${reverb} output`)).join(" ") === "4,0 5,0", await texts(`${reverb} output`));
check("chacun dit à quoi il sert aussi", (await texts(`${reverb} small`)).join(" | ") === "sert aussi vers Stream | reprend aussi Guitare", await texts(`${reverb} small`));
check("le délai, qui ne s'entend pas ici, est proposé à l'ajout", await count(delay) === 0 && await count(`${inLink} .link-add [data-add="delay"]`) === 1);
await tap(`${inLink} .link-add [data-add="delay"]`);
await settle();
check("ajouter un effet partagé règle l'envoi, garde le retour et allume l'effet",
  (await texts(`${delay} output`)).join(" ") === "4,0 4,0" && await pressed(`${delay} .link-effect-switch`) === "true" && await linkBricks(0, 0) === "fx-reverb,fx-delay",
  { levels: await texts(`${delay} output`), bricks: await linkBricks(0, 0) });
await tap(`${reverb} .link-effect-switch`);
await settle();
check("l'interrupteur arrête l'effet : sa brique passe en pointillé",
  await pressed(`${reverb} .link-effect-switch`) === "false" && await evaluate(`document.querySelector('.patch-link-bricks[data-strip="0"][data-bus="0"] [data-brick="fx-reverb"]').dataset.muted`) === "true");
await tap(`${reverb} .link-effect-switch`);
await settle();
check("et le rallume", await pressed(`${reverb} .link-effect-switch`) === "true");
await page.fill(`${delay} input[data-side="send"]`, "0");
await settle();
check("un envoi ramené à zéro retire la brique, mais l'effet reste dans le panneau ouvert", await linkBricks(0, 0) === "fx-reverb" && await count(delay) === 1, await linkBricks(0, 0));
await tap(`${inLink} .link-add [data-add="fx1"]`);
await settle();
check("un effet externe n'a pas d'interrupteur", await count(`${inLink} .link-effect[data-effect="fx1"]`) === 1 && await count(`${inLink} .link-effect[data-effect="fx1"] .link-effect-switch`) === 0);
await page.fill(`${inLink} .link-effect[data-effect="fx1"] input[data-side="send"]`, "0");
await page.fill(`${inLink} .link-effect[data-effect="fx1"] input[data-side="return"]`, "0");
await settle();
await tap("#link-close");
check("le panneau se referme", !(await linkSheetOpen()));

await tapLink(5, 0);
check("le lien d'une entrée virtuelle : pas d'effet partagé, et le panneau le dit",
  await linkTitle() === "Musique→A1 Casque" && await count(`${inLink} .link-effect`) === 0 && (await texts(`${inLink} .link-note`)).some(note => note.startsWith("Pas d'effet partagé ici")), await linkTitle());
check("son égaliseur 3 bandes a ses trois curseurs", await count(`${inStrip} .link-effect[data-insert="eq3"] input`) === 3);
check("son niveau de lien est le sien", await evaluate(`document.getElementById("link-gain").value`) === "-12");
// Le lien est retiré depuis un autre appareil : le panneau n'a plus d'objet.
await api("/api/set", { target: "strip", index: 5, param: "route", route: "A1", value: 0 });
await settle();
check("un lien retiré ailleurs referme son panneau", !(await linkSheetOpen()) && await linkCount() === sends - 1, await linkCount());
await api("/api/set", { target: "strip", index: 5, param: "route", route: "A1", value: 1 });
await settle();

await tap(busPad(0));
check("toucher une sortie ouvre son panneau : ses effets et ses retours",
  await linkSheetOpen() && await linkTitle() === "A1 Casque" && await linkScopes() === "bus,shared" && await count(`${inShared} .link-effect`) === 4 && await count("#link-remove") === 0,
  { title: await linkTitle(), scopes: await linkScopes() });
check("le panneau des liens ne glisse pas de côté", (await slidesSideways()).length === 0, await slidesSideways());
check("ses liens ressortent", await count('#patch-board .patch-link[data-dim="false"]') === await count('#patch-board .patch-link[data-bus="0"]') && await count('#patch-board .patch-link[data-dim="true"]') > 0);
await page.fill(`${inShared} .link-effect[data-effect="reverb"] input`, "0");
await settle();
check("couper un retour retire l'effet des liens de la sortie", await linkBricks(0, 0) === "", await linkBricks(0, 0));
await page.fill(`${inShared} .link-effect[data-effect="reverb"] input`, "5");
await settle();
check("le remonter le remet", await linkBricks(0, 0) === "fx-reverb", await linkBricks(0, 0));
await tap("#link-close");
await tap(stripPad(0));
check("toucher une entrée ouvre son panneau : ses effets et ses envois",
  await linkTitle() === "Micro" && await linkScopes() === "strip,shared" && (await texts(`${inShared} .link-effect output`)).join(" ") === "4,0 0,0 0,0 0,0",
  { title: await linkTitle(), levels: await texts(`${inShared} .link-effect output`) });
await tap("#link-close");
// La dernière carte est sous le panneau qui s'ouvre : le même appui ne doit ni le refermer
// ni toucher à l'un de ses curseurs.
await tap(stripPad(7));
check("le panneau reste ouvert quand l'appui tombe là où il s'ouvre", await linkSheetOpen() && await linkTitle() === "Jeu", await linkTitle());
check("une entrée virtuelle n'a pas d'envoi : le panneau le dit", await count(`${inShared} .link-effect`) === 0 && (await brickText(`${inShared} .link-scope`)).includes("seules les entrées matérielles"));
await tap(stripPad(0));
check("panneau ouvert, une autre carte se choisit sans le refermer", await linkSheetOpen() && await linkTitle() === "Micro", await linkTitle());
await evaluate(`document.querySelector("#patch-board .react-flow__pane").click()`);
await sleep(400);
check("un appui à côté des cartes le ferme", !(await linkSheetOpen()));
await nav("patch-toggle");
check("on revient à la console", await visible("#mixer") && !(await visible("#patch")));

section("Réorganisation des voies");
await tap("#settings-open");
await tap("#reorder-start");
check("le mode réorganisation s'ouvre", await visible("#reorder-bar") && !(await evaluate(`${isOpen("settings")}`)));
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
  await settingsTab() === "channels" && (await texts("#settings [role='tab'] strong")).join(" ") === "Voies Boutons Interface Aide Régie");
for (const index of [2, 3, 10, 11, 12]) await tap("#settings-channels .visibility", index);
const settingsHeight = async () => Math.round((await box("#settings")).height);
const heightOnChannels = await settingsHeight();
await openRubric("interface");
check("la page garde sa taille d'une rubrique à l'autre", await settingsHeight() === heightOnChannels, { before: heightOnChannels, after: await settingsHeight() });
await tap("#scenes-open");
await sleep(300);
check("les scènes ont leur page", await visible("#scenes-page") && !(await settingsOpen()) && (await texts("#page-title"))[0] === "Bibliothèque", await texts("#page-title"));
check("sans scène, la page le dit", await visible("#scenes-empty"));
await page.type("#scene-name", "Jeu");
await tap("#scene-form button");
await sleep(400);
check("la scène est enregistrée", (await sceneNames()).includes("Jeu") && !(await visible("#scenes-empty")), await sceneNames());
check("la confirmation s'affiche", (await texts("#toast"))[0] === "Scène « Jeu » enregistrée" && await visible("#toast"), await texts("#toast"));
await openRubric("app");
check("la version est affichée", /^Version /.test((await texts("#update-status"))[0] ?? ""), await texts("#update-status"));
await leave("settings");
check("un second appui sur Réglages rend la console", !(await settingsOpen()) && await visible("#mixer") && (await texts("#page-title"))[0] === "Mixage");
await tap("#settings-open");
check("les réglages rouvrent sur la dernière rubrique", await settingsTab() === "app");
await tap("#scenes-open");

section("Clavier virtuel");
// Chrome sans fenêtre n'a pas de clavier : on rejoue ce qu'il fait à la zone visible.
const keyboard = height => evaluate(`(() => {
  if (${height}) Object.defineProperty(visualViewport, "height", { value: ${height}, configurable: true });
  else delete visualViewport.height;
  visualViewport.dispatchEvent(new Event("resize"));
  const sheet = document.getElementById("scenes-page").getBoundingClientRect();
  return { open: document.body.dataset.keyboard, bottom: Math.round(sheet.bottom), top: Math.round(sheet.top), scrollY: window.scrollY, strip: document.getElementById("player-strip").getBoundingClientRect().height };
})()`);
await tap("#scene-name");   // un champ en cours de saisie : c'est lui qui tient le clavier ouvert
const raised = await keyboard(430);
check("clavier ouvert, la page tient dans la zone restée visible, sans le bandeau", raised.open === "true" && raised.top >= 0 && raised.bottom <= 430 && raised.strip === 0, raised);
const typed = await evaluate(`(() => { const field = document.getElementById("scene-name").getBoundingClientRect(); return { top: Math.round(field.top), bottom: Math.round(field.bottom) }; })()`);
check("le champ en cours de saisie reste au-dessus du clavier", typed.top >= 0 && typed.bottom <= 430, typed);
// Safari oublie parfois de dire que le clavier s'est refermé : la zone visible qu'il annonce
// reste celle du clavier ouvert. Dès que plus aucun champ n'est en cours de saisie, la
// fenêtre doit reprendre sa taille quand même.
await evaluate(`document.activeElement.blur()`);
await sleep(700);
const forgotten = await evaluate(`(() => {
  const sheet = document.getElementById("scenes-page").getBoundingClientRect();
  return { open: document.body.dataset.keyboard, bottom: Math.round(sheet.bottom), announced: visualViewport.height };
})()`);
check("clavier refermé sans que le navigateur le dise : la page reprend sa taille", forgotten.open === "false" && forgotten.bottom > 430 && forgotten.announced === 430, forgotten);
const lowered = await keyboard(0);
check("clavier fermé, elle reprend sa place", lowered.open === "false" && lowered.bottom > 430, lowered);
check("la page elle-même ne peut pas défiler", await evaluate(`(window.scrollTo(0, 300), document.scrollingElement.scrollTop = 300, window.scrollY)`) === 0);
await nav("nav-console");
check("les voies masquées disparaissent", await count("#strips .channel") === 6 && await count("#buses .channel") === 5);
await tap("#strips .channel-head");
const routes = await evaluate(`[...document.querySelectorAll("#sheet-routes .route")].filter(b => !b.hidden).map(b => b.querySelector("strong").textContent)`);
check("le routage ne propose plus les sorties masquées", routes.join(" ") === "A1 A2 B1 B2 B3", routes);
await tap("#sheet-close");

const savedGains = await gains();
await tap("#strips .mute", 1);
await tap("#scene-menu");
check("le menu des scènes s'ouvre sans rien changer",
  (await texts("#scenes .scene"))[0] === "Jeu" && await visible("#scenes") && await pressed("#strips .mute", 1) === "true");
await tap("#scenes .scene");
await sleep(700);
check("un appui dans le menu rappelle la scène et le referme",
  await pressed("#strips .mute", 1) === "false" && (await gains()).join() === savedGains.join() && !(await visible("#scenes")));

section("Macros, défilement et poignée");
await api("/api/visibility", { strips: [], buses: [] });
await openRubric("macros");
check("sans bouton, la rubrique le dit", await visible("#settings-macros-empty") && !(await visible("#macro-form")));
await tap("#macro-add");
check("« Ajouter un bouton » ouvre l'éditeur à la place de la liste", await visible("#macro-form") && !(await visible("#macro-browser")));
check("un nouveau bouton commence par son action, « Bouton de MacroButtons » choisi comme avant",
  await editorStep() === "action" && await evaluate(`document.querySelector('#macro-actions [aria-checked="true"]').dataset.kind`) === ""
  && await count("#macro-submit") === 0 && await count("#macro-back") === 0, await editorStep());
check("les actions sont rangées en trois familles", (await texts("#macro-actions .editor-caption")).join("|") === "Sur les voies du mixeur|Sur le PC|Sur le pavé lui-même"
  && await count("#macro-actions .action-card") === 16, await texts("#macro-actions .editor-caption"));
await tap("#macro-next");
check("« Suivant » mène aux réglages de l'action", await editorStep() === "settings" && (await texts("#macro-action-line b"))[0] === "Bouton de MacroButtons", await editorStep());
await tap("#macro-next");
check("il ne quitte pas une étape incomplète", await editorStep() === "settings", await editorStep());
await page.type("#macro-index", "3");
await pick("macro-kind", "toggle");
await tap("#macro-next");
check("puis à l'apparence, où le bouton s'ajoute", await editorStep() === "look" && (await texts("#macro-submit"))[0] === "Ajouter" && await count("#macro-next") === 0, await editorStep());
await page.type("#macro-label", "Micro coupé");
await pickFirstEmoji();
await tap("#macro-swatches .swatch", 1);          // rouge
check("les réglages plus rares sont repliés", await count("#macro-more") === 0 && /double largeur/.test((await texts("#macro-more-toggle small"))[0]), await texts("#macro-more-toggle small"));
await openMore();
await tap("#macro-wide");
const preview = await evaluate(`(() => {
  const button = document.querySelector("#macro-preview .macro");
  return [button.querySelector(".macro-label").textContent, button.querySelector(".macro-icon").textContent, button.dataset.color, button.dataset.mode, button.dataset.wide].join("|");
})()`);
check("l'aperçu suit la saisie", preview === "Micro coupé|🎤|red|toggle|true", preview);
check("un bouton à deux positions se voit éteint et allumé, avec ce qu'il fait", await count("#macro-preview .macro") === 2
  && (await texts("#macro-recap-title"))[0] === "N° 3 · deux positions", await texts("#macro-recap-title"));
await tap("#macro-back");
check("« Retour » revient aux réglages, sans rien perdre", await editorStep() === "settings" && await evaluate(`document.getElementById("macro-index").value`) === "3" && await picked("macro-kind") === "toggle");
await tap("#macro-test");
await sleep(300);
check("« Tester » envoie un appui au numéro saisi", (await texts("#toast"))[0] === "Appui envoyé au bouton n° 3", await texts("#toast"));
await submitMacro();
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
await leave("settings");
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

await openRubric("macros");
await tap("#settings-macros [data-action='edit']", 1);
check("« Modifier » ouvre l'éditeur prérempli",
  (await texts("#macro-editor-title"))[0] === "Modifier « Jingle »" && await evaluate(`document.getElementById("macro-index").value + "|" + document.getElementById("macro-label").value + "|" + document.getElementById("macro-submit").textContent`) === "7|Jingle|Enregistrer");
check("un bouton existant s'ouvre sur son apparence, « Enregistrer » à portée à chaque étape", await editorStep() === "look" && await count("#macro-duplicate") === 1 && await count("#macro-delete") === 1);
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
await leave("settings");

section("Actions de Régie et détection du numéro");
const tapMacro = async label => tap("#macro-list .macro", (await texts("#macro-list .macro-label")).indexOf(label));
const macroPressed = async label => pressed("#macro-list .macro", (await texts("#macro-list .macro-label")).indexOf(label));
await openRubric("macros");
await tap("#macro-add");
await chooseAction("mute");
const shownFields = () => evaluate(`[...document.querySelectorAll("#macro-form [data-action-fields]")].filter(f => !f.hidden).map(f => f.dataset.actionFields).join("|")`);
check("l'éditeur ne montre que les champs de l'action choisie", await shownFields() === "mute gain step mixer choice|mute", await shownFields());
await tap("#macro-next");
await sleep(300);
check("une action sur les voies exige au moins une voie", (await texts("#toast"))[0] === "Choisis au moins une voie" && await editorStep() === "settings", await texts("#toast"));
await typeLabel("Silence");
check("un bouton à impulsion n'a pas de couleur « allumé », un bouton de coupure si", await (async () => {
  await openMore();
  return await count("#macro-swatches-on") === 1;
})());
await tap("#macro-submit");
await sleep(300);
check("enregistrer ramène à l'étape où il manque quelque chose", await editorStep() === "settings" && await visible("#macro-form"), await editorStep());
await tap("#macro-channels .visibility", 0);
await tap("#macro-channels .visibility", 1);
await openMore();
await page.type("#macro-group", "Régie");
await submitMacro();
await sleep(400);
check("le bouton d'action est décrit dans la liste", (await texts("#settings-macros li small")).at(-1) === "Coupe 2 voies · Régie", await texts("#settings-macros li small"));
await api("/api/macros/save", { label: "Rappel Jeu", kind: "scene", scene: "Jeu", group: "Régie" });
await api("/api/macros/save", { label: "Fond", kind: "gain", gain: -30, channels: [{ target: "strip", index: 5 }], group: "Régie" });
await sleep(400);
check("scène et niveau aussi", (await texts("#settings-macros li small")).slice(-2).join("|") === "Rappelle la scène « Jeu » · Régie|Met 1 voie à −30,0 dB · Régie", await texts("#settings-macros li small"));
await tap("#settings-macros [data-action='edit']", 6);   // Fond, dernier déclaré
check("l'éditeur rouvre une action avec ses réglages",
  await shownFields() === "mute gain step mixer choice|gain" && await evaluate(`document.getElementById("macro-gain").value + "|" + document.querySelectorAll('#macro-channels .visibility[aria-pressed="true"]').length`) === "-30|1");
await tap("#macro-cancel");
await leave("settings");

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

await openRubric("macros");
await tap("#macro-add");
await goStep("settings");
await tap("#macro-learn");
check("« Détecter » attend un appui dans MacroButtons",
  await evaluate(`document.getElementById("macro-learn").disabled + "|" + document.getElementById("macro-learn").textContent`) === "true|Appuie dans MacroButtons…");
await api("/api/macros/test", { index: 12 });   // tient lieu d'appui dans MacroButtons
await sleep(700);
check("et remplit le numéro du bouton actionné",
  await evaluate(`document.getElementById("macro-index").value + "|" + document.getElementById("macro-learn").disabled`) === "12|false" && (await texts("#toast"))[0] === "Bouton n° 12 détecté", await texts("#toast"));
await tap("#macro-cancel");
await leave("settings");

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
  pad.view === "pad" && !(await visible("#mixer")) && pad.cells >= 4 && !pad.overlap && pad.height >= 112 && pad.width > 950, pad);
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
await sleep(500);
check("pendant le rangement, un bouton n'agit pas : le toucher ouvre son éditeur",
  await pressed("#macro-list .macro", 1) !== "true" && await evaluate(`${isOpen("settings")}`) && await visible("#macro-form"));
await tap("#macro-cancel");
await sleep(400);
check("« Annuler » ramène au pavé, toujours en rangement", !(await evaluate(`${isOpen("settings")}`)) && await arranging() === "true");
// Le deuxième bouton descend dans une zone libre du pavé.
await page.drag(padBefore.x, padBefore.y, padBefore.x + 320, padBefore.y + 380, 20);
const padMoved = await padCell(1);
check("un bouton se pose où on le lâche", padMoved.left > padBefore.left + 250 && padMoved.top > padBefore.top + 300 && padMoved.width === padBefore.width, { padBefore, padMoved });
check("sans déranger ses voisins", JSON.stringify(await padCell(0)) === JSON.stringify(padNeighbour) && !(await padLayout()).overlap);
// Tiré par son coin, il s'agrandit.
await page.drag(padMoved.left + padMoved.width - 8, padMoved.top + padMoved.height - 8, padMoved.left + padMoved.width + 160, padMoved.top + padMoved.height + 54, 20);
const padGrown = await padCell(1);
check("un bouton s'agrandit par son coin", padGrown.width > padMoved.width + 120 && padGrown.height > padMoved.height + 40 && padGrown.left === padMoved.left && padGrown.top === padMoved.top, { padMoved, padGrown });
// Depuis la v0.31.0, lâcher un bouton sur un autre crée un dossier : ce geste est essayé plus bas
// (« Console au doigt et dossiers par glissé »). Ici, on s'assure seulement que rien ne se chevauche.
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
await nav("patch-toggle");
check("le routage prend la place du pavé", await visible("#patch") && await pressed("#pad-toggle") === "false" && await evaluate(`document.body.dataset.view`) === "patch");
await nav("patch-toggle");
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
await openRubric("app");
await tap("#engine-restart");
check("le redémarrage demande confirmation", (await texts("#engine-restart"))[0] === "Couper le son un instant ?");
await tap("#engine-restart");
await sleep(400);
check("puis il est envoyé", (await texts("#toast"))[0] === "Redémarrage du moteur audio demandé");
await leave("settings");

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
await leave("settings");
await nav("patch-toggle");
await sleep(400);
const phonePatch = await evaluate(`(() => {
  const rect = selector => [...document.querySelectorAll(selector)].at(-1).getBoundingClientRect();
  const titles = [...document.querySelectorAll("#patch-board .patch-pad-title")];
  return {
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    gap: Math.round(window.innerHeight - rect("#patch-board .patch-pad").bottom),
    clipped: titles.filter(title => title.scrollWidth > title.clientWidth).length,
    columns: new Set([...document.querySelectorAll("#patch-board .react-flow__node")].map(node => Math.round(node.getBoundingClientRect().left))).size,
    dots: document.querySelectorAll("#patch-board .patch-dot").length,
    bricks: document.querySelectorAll(".patch-link-bricks").length,
  };
})()`);
check("la vue des liens tient sur le téléphone, en deux colonnes et sur toute la hauteur",
  phonePatch.overflow === 0 && phonePatch.gap < 40 && phonePatch.clipped === 0 && phonePatch.columns === 2, phonePatch);
check("sur téléphone, les briques d'un lien deviennent des points", phonePatch.dots > 0 && phonePatch.bricks === 0, phonePatch);
// Le panneau s'ouvre sous le doigt : l'appui qui l'ouvre ne doit toucher à aucun de ses curseurs.
await tap('#patch-board .patch-pad[data-bank="strips"][data-index="0"]');
await sleep(300);
const phoneLevels = await texts("#link-sheet .link-row output");
check("ouvrir le panneau d'une voie ne change aucun niveau", await evaluate(`${isOpen("link-sheet")}`) && phoneLevels.join(" ") === "3,0 4,5 2,0 4,0 0,0 0,0 0,0", phoneLevels);
const phoneSheet = await evaluate(`(() => {
  const sheet = document.getElementById("link-sheet").getBoundingClientRect();
  const values = [...document.querySelectorAll("#link-sheet .link-row output, #link-sheet .link-effect-remove")].map(element => element.getBoundingClientRect().right);
  return { top: Math.round(sheet.top), bottom: Math.round(sheet.bottom), width: Math.round(sheet.width), right: Math.round(Math.max(...values)) };
})()`);
check("le panneau tient sur le téléphone", phoneSheet.top > 0 && phoneSheet.bottom === 844 && phoneSheet.width === 390 && phoneSheet.right <= 390 - 12, phoneSheet);
await tap("#link-close");
const phoneLink = await evaluate(`(() => {
  const path = document.querySelector('#patch-board .patch-link[data-strip="0"][data-bus="0"] .patch-link-hit');
  const point = path.getPointAtLength(path.getTotalLength() * 0.3);
  const matrix = path.getScreenCTM();
  return { x: point.x * matrix.a + matrix.e, y: point.y * matrix.d + matrix.f };
})()`);
await page.touch("touchStart", phoneLink.x, phoneLink.y);
await page.touch("touchEnd");
await sleep(400);
const phoneOrder = await evaluate(`(() => {
  const top = scope => document.querySelector('#link-sheet .link-column[data-scope="' + scope + '"]')?.getBoundingClientRect().top;
  return { link: top("link"), strip: top("strip"), bus: top("bus"), remove: Boolean(document.getElementById("link-remove")) };
})()`);
check("sur téléphone, le panneau d'un lien commence par le lien lui-même", phoneOrder.remove && phoneOrder.link < phoneOrder.strip && phoneOrder.strip < phoneOrder.bus, phoneOrder);
await tap("#link-close");
await nav("patch-toggle");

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
await openRubric("app");
await sleep(400);
await evaluate(`document.getElementById("update-status").textContent = "…"`);
await tap("#update-check");
await sleep(600);
check("« Vérifier les mises à jour » repose la question au PC",
  /^Version /.test((await texts("#update-status"))[0] ?? "") && await evaluate(`document.getElementById("update-check").disabled`) === false, await texts("#update-status"));

section("Réglages : hauteur et contours");
await openRubric("channels");
check("les réglages ne glissent pas de côté", (await slidesSideways()).length === 0, await slidesSideways());
const reorderGap = await evaluate(`Math.round(document.getElementById("reorder-start").getBoundingClientRect().top - document.getElementById("settings-channels").getBoundingClientRect().bottom)`);
check("« Réorganiser les voies » est détaché des voies", reorderGap >= 12, reorderGap);
// Mesure la zone défilante des réglages, amenée en bout de course.
const settingsFit = selector => evaluate(`(() => {
  const sheet = document.getElementById("settings"), body = sheet.querySelector(".settings-body");
  body.scrollTop = 99999;
  const bottom = element => Math.round(element.getBoundingClientRect().bottom);
  return { sheet: bottom(sheet), body: bottom(body), last: bottom(document.querySelector(${JSON.stringify(selector)})) };
})()`);
await openRubric("help");
const helpFit = await settingsFit("#settings [data-settings-panel='help'] dd:last-of-type");
check("l'aide occupe la fenêtre jusqu'en bas", helpFit.sheet - helpFit.body <= 24 && helpFit.last <= helpFit.body && helpFit.sheet <= 810, helpFit);
await openRubric("macros");
await tap("#macro-add");
const pinnedActions = await evaluate(`(() => {
  const body = document.querySelector("#settings .settings-body");
  body.scrollTop = 0;
  const area = body.getBoundingClientRect();
  const room = id => Math.round(area.bottom - document.getElementById(id).getBoundingClientRect().bottom);
  return { scrollable: body.scrollHeight > body.clientHeight, submit: room("macro-next"), cancel: room("macro-cancel") };
})()`);
check("« Annuler » et « Suivant » se voient sans défiler", pinnedActions.scrollable && pinnedActions.submit >= 0 && pinnedActions.cancel >= 0, pinnedActions);
await openMore();
const editorFit = await settingsFit("#macro-submit");
check("l'éditeur de bouton défile jusqu'à « Ajouter »", editorFit.sheet - editorFit.body <= 24 && editorFit.last <= editorFit.body, editorFit);
const swatchRing = await evaluate(`(() => {
  const body = document.querySelector("#settings .settings-body").getBoundingClientRect();
  const swatch = document.querySelector('#macro-swatches [aria-pressed="true"]').getBoundingClientRect();
  return Math.round(swatch.left - 5 - body.left);
})()`);
check("le contour de la pastille choisie n'est pas rogné", swatchRing >= 0, swatchRing);
await tap("#macro-label");   // le clavier ne tient ouvert que pour un champ en cours de saisie
await keyboard(430);
const keyboardFit = await settingsFit("#macro-submit");
check("clavier ouvert, l'éditeur défile encore jusqu'au bout", keyboardFit.sheet <= 430 && keyboardFit.last <= keyboardFit.body && keyboardFit.body <= keyboardFit.sheet, keyboardFit);
// Sur Safari, toucher un bouton ne retire pas le focus au champ : quitter l'étape clavier
// ouvert masque le champ sans le lui enlever, et le clavier se referme sans être annoncé.
// On rejoue ce focus resté sur un champ masqué : il ne doit pas tenir la fenêtre petite.
const leftStep = await evaluate(`(async () => {
  const field = document.getElementById("macro-label");
  Object.defineProperty(document, "activeElement", { get: () => field, configurable: true });
  document.querySelector('#macro-steps [data-step="settings"]').click();
  await new Promise(resolve => setTimeout(resolve, 800));
  const state = {
    open: document.body.dataset.keyboard,
    bottom: Math.round(document.getElementById("settings").getBoundingClientRect().bottom),
    announced: visualViewport.height,
    masked: field.getClientRects().length === 0,
  };
  delete document.activeElement;
  return state;
})()`);
check("étape quittée clavier ouvert : la fenêtre ne reste pas petite", leftStep.masked && leftStep.open === "false" && leftStep.bottom > 430 && leftStep.announced === 430, leftStep);
await keyboard(0);
await tap("#macro-cancel");
await leave("settings");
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
await openRubric("macros");
await tap("#macro-add");
await typeLabel("Parties");
await chooseAction("app");
await sleep(700);
await evaluate(`document.getElementById("macro-apps").scrollIntoView({ block: "center" })`);
await sleep(500);
check("l'éditeur propose les applications du menu Démarrer du PC",
  (await texts("#macro-apps .app-choice")).join("|") === "Bloc-notes|Discord|Échecs|Navigateur|OBS Studio|Spotify", await texts("#macro-apps .app-choice"));
check("chaque application a son icône", await evaluate(`[...document.querySelectorAll("#macro-apps img")].filter(image => image.complete && image.naturalWidth === 96).length`) === 6);
await submitMacro();
await sleep(300);
check("un bouton d'application exige une application", (await texts("#toast"))[0] === "Choisis une application" && await editorStep() === "settings", await texts("#toast"));
await page.type("#macro-app-search", "echec");
// La touche « Rechercher » du clavier : elle referme le clavier, sans enregistrer le bouton.
await evaluate(`document.querySelectorAll(".toast").forEach(message => { message.hidden = true; })`);
for (const type of ["keyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: type === "keyDown" ? "\r" : undefined });
await sleep(300);
check("la touche « Rechercher » quitte le champ sans enregistrer le bouton", !(await visible("#toast")) && await evaluate(`document.activeElement?.id`) !== "macro-app-search" && await visible("#macro-form"),
  [await texts("#toast"), await evaluate(`document.activeElement?.id`)]);
check("la liste des applications ne glisse pas de côté", (await slidesSideways()).length === 0, await slidesSideways());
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
await submitMacro();
await sleep(400);
check("le bouton est décrit dans la liste des réglages", (await texts("#settings-macros li small")).at(-1) === "Ouvre Echecs", await texts("#settings-macros li small"));
check("avec l'icône de l'application", await evaluate(`Boolean(document.querySelector("#settings-macros li:last-child .macro-chip img.app-icon"))`));
await leave("settings");
await sleep(400);
const appButton = `[...document.querySelectorAll("#macro-list .macro")].find(button => button.textContent.includes("Parties"))`;
check("le bouton porte l'icône de l'application", await evaluate(`(() => { const image = ${appButton}.querySelector("img.app-icon"); return Boolean(image) && image.complete && image.naturalWidth === 96; })()`));
await evaluate(`document.querySelectorAll(".toast").forEach(message => { message.hidden = true; })`);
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

section("Touches multimédia, toux et lien");
const stripMuted = index => evaluate(`document.querySelector('#strips .channel[data-index="${index}"] .mute').getAttribute("aria-pressed")`);
const linkedToA1 = async () => (await evaluate(`document.querySelector('#strips .channel[data-index="0"] .channel-routes').textContent`)).includes("A1");
const lastDescription = async () => (await texts("#settings-macros li small")).at(-1);
await openRubric("macros");
await tap("#macro-add");
await typeLabel("Suivant");
await chooseAction("media");
check("une touche multimédia n'a qu'un réglage : la touche", await shownFields() === "media", await shownFields());
await page.fill("#macro-media", "next");
const mediaGlyph = await evaluate(`document.querySelector("#macro-preview .macro-icon .glyph")?.dataset.icon`);
check("l'aperçu porte l'icône de la touche", mediaGlyph === "skip-forward", mediaGlyph);
await submitMacro();
await sleep(400);
check("le bouton est décrit par sa touche", await lastDescription() === "Touche « Piste suivante »", await lastDescription());

await tap("#macro-add");
await typeLabel("Tousser");
await chooseAction("mute");
check("une coupure propose sa façon de couper", await shownFields() === "mute gain step mixer choice|mute", await shownFields());
await pick("macro-mute-style", "cough");
check("tousser agit dès l'appui : rien à confirmer", await evaluate(`document.getElementById("macro-confirm") === null`)
  && /tant que le doigt reste posé/.test((await texts("#macro-form [data-action-hint='mute']"))[0]), await texts("#macro-form [data-action-hint='mute']"));
await tap("#macro-channels .visibility", 0);
await submitMacro();
await sleep(400);
check("le bouton « tousser » est décrit dans la liste", await lastDescription() === "Coupe 1 voie tant qu'on appuie", await lastDescription());

await tap("#macro-add");
await typeLabel("Retour micro");
await chooseAction("route");
const linkChoice = await evaluate(`[document.querySelectorAll("#macro-link-strip option").length, document.querySelectorAll("#macro-link-route option").length,
  document.getElementById("macro-link-strip").value, document.getElementById("macro-link-route").value].join("|")`);
check("un bouton de lien choisit une entrée et une sortie de ce Voicemeeter", await shownFields() === "route" && linkChoice === "8|8|0|A1", linkChoice);
await submitMacro();
await sleep(400);
check("le bouton de lien est décrit par ses deux bouts", /^Lien .+ → A1$/.test(await lastDescription()), await lastDescription());
await tap("#settings-macros [data-action='edit']", await count("#settings-macros [data-action='edit']") - 2);   // Tousser
check("l'éditeur rouvre un bouton « tousser » tel quel",
  await evaluate(`document.getElementById("macro-mute-style").dataset.value + "|" + document.querySelectorAll('#macro-channels .visibility[aria-pressed="true"]').length`) === "cough|1");
await tap("#macro-cancel");
await leave("settings");
await sleep(400);

await evaluate(`document.querySelectorAll(".toast").forEach(message => { message.hidden = true; })`);
await tapMacro("Suivant");
await sleep(500);
check("la touche multimédia part sans erreur", !(await visible("#toast")), await texts("#toast"));

const coughIndex = (await texts("#macro-list .macro-label")).indexOf("Tousser");
await evaluate(`document.querySelectorAll("#macro-list .macro")[${coughIndex}].scrollIntoView({ block: "nearest" })`);
const coughButton = await box("#macro-list .macro", coughIndex);
check("avant de tousser, le micro est ouvert", await stripMuted(0) === "false", await stripMuted(0));
await page.touch("touchStart", coughButton.x, coughButton.y);
await sleep(600);
check("tousser coupe le micro tant que le doigt est posé", await stripMuted(0) === "true" && await macroPressed("Tousser") === "true", await stripMuted(0));
await sleep(1800);
check("la coupure tient au-delà du délai de sécurité du PC", await stripMuted(0) === "true", await stripMuted(0));
await page.touch("touchEnd");
await sleep(600);
check("le micro revient quand le doigt se lève", await stripMuted(0) === "false" && await macroPressed("Tousser") === "false", await stripMuted(0));

const linkedBefore = await linkedToA1();
check("le bouton de lien s'allume quand le lien est ouvert", await macroPressed("Retour micro") === String(linkedBefore), await macroPressed("Retour micro"));
await tapMacro("Retour micro");
await sleep(600);
check("un appui bascule le lien", await linkedToA1() === !linkedBefore && await macroPressed("Retour micro") === String(!linkedBefore), await linkedToA1());
await tapMacro("Retour micro");
await sleep(600);
check("le suivant le remet comme avant", await linkedToA1() === linkedBefore && await macroPressed("Retour micro") === String(linkedBefore), await linkedToA1());

section("Nom d'une voie et niveau exact");
const renamedHead = `#strips .channel[data-index="2"] .channel-head`;
const sheetOpen = () => evaluate(isOpen("sheet"));
await tap(renamedHead);
await sheetTab("look");
const formerTitle = (await texts("#sheet-title"))[0];
check("rien à enregistrer tant que le nom n'a pas changé", await evaluate(`document.getElementById("sheet-rename").disabled`));
await tap("#sheet-icon");
await tap("#icon-emoji-toggle");
await page.fill("#icon-emoji", "🎮");
await tap("#icon-picker-close");
await page.fill("#sheet-label", "Console");
await tap("#sheet-rename");
await sleep(700);
check("renommer change le titre du panneau et la voie", (await texts("#sheet-title"))[0] === "🎮 Console" && (await texts(`${renamedHead} .channel-title`))[0] === "🎮 Console",
  [await texts("#sheet-title"), await texts(`${renamedHead} .channel-title`)]);
check("et le dit", (await texts("#toast"))[0] === "Voie renommée « Console »" && await evaluate(`document.getElementById("sheet-rename").disabled`), await texts("#toast"));
check("le panneau renommé ne glisse pas de côté", (await slidesSideways()).length === 0, await slidesSideways());

await tap("#sheet-gain");
check("toucher le niveau ouvre un champ de saisie", await evaluate(`document.activeElement?.id`) === "sheet-gain-input", await evaluate(`document.activeElement?.id`));
await page.fill("#sheet-gain-input", "7,5");
await tap("#sheet-gain-sign");
check("± pose le signe moins", await evaluate(`document.getElementById("sheet-gain-input").value`) === "−7,5", await evaluate(`document.getElementById("sheet-gain-input").value`));
await tap("#sheet-gain-apply");
await sleep(600);
check("la valeur tapée devient le niveau de la voie", (await texts("#sheet-gain"))[0] === "−7,5 dB" && (await texts(`#strips .channel[data-index="2"] .gain-value`))[0].includes("7,5"), await texts("#sheet-gain"));
await tap("#sheet-gain");
await page.fill("#sheet-gain-input", "99");
await tap("#sheet-gain-apply");
check("un niveau hors limites est refusé", /^Un niveau va de/.test((await texts("#toast"))[0] ?? "") && await visible("#sheet-gain-input"), await texts("#toast"));
await tap("#sheet-gain-input");
await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
await sleep(300);
check("Échap annule la saisie sans fermer le panneau", await sheetOpen() && await count("#sheet-gain-input") === 0 && (await texts("#sheet-gain"))[0] === "−7,5 dB", await texts("#sheet-gain"));

await tap("#sheet-icon");
check("une voie qui porte un émoji rouvre le sélecteur sur les émojis", await evaluate(`document.getElementById("icon-emoji")?.value`) === "🎮");
await page.fill("#icon-emoji", "");
await tap("#icon-picker-close");
await page.fill("#sheet-label", "");
await tap("#sheet-rename");
await sleep(700);
check("un nom vide rend à la voie son nom d'origine", (await texts("#sheet-title"))[0] !== "🎮 Console" && !(await texts("#sheet-title"))[0].includes("🎮")
  && (await texts("#toast"))[0] === "Voie rendue à son nom d'origine", [formerTitle, await texts("#sheet-title")]);
await tap("#sheet-zero");
await tap("#sheet-close");

section("Effets préfaits et pavé Intellipan");
const presetList = async column => (await texts(`${column} [data-preset]`)).join("|");
const insertBricks = async pad => (await brickList(pad)).split(",").filter(brick => brick && !brick.startsWith("fx-")).join();
await nav("patch-toggle");
await sleep(500);
await tap(stripPad(3));
check("une entrée matérielle se voit proposer les effets de voix", await presetList(inStrip) === "Voix chaude|Anti-bruit|Voix radio|Neutre", await presetList(inStrip));
await tap(`${inStrip} [data-preset="Neutre"]`);
await settle();
check("« Neutre » retire tous les effets de la voie", await insertBricks(stripPad(3)) === "", await insertBricks(stripPad(3)));
await tap(`${inStrip} [data-preset="Anti-bruit"]`);
await settle();
check("un effet préfait pose ses traitements d'un coup", await insertBricks(stripPad(3)) === "gate,denoiser"
  && await brickText(`${stripPad(3)} [data-brick="gate"]`) === "Porte 4,0", await insertBricks(stripPad(3)));
check("et le dit", /^« Anti-bruit » appliqué à /.test((await texts("#toast"))[0] ?? ""), await texts("#toast"));

await tap(`${inStrip} .link-add [data-add="color"]`);
const colorPad = `${inStrip} .pad[data-pad="colorX"]`;
const padDot = () => evaluate(`(() => { const dot = document.querySelector(${JSON.stringify(colorPad + " .pad-dot")}); return dot.style.left + "|" + dot.style.top; })()`);
check("le pavé de couleur de voix s'ouvre, point au repos en bas au milieu", await padDot() === "50%|100%", await padDot());
await evaluate(`document.querySelector(${JSON.stringify(colorPad)}).scrollIntoView({ block: "center" })`);
await sleep(300);
const padBox = await box(colorPad);
await page.drag(padBox.x, padBox.y, padBox.left + padBox.width * 0.75, padBox.top + padBox.height * 0.25, 8);
await settle();
check("le point suit le doigt dans les deux sens", await padDot() === "75%|25%" && (await texts(`${colorPad} .pad-value`))[0] === "25 % · 75 %", [await padDot(), await texts(`${colorPad} .pad-value`)]);
check("la couleur de voix a sa brique sur la carte", (await insertBricks(stripPad(3))).split(",").includes("color"), await insertBricks(stripPad(3)));
check("le panneau ne glisse pas de côté avec un pavé", (await slidesSideways()).length === 0, await slidesSideways());

await tap(`${inStrip} [data-preset-save]`);
await page.type(`${inStrip} [data-preset-name]`, "Ma voix");
await tap(`${inStrip} .link-preset-form button[type="submit"]`);
await settle();
check("les réglages d'une voie s'enregistrent sous un nom", (await presetList(inStrip)).endsWith("Neutre|Ma voix")
  && /enregistrés sous « Ma voix »$/.test((await texts("#toast"))[0] ?? ""), [await presetList(inStrip), await texts("#toast")]);
await tap(`${inStrip} .link-effect[data-insert="color"] .link-effect-remove`);
await settle();
check("retirer le pavé le remet au repos", !(await insertBricks(stripPad(3))).split(",").includes("color"), await insertBricks(stripPad(3)));
await tap("#link-close");

await tap(stripPad(2));
await tap(`${inStrip} [data-preset="Neutre"]`);
await settle();
await tap(`${inStrip} [data-preset="Ma voix"]`);
await settle();
check("un effet enregistré se donne à une autre voie", await insertBricks(stripPad(2)) === "gate,denoiser,color", await insertBricks(stripPad(2)));
await tap(`${inStrip} .link-preset-remove`);
check("supprimer un effet enregistré demande un second appui", (await texts(`${inStrip} .link-preset-remove`))[0] === "Supprimer ?" && (await presetList(inStrip)).endsWith("Ma voix"), await texts(`${inStrip} .link-preset-remove`));
await tap(`${inStrip} .link-preset-remove`);
await settle();
check("le second le supprime ; les effets fournis n'ont pas de croix", await presetList(inStrip) === "Voix chaude|Anti-bruit|Voix radio|Neutre" && await count(`${inStrip} .link-preset-remove`) === 0, await presetList(inStrip));
await tap(`${inStrip} [data-preset="Neutre"]`);
await settle();
await tap("#link-close");
await tap(stripPad(3));
await tap(`${inStrip} [data-preset="Neutre"]`);
await settle();
await tap("#link-close");

await tap(stripPad(6));
check("une entrée virtuelle a ses propres effets préfaits", await presetList(inStrip) === "Basses renforcées|Voix en avant|Neutre", await presetList(inStrip));
check("elle se place dans l'espace, sans couleur de voix ni modulation",
  await count(`${inStrip} .link-add [data-add="position"]`) === 1 && await count(`${inStrip} .link-add [data-add="color"]`) === 0
  && /Couleur de voix, Modulation/.test((await texts(`${inStrip} .link-note`)).join(" ")), await texts(`${inStrip} .link-note`));
await tap("#link-close");
await tap(busPad(2));
check("une sortie n'a que « Neutre »", await presetList(inBus) === "Neutre", await presetList(inBus));
await tap("#link-close");
await nav("patch-toggle");
await sleep(400);

section("État du PC, périphériques et volume par application");
const lastToast = async () => (await texts("#toast"))[0] ?? "";
const sheetHead = (bank, index) => `#${bank} .channel[data-index="${index}"] .channel-head`;
const deviceName = async () => (await texts("#sheet-device-name"))[0];
const deviceGroups = () => evaluate(`[...document.querySelectorAll("#sheet-device optgroup")].map(group => group.label + ":" + group.children.length).join("|")`);
check("la charge du PC s'affiche dans la barre", /^Processeur\d+ %Mémoire\d+ %$/.test((await texts("#system"))[0] ?? ""), await texts("#system"));

await tap(sheetHead("strips", 2));
check("une entrée matérielle montre son périphérique, sans volume par application", await deviceName() === "Aucun" && await count("#sheet-apps") === 0, await deviceName());
await tap("#sheet-device-change");
await sleep(600);
check("la liste est celle du PC, rangée par pilote", await deviceGroups() === "WDM:3|MME:2|KS:1", await deviceGroups());
check("le panneau ne glisse pas de côté avec la liste ouverte", (await slidesSideways()).length === 0, await slidesSideways());
await page.fill("#sheet-device", "wdm:Webcam HD");
await tap("#sheet-device-apply");
await sleep(800);
check("choisir un périphérique y branche la voie", await deviceName() === "Webcam HD" && /^Périphérique de .+ : Webcam HD$/.test(await lastToast()), [await deviceName(), await lastToast()]);
await tap("#sheet-device-change");
await sleep(600);
check("la liste rouvre sur le périphérique en place", await evaluate(`document.getElementById("sheet-device").value`) === "wdm:Webcam HD");
await page.fill("#sheet-device", "");
await tap("#sheet-device-apply");
await sleep(800);
check("« Aucun périphérique » débranche la voie", await deviceName() === "Aucun" && /: aucun$/.test(await lastToast()), [await deviceName(), await lastToast()]);
await tap("#sheet-close");

await tap(sheetHead("buses", 0));
check("une sortie matérielle montre le sien", await deviceName() === "Casque (USB Audio)", await deviceName());
await tap("#sheet-device-change");
await sleep(600);
check("la première sortie se voit proposer l'ASIO", (await deviceGroups()).endsWith("|ASIO:1"), await deviceGroups());
await tap("#sheet-device-cancel");
check("« Annuler » ne change rien", await deviceName() === "Casque (USB Audio)", await deviceName());
await tap("#sheet-close");

await tap(sheetHead("strips", 5));
check("une entrée virtuelle n'a ni périphérique ni liste d'applications à saisir", await count("#sheet-device-name") === 0 && await count("#sheet-apps") === 0);
await tap("#sheet-close");

section("Volume des applications du PC");
const appLine = id => `#apps-list .apps-line[data-app="${id}"]`;
const appsOnPC = () => evaluate(`fetch("/api/appvolumes").then(response => response.json()).then(body => body.apps)`);
await nav("apps-open");
await sleep(900);
check("Applications ouvre la liste des applications du PC", await evaluate(isOpen("apps")));
check("les applications sont détectées toutes seules, sans rien saisir", (await texts("#apps-list .apps-name strong")).join("|") === "Discord|Jeu de course|Navigateur|Spotify"
  && await count("#apps input[type='text']") === 0, await texts("#apps-list .apps-name strong"));
check("chacune montre son vrai volume", (await texts("#apps-list output")).join("|") === "100 %|80 %|100 %|60 %", await texts("#apps-list output"));
check("une application qui ne joue rien est dite en pause", (await texts(`${appLine("navigateur.exe")} small`))[0] === "en pause" && await count(`${appLine("spotify.exe")} small`) === 0);
check("chaque application a son icône", await evaluate(`[...document.querySelectorAll("#apps-list img")].filter(image => image.complete && image.naturalWidth === 96).length`) === 4);
const appLevel = id => evaluate(`Number(document.querySelector('#apps-list .apps-line[data-app="${id}"] .apps-level').style.getPropertyValue("--level"))`);
check("une application qui joue a sa barre de niveau, une application en pause une barre vide", await appLevel("spotify.exe") > 0 && await appLevel("navigateur.exe") === 0,
  [await appLevel("spotify.exe"), await appLevel("navigateur.exe")]);
await page.fill(`${appLine("spotify.exe")} input`, "40");
await sleep(600);
check("le curseur suit le doigt tout de suite", (await texts(`${appLine("spotify.exe")} output`))[0] === "40 %", await texts(`${appLine("spotify.exe")} output`));
await sleep(2600);   // une relecture de la liste est passée : la valeur affichée est celle du PC
const spotify = (await appsOnPC()).find(app => app.id === "spotify.exe");
check("le volume est réglé sur le PC, et la liste relue le confirme", spotify.volume === 0.4 && (await texts(`${appLine("spotify.exe")} output`))[0] === "40 %", spotify);
await tap(`${appLine("jeu.exe")} .mute`);
await sleep(700);
const game = (await appsOnPC()).find(app => app.id === "jeu.exe");
check("une application se coupe sans toucher aux autres", game.mute === true && game.volume === 0.8 && await pressed(`${appLine("jeu.exe")} .mute`) === "true"
  && await pressed(`${appLine("discord.exe")} .mute`) === "false", game);
check("la page des applications ne glisse pas de côté", (await slidesSideways()).length === 0, await slidesSideways());
await leave("apps");
check("un second appui sur Applications rend la console", !(await evaluate(isOpen("apps"))) && await visible("#mixer"));

section("Égaliseur bande par bande");
const eqCells = (target, index) => evaluate(`fetch("/api/eq?target=${target}&index=${index}").then(response => response.json()).then(body => body.cells)`);
const eqPoint = cell => evaluate(`(() => {
  const box = document.querySelector('.eq-point[data-cell="${cell}"] circle').getBoundingClientRect();
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
})()`);
const curveSpan = () => evaluate(`(() => {
  const heights = document.querySelector(".eq-line").getAttribute("d").slice(1).split("L").map(point => Number(point.split(",")[1]));
  return Math.round(Math.max(...heights) - Math.min(...heights));
})()`);
await nav("patch-toggle");
await sleep(500);
await tap(stripPad(1));
if (!(await count(`${inStrip} [data-eq-open]`))) {
  await tap(`${inStrip} .link-add [data-add="eq"]`);
  await settle();
}
await tap(`${inStrip} [data-eq-open]`);
await sleep(800);
check("l'égaliseur d'une entrée s'ouvre sur ses six bandes", await count(".eq-point") === 6 && await count(".eq-bands [data-band]") === 6 && /^Égaliseur · /.test(await linkTitle()), await linkTitle());
check("la courbe suit les bandes : celle de la guitare n'est pas plate", await curveSpan() > 20, await curveSpan());
await tap('.eq-bands [data-band="2"]');
check("choisir une bande montre ses réglages", await evaluate(`document.querySelector('.eq-point[data-cell="2"]').dataset.selected + "|" + document.getElementById("eq-gain").value + "|" + document.getElementById("eq-type").value`) === "true|3|0");
await page.fill("#eq-gain", "6");
await settle();
check("le gain d'une bande part vers le PC", (await eqCells("strip", 1))[2].gain === 6, (await eqCells("strip", 1))[2]);

// Le point de la bande 4 (1 kHz, à plat) est glissé vers le quart haut gauche de la courbe.
const curveBox = await box(".eq-curve");
const fourth = await eqPoint(3);
await page.drag(fourth.x, fourth.y, curveBox.left + curveBox.width * 0.25, curveBox.top + curveBox.height * 0.25, 10);
await settle();
const dragged = (await eqCells("strip", 1))[3];
check("glisser un point règle la fréquence et le gain d'un seul geste", dragged.f > 100 && dragged.f < 125 && dragged.gain === 7.5, dragged);
check("la bande glissée devient la bande choisie", await pressed('.eq-bands [data-band="3"]') === "true" && /Hz$/.test((await texts('.eq-bands [data-band="3"] span'))[0]), await texts('.eq-bands [data-band="3"] span'));

await page.fill("#eq-type", "4");
await settle();
check("un passe-haut n'a ni gain ni largeur à régler", await evaluate(`document.getElementById("eq-gain").disabled && document.getElementById("eq-q").disabled`) && (await eqCells("strip", 1))[3].type === 4, (await eqCells("strip", 1))[3]);
await tap("#eq-on");
await settle();
check("une bande s'arrête sans perdre ses réglages", (await eqCells("strip", 1))[3].on === false && (await texts('.eq-bands [data-band="3"] span'))[0] === "arrêtée"
  && await evaluate(`document.querySelector('.eq-point[data-cell="3"]').dataset.on`) === "false", (await eqCells("strip", 1))[3]);
await tap("#eq-flat");
await settle();
check("« Tout à plat » remet tous les gains à zéro", (await eqCells("strip", 1)).every(cell => cell.gain === 0), (await eqCells("strip", 1)).map(cell => cell.gain));
check("l'éditeur ne glisse pas de côté", (await slidesSideways()).length === 0, await slidesSideways());
await tap("#eq-back");
check("« Retour » rend le panneau de la voie", (await linkScopes()).includes("strip") && await count(".eq-editor") === 0, await linkScopes());
await tap("#link-close");

await tap(stripPad(5));
check("une entrée virtuelle n'a pas d'égaliseur à bandes", await count(`${inStrip} [data-eq-open]`) === 0);
await tap("#link-close");
await tap(busPad(0));
if (!(await count(`${inBus} [data-eq-open]`))) {
  await tap(`${inBus} .link-add [data-add="eq"]`);
  await settle();
}
await tap(`${inBus} [data-eq-open]`);
await sleep(800);
check("une sortie a le sien", await count(".eq-point") === 6 && await linkTitle() === "Égaliseur · A1 Casque", await linkTitle());
await page.fill("#eq-gain", "-4");
await settle();
check("ses bandes se règlent de la même façon", (await eqCells("bus", 0))[0].gain === -4, (await eqCells("bus", 0))[0]);
await tap("#link-close");
await nav("patch-toggle");
await sleep(400);

section("Vumètres de la page des liens");
const padMeter = (bank, index) => evaluate(`(() => {
  const pad = document.querySelector('#patch-board .patch-pad[data-bank="${bank}"][data-index="${index}"]');
  const meter = pad.querySelector(".patch-meter");
  const [card, bar, title] = [pad, meter, pad.querySelector(".patch-pad-title")].map(element => element.getBoundingClientRect());
  return {
    toRight: Math.round(card.right - bar.right), toLeft: Math.round(bar.left - card.left), tall: bar.height > bar.width * 3,
    level: Number(meter.style.getPropertyValue("--level")), signal: meter.dataset.signal,
    titleToRight: Math.round(card.right - title.right), titleToLeft: Math.round(title.left - card.left),
    fill: getComputedStyle(meter.querySelector(".patch-meter-level")).backgroundImage,
  };
})()`);
await nav("patch-toggle");
await sleep(900);
const inputMeter = await padMeter("strips", 0);
check("une entrée porte son vumètre sur son bord droit, là où partent ses liens", inputMeter.tall && inputMeter.toRight <= 10 && inputMeter.toLeft > 100, inputMeter);
check("il suit le niveau de la voie, en couleur", inputMeter.level > 0 && inputMeter.signal === "true" && inputMeter.fill.includes("gradient"), inputMeter);
const outputMeter = await padMeter("buses", 0);
check("une sortie le porte sur son bord gauche, et son nom se cale à droite", outputMeter.tall && outputMeter.toLeft <= 10 && outputMeter.toRight > 100 && outputMeter.titleToRight < outputMeter.titleToLeft, outputMeter);
check("le nom d'une entrée reste calé à gauche", inputMeter.titleToLeft < inputMeter.titleToRight, inputMeter);
await api("/api/set", { target: "strip", index: 3, param: "mute", value: 1 });
await sleep(700);
const mutedMeter = await padMeter("strips", 3);
check("une voie coupée garde son niveau, sans couleur", mutedMeter.fill === "none" && mutedMeter.level > 0, mutedMeter);
await api("/api/set", { target: "strip", index: 3, param: "mute", value: 0 });
await nav("patch-toggle");
await sleep(700);
const consoleLevel = await evaluate(`Number(document.querySelector('#strips .channel[data-index="0"] .fader').style.getPropertyValue("--level"))`);
check("le fader de la console garde son propre vumètre", consoleLevel > 0, consoleLevel);

section("Diagnostic");
await openRubric("app");
await tap("#diagnostic-run");
await sleep(1800);
const diagnosticSummary = (await texts("#diagnostic-summary"))[0] ?? "";
check("le diagnostic essaie chaque fonction sur le PC", await count("#diagnostic-list li") >= 18 && /^\d+ réussis, 1 à savoir, 0 en échec\.$/.test(diagnosticSummary), [await count("#diagnostic-list li"), diagnosticSummary]);
check("chaque essai dit ce qu'il a trouvé", (await texts('#diagnostic-list li[data-status="ok"] .diagnostic-detail')).includes("Voicemeeter Potato")
  && (await texts("#diagnostic-list h4")).join("|") === "Voicemeeter|Réglages réécrits à l'identique|Le PC|Démarrage", await texts("#diagnostic-list h4"));
await tap("#log-show");
await sleep(600);
const logText = (await texts("#log-text"))[0] ?? "";
check("le journal du PC se lit dans l'application, sans code d'accès", /à l'écoute sur/.test(logText) && !/k=[A-Za-z0-9]{6}/.test(logText), logText.slice(0, 120));
check("la rubrique ne glisse pas de côté avec le diagnostic et le journal", (await slidesSideways()).length === 0, await slidesSideways());
await tap("#log-show");
check("« Masquer le journal » le referme", await count("#log-text") === 0);
await leave("settings");

section("Page des macros : ajouter, modifier, apparence");
const padCells = () => count("#macro-list .macro-cell");
const padButton = label => `#macro-list .macro-cell .macro[aria-label="${label}"]`;
const settingsOpened = () => evaluate(`${isOpen("settings")}`);
const editorTitle = async () => (await texts("#macro-editor-title"))[0];
await tap("#pad-toggle");
await sleep(700);
await tap("#pad-arrange");
await sleep(300);
const cellsBefore = await padCells();
await tap("#pad-add");
await tap("#pad-add-blank");
await sleep(500);
check("« Ajouter » puis « Autre bouton » ouvre l'éditeur depuis le pavé", await settingsOpened() && await editorTitle() === "Nouveau bouton" && await visible("#macro-form"), await editorTitle());
await typeLabel("Micro pavé");
await chooseAction("mute");
await tap("#macro-channels .visibility", 0);
await pickFirstEmoji();
await tap("#macro-swatches .swatch", 1);
await openMore();
await tap("#macro-swatches-on .swatch", 4);
await pick("macro-display", "icon");
await pick("macro-size", "fit");
const previewLook = await evaluate(`(() => {
  const face = document.querySelector("#macro-preview .macro");
  return face.dataset.display + "|" + face.dataset.size + "|" + getComputedStyle(face.querySelector(".macro-label")).display + "|" + face.querySelector(".macro-icon").textContent;
})()`);
check("l'aperçu montre l'icône seule, à la taille choisie", previewLook === "icon|fit|none|🎤", previewLook);
await submitMacro();
await sleep(800);
check("le bouton enregistré, on revient au pavé, toujours en rangement", !(await settingsOpened()) && await padCells() === cellsBefore + 1 && await visible("#pad-arrange-done"), await padCells());
const addedLook = await evaluate(`(() => {
  const face = document.querySelector(${JSON.stringify(padButton("Micro pavé"))});
  if (!face) return "absent";
  const icon = face.querySelector(".macro-icon").getBoundingClientRect();
  return getComputedStyle(face.querySelector(".macro-label")).display + "|" + (icon.height > 30);
})()`);
check("il n'affiche que son icône, en grand, et garde son nom pour la lecture d'écran", addedLook === "none|true", addedLook);

await tap(padButton("Micro pavé"));
await sleep(600);
check("toucher un bouton pendant le rangement ouvre son éditeur", await settingsOpened() && await editorTitle() === "Modifier « Micro pavé »"
  && await picked("macro-display") + "|" + await picked("macro-size") === "icon|fit" && await editorStep() === "look", await editorTitle());
check("l'éditeur ouvert depuis le pavé ne glisse pas de côté", (await slidesSideways()).length === 0, await slidesSideways());
await tap("#macro-duplicate");
await sleep(800);
check("« Dupliquer » ajoute une copie du bouton", await padCells() === cellsBefore + 2 && !(await settingsOpened()) && (await texts("#toast"))[0] === "Bouton « Micro pavé (copie) » ajouté", await texts("#toast"));
await tap(padButton("Micro pavé (copie)"));
await sleep(600);
await tap("#macro-delete");
check("« Supprimer » demande un second appui", (await texts("#macro-delete"))[0] === "Supprimer ?" && await settingsOpened() && await visible("#macro-form"), await texts("#macro-delete"));
await tap("#macro-delete");
await sleep(800);
check("le second retire le bouton et revient au pavé", await padCells() === cellsBefore + 1 && !(await settingsOpened()), await padCells());
await tap("#pad-arrange-done");
await sleep(300);

const padColor = () => evaluate(`getComputedStyle(document.querySelector(${JSON.stringify(padButton("Micro pavé"))})).backgroundColor`);
const colorOff = await padColor();
await tap(padButton("Micro pavé"));
await sleep(800);
const colorOn = await padColor();
check("allumé, le bouton prend sa seconde couleur", colorOn !== colorOff && await pressed(padButton("Micro pavé")) === "true", [colorOff, colorOn]);
await tap(padButton("Micro pavé"));
await sleep(700);
check("éteint, il reprend la première", await padColor() === colorOff && await pressed(padButton("Micro pavé")) === "false", await padColor());
await tap("#pad-toggle");
await sleep(500);

section("Pages du pavé, titre de zone, appui long, sélection");
const pageTabs = async () => (await texts("#pad-pages [role='tab']")).join("|");
const openPage_ = name => tap(`#pad-pages [data-page="${name}"]`);
const padLabels = () => texts("#macro-list .macro-cell .macro-label");
const padButtonAt = async label => `#macro-list .macro-cell:nth-child(${(await padLabels()).indexOf(label) + 1}) .macro`;
await tap("#pad-toggle");
await sleep(700);
const firstPageCells = await padCells();
const micId = await evaluate(`Number(document.querySelector(${JSON.stringify(padButton("Micro pavé"))}).closest(".macro-cell").dataset.id)`);
check("sans page déclarée, le pavé n'a pas d'onglets", await count("#pad-pages [role='tab']") === 0);
await tap("#pad-arrange");
await sleep(300);
await tap("#pad-page-add");
await page.type("#pad-page-name", "Musique");
await tap("#pad-page-save");
await sleep(800);
check("ajouter une page donne deux onglets et ouvre la nouvelle, vide", await pageTabs() === "Principale|Musique"
  && await evaluate(`document.querySelector('#pad-pages [aria-selected="true"]').textContent`) === "Musique" && await padCells() === 0, await pageTabs());
await tap("#pad-add");
await tap("#pad-add-blank");
await sleep(500);
await openMore();
check("un nouveau bouton va sur la page ouverte", await evaluate(`document.getElementById("macro-page").value`) === "Musique" && (await texts("#macro-recap small")).includes("Page Musique"), await texts("#macro-recap small"));
await page.type("#macro-label", "Zone musique");
await chooseAction("label");
check("un titre de zone n'a ni appui long, ni second appui, ni bouton à masquer", await count("#macro-long-press") === 0 && await count("#macro-confirm") === 0 && await (async () => {
  await openMore();
  return await count("#macro-hidden") === 0 && await count("#macro-display") === 0;
})());
await tap("#macro-submit");
await sleep(800);
check("un titre de zone se pose sur la grille, sans être un bouton qui agit", await count("#macro-list .macro-cell .macro-title") === 1 && await padCells() === 1
  && await evaluate(`getComputedStyle(document.querySelector("#macro-list .macro-title")).pointerEvents`) === "none");
await api("/api/macros/save", { label: "Suivant long", kind: "media", media: "next", page: "Musique", longPress: micId });
await api("/api/macros/save", { label: "Réserve", index: 30, mode: "pulse", page: "Musique", hidden: true });
await sleep(700);
check("un bouton masqué n'a pas de case ; l'appui long se signale sur le bouton", await padCells() === 2 && await count('#macro-list .macro[data-long-press="true"]') === 1, await padLabels());
await tap("#pad-arrange-done");
await sleep(300);

// Appui long : le doigt reste posé, l'autre bouton est déclenché ; un appui bref garde son rôle.
const longButton = await box(await padButtonAt("Suivant long"));
await evaluate(`document.querySelectorAll(".toast").forEach(message => { message.hidden = true; })`);
await page.touch("touchStart", longButton.x, longButton.y);
await sleep(900);
await page.touch("touchEnd");
await sleep(800);
check("un appui long déclenche l'autre bouton", await stripMuted(0) === "true" && (await texts("#toast"))[0] === "Appui long : Micro pavé", [await stripMuted(0), await texts("#toast")]);
await tap(await padButtonAt("Suivant long"));
await sleep(600);
check("un appui bref ne le déclenche pas", await stripMuted(0) === "true", await stripMuted(0));
await page.touch("touchStart", longButton.x, longButton.y);
await sleep(900);
await page.touch("touchEnd");
await sleep(800);
check("un second appui long le remet comme avant", await stripMuted(0) === "false", await stripMuted(0));

await openPage_("Principale");
await sleep(500);
check("chaque page garde ses boutons", await padCells() === firstPageCells && !(await padLabels()).includes("Suivant long"), await padCells());
await tap("#pad-arrange");
await tap("#pad-select");
await tap("#macro-list .macro-cell", 0);
await tap("#macro-list .macro-cell", 1);
check("la sélection compte les boutons touchés, sans ouvrir leur éditeur", (await texts("#pad-selected"))[0] === "2 boutons sélectionnés." && !(await settingsOpened())
  && await count('#macro-list .macro-cell-face[data-selected="true"]') === 2, await texts("#pad-selected"));
await page.fill("#pad-selection-page", "Musique");
await sleep(1200);
check("plusieurs boutons changent de page d'un coup", await padCells() === firstPageCells - 2 && (await texts("#toast"))[0] === "2 boutons déplacés vers « Musique »", [await padCells(), await texts("#toast")]);
await tap("#pad-select-done");
await openPage_("Musique");
await sleep(500);
check("ils arrivent sur l'autre page", await padCells() === 4, await padCells());
await tap("#pad-select");
await tap(`#macro-list .macro-cell:nth-child(${(await padLabels()).indexOf("Suivant long") + 1})`);
await tap("#pad-selection-delete");
check("supprimer une sélection demande un second appui", (await texts("#pad-selection-delete"))[0] === "Supprimer 1 bouton ?" && await padCells() === 4, await texts("#pad-selection-delete"));
await tap("#pad-selection-delete");
await sleep(900);
check("puis retire les boutons sélectionnés", await padCells() === 3 && !(await padLabels()).includes("Suivant long"), await padLabels());
await tap("#pad-select-done");

await tap("#pad-page-rename");
await page.fill("#pad-page-name", "Écoute");
await tap("#pad-page-save");
await sleep(800);
check("une page se renomme, ses boutons la suivent", await pageTabs() === "Principale|Écoute" && await padCells() === 3, await pageTabs());
check("le pavé à onglets ne glisse pas de côté", await evaluate(`document.documentElement.scrollWidth <= window.innerWidth`));
await tap("#pad-page-delete");
check("supprimer une page demande un second appui", (await texts("#pad-page-delete"))[0] === "Supprimer cette page ?" && await pageTabs() === "Principale|Écoute");
await tap("#pad-page-delete");
await sleep(900);
check("puis ses boutons rejoignent la première page, et les onglets disparaissent", await count("#pad-pages [role='tab']") === 0 && await padCells() === firstPageCells + 1, await padCells());
await tap("#pad-arrange-done");
await tap("#pad-toggle");
await sleep(600);
check("dans la colonne, le titre de zone devient un intertitre et le bouton masqué reste caché",
  (await texts('#macro-list .macro-group[data-title="true"]')).includes("Zone musique") && !(await texts("#macro-list .macro-label")).includes("Réserve"), await texts("#macro-list .macro-group"));

section("Morceau en cours, cases en direct, curseurs, image de bouton");
await api("/api/macros/save", { label: "En cours", kind: "value", value: "playing" });
await api("/api/macros/save", { label: "Niveau micro", kind: "value", value: "level", channels: [{ target: "strip", index: 0 }] });
await api("/api/macros/save", { label: "Charge", kind: "value", value: "system" });
await api("/api/macros/save", { label: "Curseur casque", kind: "fader", channels: [{ target: "bus", index: 0 }] });
await api("/api/macros/save", { label: "Curseur Spotify", kind: "fader", sound: "spotify.exe" });
await sleep(800);
await tap("#pad-toggle");
await sleep(2600);
const liveCell = label => evaluate(`(() => {
  const cell = [...document.querySelectorAll("#macro-list .macro-cell")].find(candidate => candidate.textContent.includes(${JSON.stringify(label)}));
  return cell ? '#macro-list .macro-cell[data-id="' + cell.dataset.id + '"] .macro-live' : null;
})()`);
const playingCell = '#macro-list .macro-live[data-live="playing"]';
const playingText = () => spoken(`${playingCell} .live-text`);
check("la case du morceau en cours montre le titre, l'artiste et la pochette", /^Nuit blanche ?Les Démonstrateurs/.test(await playingText())
  && await evaluate(`(() => { const cover = document.querySelector(${JSON.stringify(playingCell + " img.live-cover")}); return Boolean(cover) && cover.complete && cover.naturalWidth > 0; })()`), await playingText());
const playingKeys = await evaluate(`[...document.querySelectorAll(${JSON.stringify(playingCell + " .live-keys button")})].map(key => (key.querySelector("svg.glyph")?.dataset.icon ?? "?") + key.textContent).join("|")`);
check("les commandes de la case sont des icônes de Régie, pas des émojis", playingKeys === "skip-back|pause|skip-forward", playingKeys);
await tap(`${playingCell} [data-key="playPause"]`);
await sleep(2700);
check("lecture ou pause se commande depuis la case", /en pause$/.test(await playingText()) && await pressed(`${playingCell} [data-key="playPause"]`) === "false", await playingText());
await tap(`${playingCell} [data-key="next"]`);
await sleep(2700);
check("la piste suivante aussi, et la case suit le nouveau morceau", /^Le grand ruban/.test(await playingText()), await playingText());
await tap(`${playingCell} [data-key="playPause"]`);

// Où en est le morceau : le PC dit la position, la case la fait avancer seule ensuite.
const progress = () => evaluate(`(() => {
  const bar = document.querySelector(${JSON.stringify(playingCell + " .live-progress")});
  return bar ? { now: Number(bar.getAttribute("aria-valuenow")), max: Number(bar.getAttribute("aria-valuemax")), text: bar.querySelector("small").textContent } : null;
})()`);
await sleep(2700);
const early = await progress();
check("la case montre où en est le morceau et sa durée", early !== null && early.max === 252 && /^0:0\d \/ 4:12$/.test(early.text) && early.now >= 1 && early.now <= 8, early);
await sleep(2500);
const later = await progress();
check("la position avance d'elle-même tant que le morceau joue", later.now >= early.now + 2 && later.now <= early.now + 4, { early, later });

// Plusieurs lecteurs ouverts : la démonstration a de la musique et une vidéo en pause.
const playerChips = () => evaluate(`[...document.querySelectorAll(${JSON.stringify(playingCell + " .live-players button")})].map(chip => chip.textContent + ":" + chip.getAttribute("aria-pressed") + ":" + chip.dataset.playing).join("|")`);
check("la case liste les lecteurs ouverts, celui qu'elle montre et ceux qui jouent", await playerChips() === "Musique:true:true|Navigateur:false:false", await playerChips());
await tap(`${playingCell} .live-players button`, 1);
await sleep(1500);
check("choisir un autre lecteur montre son morceau, là où il en est", /^Concert au studio ?Chaîne de démonstration · en pause$/.test(await playingText())
  && (await progress()).text === "2:05 / 12:40" && await playerChips() === "Musique:false:true|Navigateur:true:false", [await playingText(), await progress(), await playerChips()]);
await tap(`${playingCell} [data-key="playPause"]`);
await sleep(1500);
check("la lecture ne va qu'au lecteur montré : la musique continue, la vidéo démarre", await playerChips() === "Musique:false:true|Navigateur:true:true"
  && await pressed(`${playingCell} [data-key="playPause"]`) === "true", await playerChips());
await tap(`${playingCell} .live-players button`, 0);
await sleep(1500);
await tap(`${playingCell} [data-key="playPause"]`);
await sleep(1500);
check("on met la musique en pause sans toucher à la vidéo", /^Le grand ruban/.test(await playingText()) && await playerChips() === "Musique:true:false|Navigateur:false:true", [await playingText(), await playerChips()]);
const unknownPlayer = await api("/api/media/player", { player: "inconnu" });
check("un lecteur que le PC n'a pas annoncé est refusé", unknownPlayer === 400, unknownPlayer);
await tap(`${playingCell} [data-key="playPause"]`);
await tap(`${playingCell} .live-players button`, 1);
await sleep(1200);
await tap(`${playingCell} [data-key="playPause"]`);
await tap(`${playingCell} .live-players button`, 0);
await sleep(1200);

check("la case de niveau porte le vumètre de sa voie", await evaluate(`Number(document.querySelector('#macro-list [data-live="level"] .live-meter').style.getPropertyValue("--level"))`) > 0);
check("la case de charge montre le processeur et la mémoire", (await texts('#macro-list [data-live="system"] .live-gauge strong')).every(value => /^\d+ %$/.test(value))
  && await count('#macro-list [data-live="system"] .live-gauge') === 2, await texts('#macro-list [data-live="system"] .live-gauge strong'));

const busFader = await liveCell("Curseur casque");
await page.fill(`${busFader} input`, "-10");
await sleep(900);
check("un curseur du pavé règle le niveau de sa voie", (await texts(`${busFader} small`))[0] === "−10,0 dB" && (await texts("#buses .gain-value"))[0].includes("10,0"), await texts(`${busFader} small`));
await page.fill(`${busFader} input`, "0");
await sleep(700);
const soundFader = await liveCell("Curseur Spotify");
await sleep(1800);
await page.fill(`${soundFader} input`, "80");
await sleep(1200);
check("un autre règle le volume d'une application", (await appsOnPC()).find(app => app.id === "spotify.exe").volume === 0.8 && (await texts(`${soundFader} small`))[0] === "80 %", await texts(`${soundFader} small`));

// Image d'un bouton : envoyée par l'interface, réduite par elle, rangée par le PC.
const imageId = await evaluate(`(async () => {
  const canvas = Object.assign(document.createElement("canvas"), { width: 40, height: 40 });
  const pen = canvas.getContext("2d");
  pen.fillStyle = "#12ab9f";
  pen.fillRect(4, 4, 32, 32);
  const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
  const response = await fetch("/api/macros/image", { method: "POST", headers: { "Content-Type": "image/png" }, body: blob });
  return (await response.json()).id;
})()`);
await api("/api/macros/save", { label: "Logo", index: 61, mode: "pulse", image: imageId });
await sleep(900);
const logoImage = () => evaluate(`(() => {
  const cell = [...document.querySelectorAll("#macro-list .macro-cell")].find(candidate => candidate.textContent.includes("Logo"));
  const picture = cell?.querySelector("img.macro-image");
  return picture ? { loaded: picture.complete && picture.naturalWidth > 0, width: picture.naturalWidth, src: picture.getAttribute("src") } : null;
})()`);
const firstLogo = await logoImage();
check("un bouton porte l'image qu'on lui donne, à la place de l'icône", firstLogo?.loaded === true && firstLogo.src.endsWith(imageId), firstLogo);
// Depuis l'éditeur : un fichier choisi sur l'appareil est réduit avant l'envoi.
await tap("#pad-arrange");
await tap(await evaluate(`(() => { const cell = [...document.querySelectorAll("#macro-list .macro-cell")].find(candidate => candidate.textContent.includes("Logo")); return '#macro-list .macro-cell[data-id="' + cell.dataset.id + '"]'; })()`));
await sleep(600);
check("la ligne « Icône » de l'éditeur montre l'image du bouton", await count("#macro-icon-open img.macro-image") === 1 && (await texts("#macro-icon-summary"))[0] === "Une image", await texts("#macro-icon-summary"));
await tap("#macro-icon-open");
await tap("[data-icon-tab='image']");
check("l'onglet Image du sélecteur la montre aussi", await count("#icon-picker .image-preview") === 1 && await count("#macro-image-remove") === 1);
const { root } = await page.send("DOM.getDocument", {});
const { nodeId: fileInput } = await page.send("DOM.querySelector", { nodeId: root.nodeId, selector: "#macro-image" });
await page.send("DOM.setFileInputFiles", { nodeId: fileInput, files: [bigPicture] });
await sleep(1800);
const previewSrc = await evaluate(`document.querySelector("#icon-picker .image-preview")?.getAttribute("src") ?? ""`);
check("choisir un fichier l'envoie et change l'aperçu", previewSrc !== "" && !previewSrc.endsWith(imageId), previewSrc);
await tap("#icon-picker-close");
await tap("#macro-submit");
await sleep(900);
const secondLogo = await logoImage();
check("l'image envoyée est réduite à 256 px avant d'arriver sur le PC", secondLogo?.loaded === true && secondLogo.width === 256 && !secondLogo.src.endsWith(imageId), secondLogo);
await tap("#pad-arrange-done");
await tap("#pad-toggle");
await sleep(500);

section("Icônes de Régie : boutons, voies, épaisseur du trait");
const glyphOf = selector => evaluate(`(() => { const glyph = document.querySelector(${JSON.stringify(selector)}); return glyph ? glyph.dataset.icon + (glyph.dataset.outline ? ":trait" : ":plein") : "aucune"; })()`);
check("le rail porte les icônes de Régie", await glyphOf("#settings-open .glyph") === "settings:trait" && await glyphOf("#patch-toggle .glyph") === "link:trait", [await glyphOf("#settings-open .glyph"), await glyphOf("#patch-toggle .glyph")]);
await openRubric("macros");
await tap("#macro-add");
await typeLabel("Parole");
await tap("#macro-icon-open");
check("le sélecteur range les icônes par thème", (await texts("#icon-picker .icon-set-caption")).join("|") === "Régie|Son|Musique|Jeu et discussion|PC et écran|Divers" && await count("[data-icon-choice]") > 65, await count("[data-icon-choice]"));
check("un bouton à impulsion n'a qu'une icône : pas d'emplacement « Allumé »", await count("#icon-slot-on") === 0 && await count("#icon-emojis") === 0);
await page.fill("#icon-search", "Casque");
const found = await evaluate(`[...document.querySelectorAll("[data-icon-choice]")].map(choice => choice.dataset.iconChoice).join("|")`);
check("la recherche retient les icônes par leur nom, sans tenir compte des majuscules", found === "headphones|headset", found);
await page.fill("#icon-search", "zzz");
check("une recherche sans résultat le dit", await count("[data-icon-choice]") === 0 && await visible("#icon-search-empty"));
await page.fill("#icon-search", "");
await tap("#icon-picker-close");
check("le sélecteur fermé, l'éditeur est toujours là", await count("#icon-picker") === 0 && await visible("#macro-form"));

await chooseAction("mute");
await tap("#macro-channels .visibility", 0);
await goStep("look");
await tap("#macro-icon-open");
await tap("[data-icon-choice='mic']");
await tap("#icon-slot-on");
await tap("[data-icon-choice='mic-off']");
const pickerFaces = [await glyphOf("#icon-picker .macro-preview .macro:nth-child(1) .glyph"), await glyphOf("#icon-picker .macro-preview .macro:nth-child(2) .glyph")].join("|");
check("un bouton qui s'allume a deux icônes : en trait au repos, puis celle de l'état allumé", pickerFaces === "mic:trait|mic-off:plein", pickerFaces);
check("le sélecteur ne glisse pas de côté", (await slidesSideways()).length === 0, await slidesSideways());
await tap("#icon-picker-close");
check("la ligne « Icône » résume le choix", (await texts("#macro-icon-summary"))[0] === "Micro · allumé : Micro coupé", await texts("#macro-icon-summary"));
check("l'éditeur en trois étapes ne glisse pas de côté", (await slidesSideways()).length === 0, await slidesSideways());
await submitMacro();
await sleep(700);
await leave("settings");
const paroleGlyph = () => evaluate(`(() => {
  const face = [...document.querySelectorAll("#macro-list .macro")].find(candidate => candidate.textContent.includes("Parole"));
  const glyph = face?.querySelector(".macro-icon .glyph");
  return glyph ? glyph.dataset.icon + (glyph.dataset.outline ? ":trait" : ":plein") : "aucune";
})()`);
check("éteint, le bouton montre son icône en trait", await paroleGlyph() === "mic:trait", await paroleGlyph());
await tapMacro("Parole");
await sleep(600);
check("allumé, il montre l'icône choisie pour cet état", await macroPressed("Parole") === "true" && await paroleGlyph() === "mic-off:plein", await paroleGlyph());
await tapMacro("Parole");
await sleep(600);
check("éteint de nouveau, il revient à la première", await macroPressed("Parole") === "false" && await paroleGlyph() === "mic:trait", await paroleGlyph());

const iconHead = `#strips .channel[data-index="3"] .channel-head`;
await tap(iconHead);
await sheetTab("look");
await tap("#sheet-icon");
check("une voie n'a qu'une icône, et pas d'image", await count("#icon-slot-rest") === 0 && await count("[data-icon-tab]") === 0);
await tap("[data-icon-choice='guitar']");
await tap("#icon-picker-close");
await tap("#sheet-rename");
await sleep(700);
const stripTitle = (await texts(`${iconHead} .channel-title`))[0];
check("l'icône choisie précède le nom de la voie, sur sa tranche et dans son panneau", await glyphOf(`${iconHead} > .channel-icon .glyph`) === "guitar:plein"
  && await glyphOf("#sheet-title .glyph") === "guitar:plein" && !stripTitle.includes("icon:"), [await glyphOf(`${iconHead} > .channel-icon .glyph`), stripTitle]);
await tap("#sheet-icon");
await tap("[data-icon-choice='guitar']");
await tap("#icon-picker-close");
await tap("#sheet-rename");
await sleep(700);
check("toucher l'icône choisie la retire", await count(`${iconHead} > .channel-icon`) === 0 && await count("#sheet-title .glyph") === 0);
await tap("#sheet-close");

const strokeWidth = () => evaluate(`getComputedStyle(document.querySelector("#lock .glyph")).strokeWidth`);
await openRubric("interface");
check("le trait des icônes est normal au départ", await strokeWidth() === "2px" && await evaluate(`document.querySelector("#icon-strokes [aria-checked='true']").dataset.stroke`) === "normal", await strokeWidth());
await tap("#icon-strokes [data-stroke='bold']");
check("« Appuyé » épaissit toutes les icônes", await strokeWidth() === "2.5px", await strokeWidth());
check("la rubrique Interface ne glisse pas de côté", (await slidesSideways()).length === 0, await slidesSideways());
await page.reload();
check("l'épaisseur choisie est retenue sur cet appareil", await strokeWidth() === "2.5px", await strokeWidth());
await openRubric("interface");
await tap("#icon-strokes [data-stroke='thin']");
check("« Fin » les affine", await strokeWidth() === "1.5px", await strokeWidth());
await tap("#icon-strokes [data-stroke='normal']");
await leave("settings");

section("Style, forme et palette des boutons");
const faceNamed = label => `[...document.querySelectorAll("#macro-list .macro")].find(candidate => candidate.textContent.includes(${JSON.stringify(label)}) || candidate.getAttribute("aria-label") === ${JSON.stringify(label)})`;
const lookOf = label => evaluate(`(() => {
  const face = ${faceNamed(label)};
  const style = getComputedStyle(face);
  return [face.dataset.style ?? "", face.dataset.shape ?? "", style.backgroundColor, style.borderTopLeftRadius].join("|");
})()`);
const TRANSPARENT = "rgba(0, 0, 0, 0)";
const paroleAtRest = await lookOf("Parole");
check("au départ, un bouton est plein, à coins doux", paroleAtRest.startsWith("||rgb("), paroleAtRest);
await openRubric("interface");
const chosen = group => evaluate(`document.querySelector("#${group} [aria-checked='true']").dataset.option`);
check("les réglages proposent quatre styles et trois formes, plein et coins doux choisis",
  await count("#pad-styles [role='radio']") === 4 && await count("#pad-shapes [role='radio']") === 3 && await chosen("pad-styles") === "solid" && await chosen("pad-shapes") === "rounded");
await tap("#pad-styles [data-option='outline']");
check("« Contour » vide le fond de tous les boutons du pavé", (await lookOf("Parole")).startsWith(`outline||${TRANSPARENT}|`), await lookOf("Parole"));
check("l'aperçu des réglages suit", await evaluate(`[...document.querySelectorAll(".stroke-preview .macro")].every(face => face.dataset.style === "outline")`));
await tap("#pad-shapes [data-option='pill']");
check("« Gélule » arrondit les boutons à fond", /^outline\|pill\|.*\|999px$/.test(await lookOf("Parole")), await lookOf("Parole"));
check("la rubrique Interface, plus longue, ne glisse toujours pas de côté", (await slidesSideways()).length === 0, await slidesSideways());
await page.reload();
check("le style et la forme du pavé sont retenus sur cet appareil", /^outline\|pill\|/.test(await lookOf("Parole")), await lookOf("Parole"));

// Un bouton peut faire exception.
await openRubric("macros");
await tap("#settings-macros [data-action='edit']", (await texts("#settings-macros li strong")).indexOf("Parole"));
await openMore();
check("un bouton suit le pavé tant qu'on ne lui choisit rien", await picked("macro-style") === "" && await picked("macro-shape") === "" && await count("#macro-style [role='radio']") === 5);
await pick("macro-style", "subtle");
await pick("macro-shape", "square");
const previewStyle = await evaluate(`[...document.querySelectorAll("#macro-preview .macro")].map(face => face.dataset.style + ":" + face.dataset.shape).join("|")`);
check("l'aperçu montre le style et la forme choisis, éteint et allumé", previewStyle === "subtle:square|subtle:square", previewStyle);
const previewWidths = await evaluate(`[...document.querySelectorAll("#macro-preview .macro")].map(face => Math.round(face.getBoundingClientRect().width)).join("|")`);
check("les deux boutons de l'aperçu gardent leur largeur à côté du résumé", previewWidths === "120|120", previewWidths);
await submitMacro();
await sleep(700);
await tap("#macro-add");
await chooseAction("label");
await goStep("look");
await openMore();
check("un titre de zone n'a ni style ni forme", await count("#macro-style") === 0 && await count("#macro-shape") === 0 && await count("#macro-size") === 1);
await tap("#macro-cancel");
await openRubric("interface");
await tap("#pad-styles [data-option='solid']");
await tap("#pad-shapes [data-option='rounded']");
await leave("settings");
check("le pavé revenu au plein, le bouton garde son exception", /^subtle\|square\|rgb\(.*\|4px$/.test(await lookOf("Parole"))
  && await evaluate(`document.querySelectorAll("#macro-list .macro[data-style], #macro-list .macro[data-shape]").length`) === 1, await lookOf("Parole"));
await tapMacro("Parole");
await sleep(600);
const litShadow = await evaluate(`getComputedStyle(${faceNamed("Parole")}).boxShadow`);
check("discret et allumé, il se borde au lieu de se remplir", await macroPressed("Parole") === "true" && litShadow.includes("inset"), litShadow);
await tapMacro("Parole");
await sleep(600);

// La palette d'une page.
await tap("#pad-toggle");
await sleep(700);
const tintOf = label => evaluate(`(() => {
  const face = ${faceNamed(label)};
  return [face.dataset.palette ?? "", getComputedStyle(face).backgroundColor, face.dataset.ink].join("|");
})()`);
await api("/api/macros/save", { index: 41, label: "Teinte libre", mode: "pulse", color: "#123456" });
await sleep(600);
check("sans palette, un bouton rouge a le rouge d'origine", await tintOf("Micro pavé") === "|rgb(229, 72, 77)|dark", await tintOf("Micro pavé"));
await tap("#pad-arrange");
await sleep(300);
check("la palette ne se déplie qu'à la demande", await count("#pad-palettes") === 0);
await tap("#pad-palette");
const paletteChosen = () => chosen("pad-palettes");
check("« Palette » propose six palettes, celle d'origine choisie", await count("#pad-palettes [role='radio']") === 6 && await paletteChosen() === ""
  && (await texts("#pad-palettes b")).join("|") === "Régie|Pastel|Brume|Océan|Braise|Ardoise", await texts("#pad-palettes b"));
await tap("#pad-palettes [data-option='ocean']");
await sleep(700);
check("choisir « Océan » reteinte tout de suite les boutons de la page, encre comprise", await tintOf("Micro pavé") === "ocean|rgb(47, 111, 214)|light" && await paletteChosen() === "ocean", await tintOf("Micro pavé"));
check("un bouton en couleur libre garde la sienne", (await tintOf("Teinte libre")).startsWith("ocean|rgb(18, 52, 86)|"), await tintOf("Teinte libre"));
check("la rangée des palettes ne fait pas glisser le pavé de côté", await evaluate(`document.documentElement.scrollWidth <= innerWidth`));

// Dans l'éditeur, les pastilles sont celles de la palette de la page.
await tap(padButton("Micro pavé").replace(" .macro[", " .macro-cell-face .macro["));
await sleep(500);
const swatchLook = await evaluate(`(() => {
  const swatches = document.getElementById("macro-swatches");
  return [swatches.dataset.palette, getComputedStyle(swatches.querySelector('[data-value="red"]')).backgroundColor, swatches.closest(".field").querySelector("span").textContent].join("|");
})()`);
check("l'éditeur d'un bouton propose les teintes de la palette de sa page, et la nomme", swatchLook === "ocean|rgb(47, 111, 214)|Couleur · palette Océan de la page", swatchLook);
await tap("#macro-cancel");
await sleep(400);

// Chaque page a la sienne.
await tap("#pad-page-add");
await page.type("#pad-page-name", "Nuit");
await tap("#pad-page-save");
await sleep(800);
check("une nouvelle page garde les couleurs d'origine", await paletteChosen() === "", await paletteChosen());
await tap("#pad-palettes [data-option='ember']");
await sleep(600);
await openPage_("Principale");
await sleep(500);
check("chaque page garde sa palette", await paletteChosen() === "ocean" && (await tintOf("Micro pavé")).startsWith("ocean|"), await paletteChosen());
await openPage_("Nuit");
await sleep(400);
check("la palette de la page ouverte est celle qu'on lui a choisie", await paletteChosen() === "ember", await paletteChosen());
await tap("#pad-page-delete");
await tap("#pad-page-delete");
await sleep(900);
await tap("#pad-palettes [data-option='']");
await sleep(600);
check("revenir à « Régie » rend les couleurs d'origine", await tintOf("Micro pavé") === "|rgb(229, 72, 77)|dark", await tintOf("Micro pavé"));
await tap("#pad-arrange-done");
check("le rangement terminé, les palettes se replient", await count("#pad-palettes") === 0);

section("Dossier, bouton conditionnel et verrou de disposition");
// Un dossier ouvert : un cadre sur le pavé, une bande sous lui dans la liste.
const folderOpen = async () => await count("#macro-list .folder-frame, #macro-list .folder-inline") === 1;
const folderItemLabels = () => texts("#macro-list [data-folder-item] .macro-label");
const foldFrame = () => tap("#macro-list .folder-frame-head");
// Le haut de chaque case du pavé, hors boutons d'un dossier ouvert. Les hauteurs se
// mesurent dans la grille, pas à l'écran : ouvrir un dossier peut la faire défiler.
const cellTops = () => evaluate(`(() => {
  const origin = document.querySelector(".macro-grid-board").getBoundingClientRect().top;
  return Object.fromEntries([...document.querySelectorAll("#macro-list .macro-cell:not([data-folder-item])")].map(cell => [cell.dataset.id, Math.round(cell.getBoundingClientRect().top - origin)]));
})()`);
await api("/api/macros/save", { index: 50, label: "Rangé un", mode: "toggle" });
await api("/api/macros/save", { index: 51, label: "Rangé deux", mode: "pulse" });
await sleep(700);
check("avant le dossier, les deux boutons sont sur le pavé", (await padLabels()).includes("Rangé un") && (await padLabels()).includes("Rangé deux"), await padLabels());
await openRubric("macros");
await tap("#macro-add");
await chooseAction("folder");
const folderChoices = () => texts("#macro-folder-items button span");
check("un dossier propose les boutons à ranger, sans les titres de zone", (await folderChoices()).includes("Rangé un") && (await folderChoices()).includes("Rangé deux")
  && await evaluate(`[...document.querySelectorAll("#macro-folder-items button small")].every(detail => detail.textContent !== "Titre de zone" && !detail.textContent.startsWith("Dossier"))`), await folderChoices());
await tap("#macro-next");
check("un dossier vide ne s'enregistre pas : il reste à l'étape des réglages", await editorStep() === "settings", await editorStep());
await tap("#macro-folder-items button", (await folderChoices()).indexOf("Rangé un"));
await tap("#macro-folder-items button", (await folderChoices()).indexOf("Rangé deux"));
await typeLabel("Rangement");
check("le résumé dit ce que contient le dossier", (await texts("#macro-recap-title"))[0] === "Dossier · 2 boutons", await texts("#macro-recap-title"));
await openMore();
check("un dossier se présente comme un bouton, sans appui long ni masquage", await count("#macro-style") === 1 && await count("#macro-hidden") === 0 && await count("#macro-swatches-on") === 0);
await submitMacro();
await sleep(800);
const rowDetail = async label => (await texts("#settings-macros li small"))[(await texts("#settings-macros li strong")).indexOf(label)];
check("la liste des réglages dit où un bouton est rangé", /dans « Rangement »/.test(await rowDetail("Rangé un")) && /^Dossier · 2 boutons/.test(await rowDetail("Rangement")), await rowDetail("Rangé un"));
await tap("#macro-add");
await chooseAction("folder");
check("un bouton déjà rangé n'est pas proposé à un autre dossier", !(await folderChoices()).includes("Rangé un") && !(await folderChoices()).includes("Rangement"), await folderChoices());
await tap("#macro-cancel");
await leave("settings");
await sleep(400);
check("les boutons rangés quittent le pavé, le dossier y prend place", (await padLabels()).includes("Rangement") && !(await padLabels()).includes("Rangé un") && !(await padLabels()).includes("Rangé deux"), await padLabels());
// De quoi remplir la rangée du dossier : au moins un bouton se trouve plus bas que lui.
for (const index of [60, 61, 62, 63, 64, 65]) await api("/api/macros/save", { index, label: `Bas ${index}`, mode: "pulse" });
await sleep(800);
const folded = await cellTops();
const folderGeometry = () => evaluate(`(() => {
  const pile = [...document.querySelectorAll("#macro-list .macro[data-folder]")].find(face => face.textContent.includes("Rangement"));
  const frame = document.querySelector("#macro-list .folder-frame");
  const head = frame?.querySelector(".folder-frame-head");
  const cell = (pile ?? frame).closest(".macro-cell");
  const box = cell.getBoundingClientRect();
  const items = [...document.querySelectorAll("#macro-list [data-folder-item]")].map(item => item.getBoundingClientRect());
  const origin = document.querySelector(".macro-grid-board").getBoundingClientRect();
  const view = document.querySelector(".macro-grid").getBoundingClientRect();
  const others = [...document.querySelectorAll("#macro-list .macro-cell:not([data-folder-item])")].filter(other => other !== cell).map(other => other.getBoundingClientRect());
  return {
    id: cell.dataset.id,
    pile: cell.dataset.pile === "true",
    count: pile?.dataset.count ?? "",
    expanded: (pile ?? head).getAttribute("aria-expanded"),
    title: head?.textContent ?? "",
    top: Math.round(box.top - origin.top),
    left: Math.round(box.left - origin.left),
    bottom: Math.round(box.bottom - origin.top),
    inside: items.length > 0 && items.every(item => item.top >= box.top && item.bottom <= box.bottom && item.left >= box.left && item.right <= box.right),
    covered: others.filter(other => other.left < box.right - 1 && box.left < other.right - 1 && other.top < box.bottom - 1 && box.top < other.bottom - 1).length,
    inView: box.top >= view.top - 1 && box.bottom <= view.bottom + 1,
  };
})()`);
const piled = await folderGeometry();
check("replié, le dossier est une pile qui dit combien de boutons elle range", !(await folderOpen()) && piled.pile && piled.count === "2 boutons" && piled.expanded === "false" && (await folderItemLabels()).length === 0, piled);
await tapMacro("Rangement");
await sleep(1200);
const opened = await folderGeometry();
check("toucher la pile ouvre un cadre à sa place, avec son titre et ses boutons", await folderOpen() && (await folderItemLabels()).join("|") === "Rangé un|Rangé deux"
  && opened.expanded === "true" && !opened.pile && opened.title.includes("Rangement") && opened.title.includes("2 boutons") && opened.inside
  && Math.abs(opened.top - piled.top) < 3 && opened.bottom > piled.bottom, { piled, opened });
const unfolded = await cellTops();
const pushed = Object.keys(folded).filter(id => unfolded[id] !== folded[id]);
check("le cadre pousse vers le bas ce qu'il recouvre, et rien d'autre ne bouge", pushed.length > 0 && opened.covered === 0
  && pushed.every(id => id !== opened.id && unfolded[id] >= opened.bottom) && Object.keys(folded).every(id => pushed.includes(id) || unfolded[id] === folded[id]), { pushed, opened });
check("le cadre est amené à la vue, même quand le dossier est en bas du pavé", opened.inView, opened);
await tap("#macro-list [data-folder-item] .macro", 0);
await sleep(700);
check("un bouton du dossier agit, et le cadre reste ouvert", await pressed("#macro-list [data-folder-item] .macro", 0) === "true" && await folderOpen());
await tap("#macro-list [data-folder-item] .macro", 0);
await sleep(600);
await foldFrame();
await sleep(700);
const refolded = await cellTops();
check("toucher le titre du cadre le replie en pile, et chaque bouton retrouve sa place", !(await folderOpen()) && (await folderGeometry()).pile && Object.keys(folded).every(id => refolded[id] === folded[id]), refolded);
// Dans la liste (vue console), le dossier s'ouvre aussi sur place.
await tap("#pad-toggle");
await sleep(700);
await tapMacro("Rangement");
await sleep(400);
const inlineBand = await evaluate(`(() => {
  const band = document.querySelector("#macro-list .folder-inline");
  return { inline: Boolean(band), after: band?.previousElementSibling?.textContent ?? "", labels: [...(band?.querySelectorAll(".macro-label") ?? [])].map(label => label.textContent).join("|") };
})()`);
check("dans la liste, ses boutons se déplient sous lui et poussent la suite", inlineBand.inline && inlineBand.after.includes("Rangement") && inlineBand.labels === "Rangé un|Rangé deux", inlineBand);
await tap("#pad-toggle");
await sleep(700);
check("ouvert dans la liste, le dossier l'est aussi sur le pavé : un cadre", await count("#macro-list .folder-frame") === 1);
const keptOpen = await evaluate(`localStorage.getItem("regie-open-folders")`);
check("l'appareil retient les dossiers ouverts", keptOpen === opened.id, keptOpen);
await foldFrame();
await sleep(500);
check("replié, l'appareil ne le retient plus", await evaluate(`localStorage.getItem("regie-open-folders")`) === "");

// Bouton conditionnel : une scène.
await api("/api/scenes/save", { name: "Jeu e2e" });
await api("/api/scenes/save", { name: "Calme e2e" });
await sleep(600);
const activeScenes = () => evaluate(`[...document.querySelectorAll("#scenes .scene[aria-current='true']")].map(scene => scene.textContent).join("|")`);
check("la scène qu'on vient d'enregistrer est la scène active, entourée", await activeScenes() === "Calme e2e", await activeScenes());
await openRubric("macros");
await tap("#macro-add");
await goStep("settings");
await page.fill("#macro-index", "52");
await typeLabel("En jeu seulement");
await openMore();
check("un bouton est affiché « Toujours » tant qu'on ne lui met pas de condition", await evaluate(`document.getElementById("macro-show-if").value`) === "" && await count("#macro-show-scene") === 0 && await count("#macro-show-app") === 0);
await page.fill("#macro-show-if", "scene");
check("la condition « scène » propose les scènes enregistrées", (await texts("#macro-show-scene option")).includes("Jeu e2e") && (await texts("#macro-show-scene option")).includes("Calme e2e"), await texts("#macro-show-scene option"));
await page.fill("#macro-show-scene", "Jeu e2e");
await submitMacro();
await sleep(800);
check("la liste des réglages signale un bouton sous condition", /sous condition/.test(await rowDetail("En jeu seulement")), await rowDetail("En jeu seulement"));
await leave("settings");
await sleep(300);
check("sa scène n'est pas active : le bouton n'est pas sur le pavé", !(await padLabels()).includes("En jeu seulement"), await padLabels());
await api("/api/scenes/apply", { name: "Jeu e2e" });
await sleep(700);
check("sa scène rappelée, le bouton apparaît", (await padLabels()).includes("En jeu seulement") && await activeScenes() === "Jeu e2e", await padLabels());
await api("/api/scenes/apply", { name: "Calme e2e" });
await sleep(700);
check("une autre scène rappelée, il s'efface", !(await padLabels()).includes("En jeu seulement"), await padLabels());
await tapMacro("Rangement");
await sleep(500);
await tap("#pad-arrange");
await sleep(400);
check("pendant le rangement, un dossier ouvert se montre en pile", !(await folderOpen()) && (await folderItemLabels()).length === 0 && (await folderGeometry()).pile);
const dormantCells = await evaluate(`[...document.querySelectorAll('#macro-list .macro-cell-face[data-dormant="true"] .macro-label')].map(label => label.textContent).join("|")`);
check("pendant le rangement, le bouton en sommeil reste à portée, estompé", dormantCells === "En jeu seulement", dormantCells);
await tap("#pad-arrange-done");
await sleep(300);

// Bouton conditionnel : une application du PC. La démonstration tient une application pour
// ouverte après un premier lancement, et pour refermée après le suivant.
const demoApp = await evaluate(`fetch("/api/apps").then(response => response.json()).then(({ apps }) => apps[0].id)`);
await api("/api/macros/save", { kind: "app", app: demoApp, label: "Lance appli" });
await api("/api/macros/save", { index: 53, label: "Avec appli", mode: "pulse", showIf: "app", showApp: demoApp });
await sleep(2800);
check("l'application fermée, le bouton qui en dépend n'est pas affiché", !(await padLabels()).includes("Avec appli") && (await padLabels()).includes("Lance appli"), await padLabels());
await tapMacro("Lance appli");
await sleep(2800);
check("l'application ouverte, il apparaît", (await padLabels()).includes("Avec appli"), await padLabels());
await openRubric("macros");
await tap("#settings-macros [data-action='edit']", (await texts("#settings-macros li strong")).indexOf("Avec appli"));
await sleep(600);
check("l'éditeur montre la condition et son application", await evaluate(`document.getElementById("macro-show-if").value + "|" + (document.getElementById("macro-show-app").value === ${JSON.stringify(demoApp)})`) === "app|true"
  && await count("#macro-show-app option") > 2);
await tap("#macro-cancel");

// Verrou de disposition, par appareil.
await openRubric("interface");
check("la disposition n'est pas verrouillée d'origine", await evaluate(`document.getElementById("layout-lock").getAttribute("aria-checked") === "true"`) === false);
await tap("#layout-lock");
check("verrouillée, la rubrique Interface ne glisse pas de côté", await evaluate(`document.getElementById("layout-lock").getAttribute("aria-checked") === "true"`) === true && (await slidesSideways()).length === 0);
await openRubric("channels");
check("verrouillée : « Réorganiser les voies » laisse place à une explication", await count("#reorder-start") === 0 && await count("#reorder-locked") === 1);
await leave("settings");
check("verrouillée : « Organiser » n'est plus proposé sur le pavé", !(await page.visible("#pad-arrange")));
check("le rangement terminé, le cadre du dossier est revenu", await folderOpen());
await foldFrame();
await sleep(400);
await tapMacro("Rangement");
await sleep(500);
check("verrouillée, les boutons et les dossiers marchent toujours", await folderOpen());
await foldFrame();
await page.reload();
await sleep(500);
check("le verrou est retenu sur cet appareil", !(await page.visible("#pad-arrange")));
await openRubric("interface");
await tap("#layout-lock");
await openRubric("channels");
check("déverrouillée, « Réorganiser les voies » revient", await count("#reorder-start") === 1 && await count("#reorder-locked") === 0);
await leave("settings");
check("déverrouillée, « Organiser » revient", await page.visible("#pad-arrange"));

section("Voie épinglée et écran de repos");
await page.device(1080, 810);
await page.reload();
await sleep(900);
if (await evaluate(`document.querySelector("main").classList.contains("is-pad")`)) await tap("#pad-toggle");
await sleep(500);
const firstStrip = await evaluate(`Number(document.querySelector("#strips .channel").dataset.index)`);
const stripsInBank = () => count("#strips .channel");
const stripsBefore = await stripsInBank();
const pinnedIndex = () => evaluate(`Number(document.querySelector("#pinned .channel")?.dataset.index ?? -1)`);
const pinChecked = () => evaluate(`document.getElementById("sheet-pin").getAttribute("aria-pressed") === "true"`);
await tap("#strips .channel-head", 0);
await sleep(400);
check("le panneau d'une voie propose de l'épingler, et rien ne l'est d'origine", await count("#sheet-pin") === 1 && await pinChecked() === false && await pinnedIndex() === -1);
await tap("#sheet-pin");
await tap("#sheet-close");
await sleep(400);
check("épinglée, la voie quitte sa banque pour le bord gauche", await pinnedIndex() === firstStrip && await stripsInBank() === stripsBefore - 1
  && await count(`#strips .channel[data-index="${firstStrip}"]`) === 0, [await pinnedIndex(), await stripsInBank()]);
// Une fenêtre plus étroite, toujours en vue console : les voies ne tiennent plus et défilent.
await page.device(760, 810);
await sleep(500);
await evaluate(`document.getElementById("mixer").scrollLeft = 10000`);
await sleep(400);
const pinnedPlace = await evaluate(`(() => {
  const mixer = document.getElementById("mixer");
  const pinned = document.getElementById("pinned").getBoundingClientRect();
  const scale = document.querySelector("#mixer .scale").getBoundingClientRect();
  return { scrolled: Math.round(mixer.scrollLeft), gap: Math.round(pinned.left - scale.right), scaleLeft: Math.round(scale.left - mixer.getBoundingClientRect().left) };
})()`);
check("les autres voies défilent, elle reste contre l'échelle", pinnedPlace.scrolled > 100 && pinnedPlace.gap === 0 && pinnedPlace.scaleLeft === 0, pinnedPlace);
await page.reload();
await sleep(900);
check("la voie épinglée est retenue sur cet appareil", await pinnedIndex() === firstStrip);
await page.device(390, 844);
await sleep(600);
check("en vue liste rien ne défile de côté : la voie garde sa place", await count("#pinned") === 0 && await count(`#strips .channel[data-index="${firstStrip}"]`) === 1);
await page.device(1080, 810);
await sleep(600);
await tap("#pinned .channel-head");
await sleep(400);
check("son panneau la montre épinglée", await pinChecked() === true);
await tap("#sheet-pin");
await tap("#sheet-close");
await sleep(400);
check("désépinglée, elle retrouve sa banque", await pinnedIndex() === -1 && await stripsInBank() === stripsBefore);

// Écran de repos : à la demande, depuis les réglages.
const restOpen = () => evaluate(`document.getElementById("rest").open`);
const restDelay = () => evaluate(`document.querySelector('#rest-delays [aria-checked="true"]')?.dataset.minutes ?? ""`);
const restPlaying = () => evaluate(`document.querySelector('#rest [data-key="playPause"]').getAttribute("aria-pressed")`);
// On le quitte d'un glissé vers le haut, parti d'un bord où rien ne se touche.
const leaveRest = async () => { await page.drag(12, 420, 12, 160, 6); await sleep(200); };
await openRubric("interface");
check("l'écran de repos est d'origine sur « Jamais »", await restDelay() === "0" && !(await restOpen()), await restDelay());
check("avec l'écran de repos, la rubrique Interface ne glisse pas de côté", (await slidesSideways()).length === 0, await slidesSideways());
await tap("#rest-now");
await sleep(600);
check("« Afficher maintenant » montre l'heure et le morceau en cours, par-dessus les réglages", await restOpen() && /^\d{2}:\d{2}$/.test(await label("#rest-clock"))
  && (await spoken("#rest-title")).length > 0 && await evaluate(`document.elementFromPoint(20, 20).closest("#rest") !== null`), await label("#rest-clock"));
const wasPlaying = await restPlaying();
await tap('#rest [data-key="playPause"]');
await sleep(1500);
check("ses commandes agissent sur le lecteur sans le refermer", await restOpen() && await restPlaying() !== wasPlaying, [wasPlaying, await restPlaying()]);
await tap('#rest [data-key="playPause"]');
await sleep(1200);
await tap("#rest-clock");
await sleep(300);
check("un appui ailleurs ne le referme plus", await restOpen());
await leaveRest();
check("un glissé vers le haut le referme, et l'on retrouve les réglages", !(await restOpen()) && await page.visible("#rest-delays"));
await tap('#rest-delays [data-minutes="5"]');
check("le délai choisi est retenu sur cet appareil", await restDelay() === "5" && await evaluate(`localStorage.getItem("regie-rest-delay")`) === "5", await restDelay());
await leave("settings");
// Sans appui : un délai de trois secondes, posé à la main pour ne pas attendre une minute.
await evaluate(`localStorage.setItem("regie-rest-delay", "0.05")`);
await page.reload();
await sleep(1500);
const restedEarly = await restOpen();
await sleep(2600);
check("sans appui pendant le délai, l'écran de repos s'affiche de lui-même", !restedEarly && await restOpen(), restedEarly);
await leaveRest();
const restedAgainEarly = await restOpen();
await sleep(3600);
check("refermé, il revient après un nouveau délai sans appui", !restedAgainEarly && await restOpen(), restedAgainEarly);
await evaluate(`localStorage.removeItem("regie-rest-delay")`);
await page.reload();
await sleep(900);

// Écran de repos : depuis un bouton du pavé.
await api("/api/macros/save", { kind: "rest", label: "Repos e2e" });
await sleep(700);
await tap("#pad-toggle");
await sleep(800);
check("le bouton d'écran de repos porte une icône de lune sans qu'on la choisisse", await evaluate(`[...document.querySelectorAll("#macro-list .macro[data-rest]")].some(face => face.querySelector("svg.glyph")?.dataset.icon === "moon")`));
await tapMacro("Repos e2e");
await sleep(600);
check("un bouton « Écran de repos » l'affiche depuis le pavé", await restOpen());
await leaveRest();
check("et un glissé rend le pavé", !(await restOpen()) && (await padLabels()).includes("Repos e2e"));

section("Coquille de la tablette : rail, bandeau, groupes de voies, thème");
await page.device(1180, 820);
await page.theme("dark");
await evaluate(`localStorage.clear()`);
await evaluate(`localStorage.setItem("regie-pad-style", "solid")`);
await page.reload();
await hidePairing();
await sleep(800);
const shell = () => evaluate(`(() => {
  const mixer = document.getElementById("mixer");
  return {
    rail: [...document.querySelectorAll(".nav-tab:not([hidden]) span")].map(item => item.textContent).join("|"),
    views: [...document.querySelectorAll("#mix-views button")].map(item => item.textContent).join("|"),
    title: document.getElementById("page-title")?.textContent,
    current: (document.querySelector('#mix-views [aria-pressed="true"]') ?? document.querySelector('.nav-tab[aria-current="page"]') ?? document.querySelector('#settings-open[aria-pressed="true"]'))?.id,
    groups: [...document.querySelectorAll("#mixer .group-caption")].map(caption => caption.textContent).join("|"),
    overflow: mixer.scrollWidth - mixer.clientWidth,
    column: Boolean(document.getElementById("macros")) || Boolean(document.getElementById("splitter")),
    strip: Boolean(document.getElementById("player-strip")),
    theme: document.documentElement.dataset.theme,
    background: getComputedStyle(document.body).backgroundColor,
  };
})()`);
let shellNow = await shell();
check("le bandeau propose trois onglets, et la barre les trois vues du mixage", shellNow.rail === "Pavé|Mixage|Bibliothèque" && shellNow.views === "Faders|Câblage|Applis" && await count(".rail") === 0, shellNow);
check("la console range les voies en trois groupes", shellNow.groups === "Entrées matérielles|Entrées virtuelles|Sorties", shellNow.groups);
check("toutes les voies tiennent sans défiler, sans colonne de boutons", shellNow.overflow === 0 && !shellNow.column, shellNow);
check("la page affichée est dite par la barre et par le rail", shellNow.title === "Mixage" && shellNow.current === "nav-console", shellNow);
await tap("#pad-toggle");
await sleep(500);
shellNow = await shell();
check("Boutons ouvre le pavé", shellNow.title === "Pavé" && shellNow.current === "pad-toggle" && await visible("#macros"), shellNow);
await nav("nav-console");
await sleep(400);
shellNow = await shell();
check("Console y ramène", shellNow.title === "Mixage" && shellNow.current === "nav-console" && !shellNow.column, shellNow);

// Pages pleines : Applications, Scènes et Réglages prennent la place de la vue.
const pageBoxes = () => evaluate(`(() => {
  const box = selector => { const element = document.querySelector(selector); if (!element || element.hidden) return null; const r = element.getBoundingClientRect(); return { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom) }; };
  return {
    title: document.getElementById("page-title")?.textContent,
    current: (document.querySelector('#mix-views [aria-pressed="true"]') ?? document.querySelector('.nav-tab[aria-current="page"]') ?? document.querySelector('#settings-open[aria-pressed="true"]'))?.id ?? "",
    main: box("main"), apps: box("#apps"), scenes: box("#scenes-page"), settings: box("#settings"),
    top: box(".top"), strip: box("#player-strip"),
    dialogs: document.querySelectorAll("dialog[open]").length,
    sideways: document.documentElement.scrollWidth - innerWidth,
  };
})()`);
const fillsStage = (boxes, name) => Boolean(boxes[name]) && boxes[name].left === 0 && boxes[name].top === boxes.top.bottom && boxes[name].bottom === boxes.strip.top && boxes[name].right === innerSize.width;
const innerSize = await evaluate(`({ width: innerWidth, height: innerHeight })`);
// D'autres scènes existent déjà à ce stade : on ne regarde que celles de ce passage.
const pageScenes = async (selector = "#scene-cards .scene-card[data-scene] h3") => (await texts(selector)).filter(name => /^(Page [ABC]|Soirée)$/.test(name)).join("|");
for (const name of ["Page A", "Page B", "Page C"]) await api("/api/scenes/save", { name });
await api("/api/scenes/apply", { name: "Page B" });
await tap("#scenes-open");
await sleep(500);
let pages = await pageBoxes();
check("Scènes est une page : elle prend la place de la console, sans fenêtre ni voile",
  pages.title === "Bibliothèque" && pages.current === "scenes-open" && fillsStage(pages, "scenes") && pages.main === null && pages.dialogs === 0 && pages.sideways === 0, pages);
check("une carte par scène, la scène active mise en avant",
  await pageScenes() === "Page A|Page B|Page C" && await evaluate(`document.querySelector("#scene-cards [data-active='true']")?.dataset.scene`) === "Page B"
  && (await texts("#scene-cards [data-scene='Page B'] .scene-card-badge"))[0] === "Scène active", await sceneNames());
const sceneCard = name => `#scene-cards [data-scene="${name}"]`;
await tap(`${sceneCard("Page A")} [data-action="recall"]`);
await sleep(500);
check("« Rappeler » rappelle la scène de la carte", await evaluate(`document.querySelector("#scene-cards [data-active='true']")?.dataset.scene`) === "Page A" && (await texts("#toast"))[0] === "Scène « Page A » rappelée", await texts("#toast"));
await tap(`${sceneCard("Page C")} [data-action="rename"]`);
await page.fill(`${sceneCard("Page C")} .scene-rename input`, "Page A");
await tap(`${sceneCard("Page C")} .scene-rename button[type="submit"]`);
await sleep(400);
check("un nom déjà pris est refusé, le champ reste ouvert", await visible(`${sceneCard("Page C")} .scene-rename`) && /déjà/.test((await texts("#toast"))[0] ?? ""), await texts("#toast"));
await page.fill(`${sceneCard("Page C")} .scene-rename input`, "Soirée");
await tap(`${sceneCard("Page C")} .scene-rename button[type="submit"]`);
await sleep(500);
check("« Renommer » change le nom de la scène, à sa place", await pageScenes() === "Page A|Page B|Soirée" && (await texts("#toast"))[0] === "Scène « Page C » renommée « Soirée »", [await sceneNames(), await texts("#toast")]);
await tap(`${sceneCard("Page B")} [data-action="save"]`);
check("« Enregistrer ici » demande un second appui", (await texts(`${sceneCard("Page B")} [data-action="save"]`))[0] === "Remplacer ?" && await pageScenes() === "Page A|Page B|Soirée");
await tap(`${sceneCard("Page B")} [data-action="save"]`);
await sleep(500);
check("le second appui remplace la scène par l'état actuel", (await texts("#toast"))[0] === "Scène « Page B » remplacée par l'état actuel" && await evaluate(`document.querySelector("#scene-cards [data-active='true']")?.dataset.scene`) === "Page B", await texts("#toast"));
await tap(`${sceneCard("Soirée")} [data-action="delete"]`);
check("supprimer demande aussi un second appui", (await texts(`${sceneCard("Soirée")} [data-action="delete"]`))[0] === "Supprimer ?" && await pageScenes() === "Page A|Page B|Soirée");
await tap(`${sceneCard("Soirée")} [data-action="delete"]`);
await sleep(500);
check("le second appui supprime la scène", await pageScenes() === "Page A|Page B", await sceneNames());
await tap("#scene-menu");
check("le menu des scènes de la barre reste à portée depuis la page", await pageScenes("#scenes .scene") === "Page A|Page B", await texts("#scenes .scene"));
await tap("#scene-menu");

await nav("apps-open");
await sleep(900);
pages = await pageBoxes();
check("Applications remplace Scènes : une seule page à la fois",
  pages.title === "Mixage" && pages.current === "apps-open" && fillsStage(pages, "apps") && pages.scenes === null && pages.dialogs === 0, pages);
const monitor = () => evaluate(`(() => {
  const line = document.getElementById("apps-monitor");
  return line && { name: line.querySelector("strong").textContent, about: line.querySelector("small").textContent, value: line.querySelector("output").textContent, muted: line.querySelector(".mute").getAttribute("aria-pressed") };
})()`);
let listening = await monitor();
check("la page commence par la sortie d'écoute", listening?.name === "Casque" && /^A1/.test(listening.about) && listening.value === "0,0 dB" && listening.muted === "false", listening);
await page.fill("#apps-monitor input", "-12");
await evaluate(`document.querySelector("#apps-monitor input").dispatchEvent(new PointerEvent("pointerup", { bubbles: true }))`);
await sleep(1200);   // la voie écoute de nouveau le serveur : la valeur affichée est la sienne
listening = await monitor();
const busOnConsole = () => evaluate(`(channel => ({ gain: channel.querySelector(".fader").getAttribute("aria-valuenow"), muted: channel.querySelector(".mute").getAttribute("aria-pressed") }))(document.querySelector('#buses .channel[data-index="0"]'))`);
check("son curseur règle le niveau de la sortie, sur la console aussi", listening.value === "−12,0 dB" && (await busOnConsole()).gain === "-12", [listening, await busOnConsole()]);
await tap("#apps-monitor .mute");
await sleep(1200);
check("son Mute coupe la sortie", (await monitor()).muted === "true" && (await busOnConsole()).muted === "true", await busOnConsole());
await tap("#apps-monitor .mute");
await page.fill("#apps-monitor input", "0");
await evaluate(`document.querySelector("#apps-monitor input").dispatchEvent(new PointerEvent("pointerup", { bubbles: true }))`);
await sleep(600);
check("la liste des applications suit, sous la ligne d'écoute",
  await count("#apps-list .apps-line") === 4 && await evaluate(`document.getElementById("apps-list").getBoundingClientRect().top > document.getElementById("apps-monitor").getBoundingClientRect().bottom`));

await tap("#settings-open");
await sleep(400);
pages = await pageBoxes();
check("« Régie » est une page à deux colonnes : les rubriques à gauche, la rubrique choisie à droite",
  pages.title === "Régie" && pages.current === "settings-open" && fillsStage(pages, "settings") && pages.apps === null
  && await evaluate(`document.querySelector("#settings .settings-tabs").getBoundingClientRect().right <= document.querySelector("#settings .settings-body").getBoundingClientRect().left`), pages);
check("elle n'a que trois rubriques, qui disent ce qu'elles contiennent", (await texts("#settings [role='tab'] small")).length === 3
  && (await texts("#settings [role='tab'] strong")).join("|") === "Régie|Lumières|Aide" && await count("#settings [data-settings-tab='interface']") === 0);
await tap("#settings [data-settings-tab='help']");
await sleep(300);
check("le titre de la colonne suit la rubrique", (await texts("#settings-title"))[0] === "Aide" && await count("#settings [data-settings-panel]:not([hidden])") === 1, await texts("#settings-title"));
await tap("#lock");
await sleep(400);
pages = await pageBoxes();
check("verrouiller quitte la page : la console revient", pages.settings === null && pages.main !== null && pages.title === "Mixage", pages);
await page.hold("#lock", 1100);
await sleep(300);
await nav("apps-open");
await nav("patch-toggle");
await sleep(500);
pages = await pageBoxes();
check("depuis une page, Liens affiche la baie", pages.title === "Mixage" && pages.current === "patch-toggle" && pages.apps === null && await visible("#patch"), pages);
await tap("#settings-open");
await tap("#settings-open");
await sleep(400);
pages = await pageBoxes();
check("quitter une page rend la vue du dessous", pages.title === "Mixage" && pages.settings === null && await visible("#patch"), pages);
await nav("nav-console");
await sleep(300);

// Détail d'une voie : un panneau à droite de la console, qui reste à portée.
const sideBoxes = () => evaluate(`(() => {
  const box = selector => { const element = document.querySelector(selector); if (!element || element.hidden) return null; const r = element.getBoundingClientRect(); return { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom) }; };
  const selected = document.querySelector('.channel[data-selected="true"]');
  return {
    sheet: box("#sheet"), main: box("main"), top: box(".top"), strip: box("#player-strip"),
    aside: document.querySelector("aside#sheet") !== null, dialogs: document.querySelectorAll("dialog[open]").length,
    title: document.getElementById("sheet-title")?.textContent, about: document.getElementById("sheet-name")?.textContent,
    selected: selected ? selected.closest(".bank").id + ":" + selected.dataset.index : null,
    selectedInView: selected ? selected.getBoundingClientRect().right <= document.querySelector("main").getBoundingClientRect().right + 1 : null,
    tabs: [...document.querySelectorAll("#sheet [role='tab']")].map(tab => tab.textContent).join("|"),
    shown: document.querySelector("#sheet [role='tab'][aria-selected='true']")?.dataset.sheetTab,
    panels: [...document.querySelectorAll("#sheet [data-sheet-panel]:not([hidden])")].map(panel => panel.dataset.sheetPanel).join(),
    sideways: document.documentElement.scrollWidth - innerWidth,
  };
})()`);
const inPanel = name => `#sheet [data-sheet-panel="${name}"]`;
await tap(sheetHead("strips", 0));
await sleep(600);
let side = await sideBoxes();
check("le détail d'une voie s'ouvre à droite de la console, sans fenêtre ni voile",
  side.aside && side.dialogs === 0 && side.sheet.left === side.main.right && side.sheet.right === innerSize.width
  && side.sheet.top === side.top.bottom && side.sheet.bottom === side.strip.top && side.sideways === 0, side);
check("il dit de quelle voie il s'agit, et la console l'entoure", side.title === "Micro" && side.about === "IN 1 · entrée matérielle" && side.selected === "strips:0", side);
check("ses réglages sont rangés en rubriques, une seule affichée", side.tabs === "Son|Sorties|Position|Apparence" && side.shown === "sound" && side.panels === "sound", side);
const liseré = await evaluate(`(style => ({ border: style.borderTopColor, bar: style.backgroundImage.includes("gradient"), size: style.backgroundSize }))(getComputedStyle(document.querySelector('#strips .channel[data-index="0"]')))`);
check("le liseré de couleur d'une voie est un trait droit, pas une bordure arrondie", liseré.border === "rgba(0, 0, 0, 0)" && liseré.bar && liseré.size.endsWith("3px"), liseré);
check("Son : les effets préfaits et les effets de la voie, sans la position",
  await count(`${inPanel("sound")} [data-preset]`) >= 3 && await count(`${inPanel("sound")} .link-effect`) === 3 && await count(`${inPanel("sound")} [data-add="position"]`) === 0,
  [await count(`${inPanel("sound")} [data-preset]`), await count(`${inPanel("sound")} .link-effect`)]);
await tap(`${inPanel("sound")} [data-preset="Anti-bruit"]`);
await sleep(600);
check("un message bref s'affiche à côté du panneau, hors de toute fenêtre",
  /^« Anti-bruit » appliqué à /.test(await lastToast()) && await visible("#toast") && await evaluate(`document.getElementById("toast").closest("dialog, aside") === null`), await lastToast());
await tap(`${inPanel("sound")} [data-add="eq"]`);
await tap(`${inPanel("sound")} [data-eq-open]`);
await sleep(700);
check("« Régler les six bandes » ouvre l'égaliseur dans le panneau", await visible("#eq-back") && await count(`${inPanel("sound")} .eq-bands`) === 1 && await count(`${inPanel("sound")} [data-preset]`) === 0);
check("le panneau ne glisse pas de côté, égaliseur ouvert", (await slidesSideways()).length === 0, await slidesSideways());
await tap("#eq-back");
check("« Retour » rend les effets", await count(`${inPanel("sound")} [data-preset]`) >= 3 && !(await visible("#eq-back")));
await tap(`${inPanel("sound")} [data-insert="eq"] .link-effect-remove`);
await tap(`${inPanel("sound")} [data-preset="Neutre"]`);

await tap(`#strips .channel[data-index="0"] .mute`);
await sleep(400);
check("la console reste à portée : un Mute sur la tranche se voit dans le panneau", await pressed("#sheet-mute") === "true" && (await sideBoxes()).sheet !== null);
await tap("#sheet-mute");
await sleep(400);
check("et inversement", await stripMuted(0) === "false");
await sheetTab("routes");
const routesOf = index => texts(`#strips .channel[data-index="${index}"] .channel-routes`);
const routesBefore = (await routesOf(0))[0];
await tap("#sheet-routes .route", 1);
await sleep(500);
check("Sorties : un appui envoie la voie vers une sortie de plus", (await routesOf(0))[0] === routesBefore.replace("A1", "A1A2") && await count(`${inPanel("routes")} .link-effect`) === 4, await routesOf(0));
await tap("#sheet-routes .route", 1);
await sleep(400);

await tap(sheetHead("strips", 5));
await sleep(500);
side = await sideBoxes();
check("toucher le nom d'une autre voie y passe directement, sur la même rubrique",
  side.sheet !== null && side.about === "VAIO · entrée virtuelle" && side.selected === "strips:5" && side.shown === "routes", side);
check("une entrée virtuelle n'a pas d'envoi vers les effets partagés : le panneau le dit", await count(`${inPanel("routes")} .link-effect`) === 0 && await count(`${inPanel("routes")} .link-note`) === 1);
await tap(sheetHead("buses", 5));
await sleep(600);
side = await sideBoxes();
check("le panneau d'une sortie parle d'entrées, et n'a pas de rubrique Position",
  side.tabs === "Son|Entrées|Apparence" && side.about === "B1 · sortie virtuelle" && side.selected === "buses:5" && side.selectedInView, side);
const arriving = () => evaluate(`[...document.querySelectorAll("#sheet-sources .route[aria-pressed='true'] strong")].map(name => name.textContent).join("|")`);
const arrivingBefore = await arriving();
check("Entrées : ce qui arrive dans la sortie", arrivingBefore.split("|").includes("Micro") && !arrivingBefore.split("|").includes("Guitare"), arrivingBefore);
await tap("#sheet-sources .route", 1);
await sleep(500);
check("un appui y fait arriver une entrée de plus, comme sur sa tranche", (await arriving()).split("|").includes("Guitare") && (await routesOf(1))[0].includes("B1"), [await arriving(), await routesOf(1)]);
await tap("#sheet-sources .route", 1);
await sleep(400);

await tap(sheetHead("strips", 1));
await sheetTab("position");
check("Position : la place de la voie dans l'espace, à part des effets", await count(`${inPanel("position")} [data-add="position"]`) + await count(`${inPanel("position")} [data-insert="position"]`) === 1);
await tap("#sheet-pin");
await sleep(500);
side = await sideBoxes();
check("« Épingler », dans l'en-tête, accroche la voie au bord gauche sans fermer le panneau",
  await pinChecked() && (await texts("#sheet-pin"))[0] === "Épinglée" && await pinnedIndex() === 1 && side.selected === "pinned:1", [await texts("#sheet-pin"), side.selected]);
await tap("#sheet-pin");
await sleep(400);
check("un second appui la rend à sa banque", !(await pinChecked()) && await pinnedIndex() === -1);

await tap("#pad-toggle");
await sleep(400);
check("changer de vue referme le panneau", (await sideBoxes()).sheet === null);
await nav("nav-console");
await tap(sheetHead("strips", 0));
await tap("#settings-open");
await sleep(300);
await tap("#settings-open");
await sleep(300);
check("ouvrir une page aussi, et il ne revient pas tout seul", (await sideBoxes()).sheet === null && await visible("#mixer"));
await tap(sheetHead("strips", 0));
await tap("#sheet-close");
check("la croix le referme et rend toute la largeur à la console", (await sideBoxes()).sheet === null && await evaluate(`document.querySelector("main").getBoundingClientRect().right`) === innerSize.width);

// Pavé : style teinté, tuile de voie, tiroir « Ajouter ».
await evaluate(`localStorage.removeItem("regie-pad-style")`);
await api("/api/macros/save", { label: "Teinte essai", kind: "gain", channels: [{ target: "strip", index: 2 }], gain: 0, color: "red", icon: "icon:volume" });
await api("/api/macros/save", { label: "Tuile essai", kind: "strip", channels: [{ target: "strip", index: 3 }] });
await page.reload();
await hidePairing();
await sleep(800);
if (!(await evaluate(`document.querySelector("main").classList.contains("is-pad")`))) await tap("#pad-toggle");
await sleep(700);
// Les essais se font sur la page du pavé où les deux cases viennent d'être posées.
const tileSelector = '#macro-list .strip-tile[data-tile="strips:3"]';
const pressedOrExpanded = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).getAttribute("aria-expanded")`);
const showTilePage = async () => {
  const tabs = await count("#pad-pages [role='tab']");
  for (let index = 0; index < tabs && !(await count(tileSelector)); index++) { await tap("#pad-pages [role='tab']", index); await sleep(400); }
};
await showTilePage();
const tinted = await evaluate(`(() => {
  const face = [...document.querySelectorAll("#macro-list .macro")].find(candidate => candidate.textContent.includes("Teinte essai"));
  const style = getComputedStyle(face);
  return { style: face.dataset.style, background: style.backgroundColor, icon: getComputedStyle(face.querySelector(".macro-icon")).color, text: style.color };
})()`);
check("sur tablette, un pavé que l'on n'a pas réglé est teinté : fond voilé de la couleur, icône franche",
  tinted.style === "tinted" && !tinted.background.includes("229, 72, 77") && tinted.background !== "rgba(0, 0, 0, 0)" && tinted.icon !== tinted.text, tinted);
const tile = () => evaluate(`(() => {
  const tile = document.querySelector('${tileSelector}');
  if (!tile) return null;
  const box = tile.getBoundingClientRect();
  const fader = tile.querySelector(".fader");
  const course = fader.getBoundingClientRect();
  const button = [...document.querySelectorAll("#macro-list .toggle.macro")].find(candidate => candidate.textContent.includes("Teinte essai")).getBoundingClientRect();
  return {
    width: Math.round(box.width), height: Math.round(box.height), button: Math.round(button.height),
    course: Math.round(course.height), x: course.left + course.width * 0.6, y: course.top + course.height / 2,
    orientation: fader.getAttribute("aria-orientation"), gain: Number(fader.getAttribute("aria-valuenow")),
    title: tile.querySelector(".strip-tile-title strong").textContent, about: tile.querySelector(".strip-tile-about small").textContent,
    shown: tile.querySelector(".strip-tile-gain").getAttribute("aria-label"), mute: tile.querySelector(".mute").getAttribute("aria-pressed"),
    marks: tile.querySelectorAll(".strip-tile-scale span").length,
  };
})()`);
let tileNow = await tile();
check("une tuile de voie pose sur le pavé la tranche d'une voie : nom, échelle, fader vertical, niveau, Mute",
  tileNow !== null && tileNow.title === "Tuile essai" && tileNow.about === "IN 4" && tileNow.orientation === "vertical" && tileNow.marks === 7 && tileNow.mute === "false", tileNow);
check("elle naît haute, pour laisser de la course à son fader", tileNow.height > 3 * tileNow.button && tileNow.course > 200, tileNow);
const consoleGain = async index => toNumber((await texts(`#strips .channel[data-index="${index}"] .gain-value`))[0]);
const tileGainBefore = tileNow.gain;
await page.drag(tileNow.x, tileNow.y, tileNow.x, tileNow.y + 46, 23);
await sleep(600);
tileNow = await tile();
check("glisser son fader règle la voie, comme sur la console", tileNow.gain < tileGainBefore - 3 && Math.abs(await consoleGain(3) - tileNow.gain) < 0.05 && tileNow.shown.startsWith(String(tileNow.gain).replace("-", "−").replace(".", ",")),
  [tileGainBefore, tileNow.gain, await consoleGain(3), tileNow.shown]);
await tap(`${tileSelector} .mute`);
await sleep(400);
check("son bouton Mute coupe la voie", (await tile()).mute === "true" && await stripMuted(3) === "true");
await tap(`${tileSelector} .mute`);
await tap(`${tileSelector} .strip-tile-head`);
await sleep(600);
side = await sideBoxes();
check("toucher son en-tête ouvre le détail de la voie, à côté du pavé ; une voie sans nom donné n'y répète pas le sien", side.sheet !== null && side.title === "IN 4" && side.about === "entrée matérielle" && await count(tileSelector) === 1, side);
await tap("#sheet-close");
await api("/api/set", { target: "strip", index: 3, param: "gain", value: tileGainBefore });

await tap("#pad-arrange");
await sleep(400);
check("pendant le rangement, la tuile garde son allure mais ne réagit plus au doigt", await count(`#macro-list .strip-tile-still[inert] .strip-tile`) === 1 && !(await visible("#pad-drawer")));
const padCellsNow = () => count("#macro-list .macro-cell");
const cellsAtStart = await padCellsNow();
await tap("#pad-add");
await sleep(400);
await pick("pad-drawer-tabs", "custom");
const drawerRows = await texts("#pad-drawer h4");
check("« Ajouter » ouvre un tiroir sous la grille, rangé par famille",
  await visible("#pad-drawer") && await pressedOrExpanded("#pad-add") === "true" && ["Voies", "Cases en direct", "Boutons"].every(row => drawerRows.includes(row))
  && await count('#pad-drawer [data-add="strip"]') === 1, drawerRows);
check("le tiroir ne glisse pas de côté", await evaluate(`document.documentElement.scrollWidth - innerWidth`) === 0 && await evaluate(`(drawer => drawer.scrollWidth <= drawer.clientWidth)(document.getElementById("pad-drawer"))`));
await tap('#pad-drawer [data-add="system"]');
await sleep(800);
check("une case sans réglage se pose d'un appui, le tiroir reste ouvert", await padCellsNow() === cellsAtStart + 1 && await lastToast() === "« Charge du PC » posé sur le pavé" && await visible("#pad-drawer"), [cellsAtStart, await padCellsNow(), await lastToast()]);
await tap('#pad-drawer [data-add="strip"]');
await sleep(600);
check("« Fader » ouvre l'éditeur sur les réglages de la tuile, action déjà choisie",
  await evaluate(isOpen("settings")) && await evaluate(`document.querySelector("#macro-form [aria-current='step']").dataset.step`) === "settings" && await visible("#macro-strip-channel"));
await evaluate(`(select => { select.value = "bus:0"; select.dispatchEvent(new Event("change", { bubbles: true })); })(document.getElementById("macro-strip-channel"))`);
await tap("#macro-next");
await sleep(300);
const busName = (await texts(`#buses .channel[data-index="0"] .channel-title`))[0];
check("sans libellé, la tuile portera le nom de sa voie", await evaluate(`document.getElementById("macro-label").placeholder`) === busName && await evaluate(`document.getElementById("macro-label").required`) === false, busName);
await tap("#macro-submit");
await sleep(900);
const busTile = '#macro-list .strip-tile[data-tile="buses:0"]';
check("la tuile d'une sortie se pose sur le pavé, tiroir refermé",
  !(await evaluate(isOpen("settings"))) && await count(busTile) === 1 && (await texts(`${busTile} .strip-tile-title strong`))[0] === busName && !(await visible("#pad-drawer")), await count(busTile));
await tap("#pad-add");
await tap("#pad-add-blank");
await sleep(500);
check("« Autre bouton… » ouvre l'éditeur sur le choix de l'action", await evaluate(`document.querySelector("#macro-form [aria-current='step']").dataset.step`) === "action");
await tap("#macro-cancel");
await sleep(400);
await tap("#pad-arrange-done");
// Sur téléphone, pas de grille : la tuile se réduit à un curseur dans la liste.
await page.device(390, 844);
await sleep(700);
check("sur téléphone, une tuile de voie est un curseur dans la liste", await count(".strip-tile") === 0 && await count('.macro-live[data-live="fader"]') >= 2, await count('.macro-live[data-live="fader"]'));
await page.device(1180, 820);
await sleep(700);
// Ménage : les cases de ce passage quittent le pavé, qui retrouve le style plein des essais suivants.
const essayIds = await evaluate(`[...document.querySelectorAll("#macro-list .macro-cell")].filter(cell => cell.querySelector('.strip-tile[data-tile="strips:3"], .strip-tile[data-tile="buses:0"]') || cell.textContent.includes("Teinte essai")).map(cell => Number(cell.dataset.id))`);
const lastSystem = await evaluate(`Number([...document.querySelectorAll('#macro-list .macro-cell')].filter(cell => cell.querySelector('.macro-live[data-live="system"]')).at(-1)?.dataset.id ?? 0)`);
for (const id of [...essayIds, lastSystem].filter(Boolean)) await api("/api/macros/delete", { id });
await sleep(600);
check("les cases de l'essai quittent le pavé", await count(tileSelector) === 0 && await count(busTile) === 0 && await padCellsNow() === cellsAtStart - 2, [essayIds, lastSystem, cellsAtStart, await padCellsNow()]);
await evaluate(`localStorage.setItem("regie-pad-style", "solid")`);
await nav("nav-console");
await page.reload();
await hidePairing();
await sleep(800);

// Bandeau : le morceau en cours, ses commandes, trois boutons du pavé.
const stripState = () => evaluate(`(() => ({
  title: document.getElementById("strip-title")?.textContent ?? "",
  playing: document.querySelector("#strip-keys [data-key='playPause']")?.getAttribute("aria-pressed"),
  shortcuts: [...document.querySelectorAll("#shortcuts .macro")].map(face => face.textContent).join("|"),
}))()`);
const stripBefore = await stripState();
check("le bandeau montre le morceau en cours", shellNow.strip && stripBefore.title !== "" && await visible("#strip-keys"), stripBefore);
await tap("#strip-keys [data-key='playPause']");
await sleep(900);
const stripToggled = await stripState();
check("lecture ou pause se commande depuis le bandeau", stripToggled.playing !== stripBefore.playing, [stripBefore.playing, stripToggled.playing]);
await tap("#strip-keys [data-key='playPause']");
await sleep(900);
check("le bandeau porte trois boutons du pavé", stripBefore.shortcuts.split("|").length === 3, stripBefore.shortcuts);
await openRubric("interface");
const chips = () => evaluate(`[...document.querySelectorAll("#shortcut-choices button")].map(chip => chip.getAttribute("aria-pressed") + ":" + chip.disabled)`);
const chipsBefore = await chips();
check("les réglages disent lesquels, et n'en laissent pas choisir un quatrième",
  chipsBefore.filter(chip => chip === "true:false").length === 3 && chipsBefore.filter(chip => chip === "false:true").length === chipsBefore.length - 3, chipsBefore);
await evaluate(`document.querySelector("#shortcut-choices button[aria-pressed='true']").click()`);
await sleep(300);
check("un bouton retiré quitte le bandeau", (await stripState()).shortcuts.split("|").length === 2 && (await chips()).every(chip => !chip.endsWith(":true")), await stripState());
check("le choix est retenu sur l'appareil", /^\d+,\d+$/.test(await evaluate(`localStorage.getItem("regie-shortcuts")`)), await evaluate(`localStorage.getItem("regie-shortcuts")`));
check("la rubrique Interface ne glisse toujours pas de côté", (await slidesSideways()).length === 0, await slidesSideways());

// Thème.
await tap("#themes [data-theme-choice='light']");
await sleep(300);
shellNow = await shell();
check("le thème clair se choisit sur l'appareil", shellNow.theme === "light" && shellNow.background === "rgb(238, 240, 243)", shellNow);
await tap("#themes [data-theme-choice='auto']");
await page.theme("light");
await sleep(400);
check("« Comme l'appareil » suit l'appareil", (await shell()).theme === "light");
await page.theme("dark");
await sleep(400);
shellNow = await shell();
check("et revient au sombre avec lui", shellNow.theme === "dark" && shellNow.background === "rgb(14, 17, 20)", shellNow);

// Colonne de boutons, sur demande.
await evaluate(`document.getElementById("console-macros").scrollIntoView({ block: "center" })`);
await tap("#console-macros");
await leave("settings");
await sleep(400);
check("la colonne de boutons revient à droite de la console quand on la demande", await visible("#macro-list") && await visible("#splitter"));
await evaluate(`localStorage.removeItem("regie-console-macros")`);

// Bandeau : rien n'y touche le filet du haut.
const stripGaps = await evaluate(`(() => {
  const strip = document.getElementById("player-strip").getBoundingClientRect();
  // Le lecteur et les raccourcis sont dans une enveloppe sans boîte : ce sont eux qu'on mesure.
  return [...document.querySelectorAll("#player-strip > nav, #player-strip > .strip-content > *")].map(item => Math.round(item.getBoundingClientRect().top - strip.top));
})()`);
check("dans le bandeau, rien ne touche le bord du haut", stripGaps.length > 0 && stripGaps.every(gap => gap >= 8), stripGaps);

// Un groupe réduit à une voie : son titre raccourcit et ne passe pas sur celui du voisin.
const groupCaptions = () => evaluate(`[...document.querySelectorAll("#mixer .group-caption")].map(caption => {
  const box = caption.getBoundingClientRect();
  return { text: caption.textContent, left: Math.round(box.left), right: Math.round(box.right), cut: caption.scrollWidth - caption.clientWidth };
})`);
await api("/api/visibility", { strips: [1, 2, 3, 4], buses: [] });
await sleep(700);
const narrow = await groupCaptions();
check("le titre d'un groupe d'une seule voie raccourcit, sans chevaucher le suivant",
  narrow[0]?.text === "Matériel" && narrow.every((caption, index) => caption.cut <= 0 && (index === 0 || caption.left >= narrow[index - 1].right)), narrow);
await api("/api/visibility", { strips: [], buses: [] });
await sleep(500);

// Pavé rangé pour remplir l'écran : une rangée de trop se resserre, le pavé ne défile pas.
await tap("#pad-toggle");
await sleep(600);
const padFrame = await evaluate(`(() => {
  const frame = document.getElementById("macro-list");
  return {
    height: frame.clientHeight,
    ids: [...frame.querySelectorAll(".macro-cell")].map(cell => Number(cell.dataset.id)),
    page: document.querySelector(".pad-page-tabs [aria-selected='true']")?.textContent ?? "",
  };
})()`);
const fittingRows = Math.floor((padFrame.height - 8 + 10) / 62);   // rangées de 52 px, espacées de 10
const fillPad = async rows => {
  // Le premier bouton tout en bas, les autres serrés en haut : la page fait `rows` rangées.
  const cells = padFrame.ids.map((id, index) => (index === 0
    ? { id, x: 0, y: rows - 1, w: 2, h: 1 }
    : { id, x: ((index - 1) % 6) * 2, y: Math.floor((index - 1) / 6), w: 2, h: 1 }));
  await api("/api/macros/layout", { page: padFrame.page, cells });
  await sleep(700);
  return evaluate(`(() => { const frame = document.getElementById("macro-list"); return frame.scrollHeight - frame.clientHeight; })()`);
};
const padRoom = padFrame.ids.length > 0 && Math.ceil((padFrame.ids.length - 1) / 6) <= fittingRows - 1;
check("un pavé plus haut que l'écran d'une rangée se resserre au lieu de défiler", padRoom && await fillPad(fittingRows + 1) === 0, padFrame);
const tallPad = await fillPad(fittingRows + 6);
check("un pavé bien plus haut défile toujours", padRoom && tallPad > 100, tallPad);
await api("/api/macros/layout", { page: padFrame.page, cells: [] });
await nav("nav-console");
await sleep(400);

// Écran de repos depuis la barre.
await tap("#rest-open");
await sleep(500);
check("la lune de la barre affiche l'écran de repos", await evaluate(`document.getElementById("rest").open`) === true);
await leaveRest();

// Téléphone : rien de la coquille.
await page.device(390, 844);
await page.reload();
await hidePairing();
await sleep(700);
check("sur téléphone, ni rail ni bandeau : les onglets restent",
  await count(".nav-tabs") === 0 && await count("#player-strip") === 0 && await visible(".tabs") && await visible("#settings-open"));
await tap("#settings-open");
await sleep(400);
check("sur téléphone, les réglages restent une fenêtre à six onglets, scènes comprises",
  await evaluate(`document.querySelector("dialog#settings")?.open === true`) && (await texts("#settings [role='tab']")).join(" ") === "Voies Scènes Macros Interface Aide Régie"
  && await count("#scenes-page") === 0, await texts("#settings [role='tab']"));
await openRubric("scenes");
check("on y retrouve les scènes enregistrées", await pageScenes("#settings-scenes li span") === "Page A|Page B", await texts("#settings-scenes li span"));
await leave("settings");

// Version 0.29 : avancer dans le morceau, teinte de la pochette, bouton « un cran », glisser du tiroir.
section("Morceau, cran et glissé du tiroir");
await page.device(1180, 820);
await evaluate(`localStorage.clear()`);
await page.reload();
await hidePairing();
await sleep(800);

// Avancer dans le morceau, depuis le bandeau.
const stripProgress = () => evaluate(`(() => {
  const bar = document.querySelector("#player-strip .strip-progress");
  if (!bar) return null;
  const zone = bar.querySelector(".seek")?.getBoundingClientRect();
  return { role: bar.getAttribute("role"), now: Number(bar.getAttribute("aria-valuenow")), max: Number(bar.getAttribute("aria-valuemax")), zone: zone ? { left: zone.left, width: zone.width, y: zone.top + zone.height / 2 } : null };
})()`);
// Le bandeau n'a qu'un bouton de lecteur, qui passe au suivant : on appuie jusqu'au bon.
const showPlayer = async name => {
  for (let tries = 0; tries < 4 && (await texts("#strip-players button"))[0] !== name; tries += 1) {
    await tap("#strip-players button");
    await sleep(600);
  }
  await sleep(400);
};
await showPlayer("Musique");
let seekBar = await stripProgress();
check("le bandeau propose d'avancer dans le morceau quand le lecteur l'accepte", seekBar?.role === "slider" && seekBar.zone !== null && seekBar.zone.width > 60, seekBar);
await page.drag(seekBar.zone.left + seekBar.zone.width * 0.2, seekBar.zone.y, seekBar.zone.left + seekBar.zone.width * 0.5, seekBar.zone.y, 8);
await sleep(700);
let seekNow = await stripProgress();
check("glisser la barre place la lecture à cet endroit", Math.abs(seekNow.now - seekNow.max / 2) <= 6, seekNow);
await page.drag(seekBar.zone.left + seekBar.zone.width * 0.25, seekBar.zone.y, seekBar.zone.left + seekBar.zone.width * 0.25, seekBar.zone.y, 1);
await sleep(700);
seekNow = await stripProgress();
check("un simple appui sur la barre suffit", Math.abs(seekNow.now - seekNow.max / 4) <= 6, seekNow);
await showPlayer("Navigateur");
seekNow = await stripProgress();
check("un lecteur qui ne se laisse pas placer garde une barre qui ne fait que montrer",
  seekNow?.role === "progressbar" && seekNow.zone === null && await api("/api/media/seek", { position: 1000 }) === 400, seekNow);
await showPlayer("Musique");
check("la position demandée doit tenir dans le morceau", await api("/api/media/seek", { position: 99_000_000 }) === 400 && await api("/api/media/seek", { position: 30_000 }) === 204);

// La case « morceau en cours » et l'écran de repos prennent la teinte de la pochette.
await api("/api/set", { target: "strip", index: 4, param: "gain", value: -10 });
await api("/api/macros/save", { label: "Morceau 29", kind: "value", value: "playing" });
await api("/api/macros/save", { label: "Repos 29", kind: "rest" });
await api("/api/macros/save", { label: "Cran 29", kind: "step", step: 3, channels: [{ target: "strip", index: 4 }] });
await sleep(600);
if (!(await evaluate(`document.querySelector("main").classList.contains("is-pad")`))) await tap("#pad-toggle");
await sleep(700);
const named29 = label => `[...document.querySelectorAll("#macro-list .macro-cell")].find(cell => cell.textContent.includes(${JSON.stringify(label)}))`;
for (let tab = 0, tabs = await count("#pad-pages [role='tab']"); tab < tabs && !(await evaluate(`Boolean(${named29("Cran 29")})`)); tab++) {
  await tap("#pad-pages [role='tab']", tab);
  await sleep(400);
}
await sleep(1200);
const tint = await evaluate(`(() => {
  const cell = [...document.querySelectorAll('#macro-list .macro-live[data-live="playing"]')].at(-1);
  const probe = document.createElement("div");
  probe.style.background = "var(--control)";
  cell.parentElement.append(probe);
  const plain = getComputedStyle(probe).backgroundColor;
  probe.remove();
  return { cover: cell.hasAttribute("data-cover"), value: cell.style.getPropertyValue("--cover"), background: getComputedStyle(cell).backgroundColor, plain, seek: cell.querySelectorAll(".live-progress[role='slider'] .seek").length };
})()`);
check("la case « morceau en cours » prend un voile de la teinte de la pochette", tint.cover && /^rgb\(\d+ \d+ \d+\)$/.test(tint.value) && tint.background !== tint.plain, tint);
check("sa barre aussi se laisse toucher pour avancer", tint.seek === 1, tint);
const pressNamed = async label => {
  const nth = await evaluate(`[...document.querySelectorAll("#macro-list .toggle.macro")].findIndex(button => button.textContent.includes(${JSON.stringify(label)}))`);
  await tap("#macro-list .toggle.macro", nth);
};
await pressNamed("Repos 29");
await sleep(1500);
const restLook = await evaluate(`(rest => ({ open: rest.open, cover: rest.hasAttribute("data-cover"), glow: getComputedStyle(rest).backgroundImage.startsWith("radial-gradient") }))(document.getElementById("rest"))`);
check("l'écran de repos s'éclaire d'une lueur de la même teinte", restLook.open && restLook.cover && restLook.glow, restLook);
await leaveRest();

// Bouton « un cran ».
await pressNamed("Cran 29");
await pressNamed("Cran 29");
await sleep(700);
check("un bouton « un cran » monte sa voie de 3 dB à chaque appui", await consoleGain(4) === -4, await consoleGain(4));
await tap("#pad-arrange");
await sleep(400);
await tap("#pad-add");
await sleep(400);
await pick("pad-drawer-tabs", "custom");
check("le tiroir propose un cran de plus et un cran de moins", await count('#pad-drawer [data-add="step-up"]') === 1 && await count('#pad-drawer [data-add="step-down"]') === 1);

// Glisser une tuile du tiroir sur la grille.
const cellIds = () => evaluate(`[...document.querySelectorAll("#macro-list .macro-cell")].map(cell => Number(cell.dataset.id))`);
const dropNow = () => evaluate(`(() => {
  const drop = document.getElementById("pad-drop");
  if (!drop) return null;
  const box = drop.getBoundingClientRect();
  return { free: drop.dataset.free, left: box.left, top: box.top, width: box.width, height: box.height, ghosts: document.querySelectorAll(".pad-drawer-ghost").length };
})()`);
// Tient une tuile du tiroir au-dessus de la grille, à la première place libre trouvée, sans la lâcher.
const holdOverFreePlace = async chip => {
  const from = await box(`#pad-drawer [data-add="${chip}"]`);
  const frame = await box("#macro-list");
  await page.touch("touchStart", from.x, from.y);
  await page.touch("touchMove", from.x, from.y - 12);
  let spot = null;
  for (const [across, down] of [[0.86, 0.75], [0.86, 0.45], [0.6, 0.75], [0.86, 0.15], [0.4, 0.75], [0.6, 0.45], [0.2, 0.75]]) {
    await page.touch("touchMove", frame.left + frame.width * across, frame.top + frame.height * down);
    await sleep(150);
    spot = await dropNow();
    if (spot?.free === "true") break;
  }
  return spot;
};
const cellAt = spot => evaluate(`[...document.querySelectorAll("#macro-list .macro-cell")].filter(cell => {
  const box = cell.getBoundingClientRect();
  return Math.abs(box.left - ${spot.left}) < 3 && Math.abs(box.top - ${spot.top}) < 3;
}).map(cell => cell.textContent.trim() + "|" + Math.round(cell.getBoundingClientRect().width - ${spot.width}))`);
let idsBefore = await cellIds();
let spot = await holdOverFreePlace("system");
check("tenue au-dessus de la grille, une tuile montre la case où elle tombera", spot?.free === "true" && spot.ghosts === 1 && spot.width > 1.5 * spot.height, spot);
await page.touch("touchEnd");
await sleep(900);
let idsAfter = await cellIds();
const dropped = idsAfter.filter(id => !idsBefore.includes(id));
let landed = await cellAt(spot);
check("lâchée, la case naît à cette place et à sa taille, le tiroir reste ouvert",
  dropped.length === 1 && landed.length === 1 && landed[0].endsWith("|0") && await lastToast() === "« Charge du PC » posé sur le pavé" && await visible("#pad-drawer") && await dropNow() === null, [dropped, landed, await lastToast()]);
// Sur une place prise : la case visée le dit, et rien n'est posé.
const taken = await box(`#macro-list .macro-cell[data-id="${dropped[0]}"]`);
const chipBox = await box('#pad-drawer [data-add="rest"]');
await page.touch("touchStart", chipBox.x, chipBox.y);
await page.touch("touchMove", chipBox.x, chipBox.y - 12);
await page.touch("touchMove", taken.x, taken.y);
await sleep(150);
const refused = await dropNow();
await page.touch("touchEnd");
await sleep(600);
check("une place déjà prise est refusée", refused?.free === "false" && (await cellIds()).length === idsAfter.length && await lastToast() === "Cette place est déjà prise", [refused, await lastToast()]);
// Une tuile à régler : l'éditeur s'ouvre, et le bouton naît là où on l'a lâchée.
spot = await holdOverFreePlace("step-down");
await page.touch("touchEnd");
await sleep(700);
check("une tuile à régler, lâchée sur la grille, ouvre l'éditeur sur ses réglages",
  spot?.free === "true" && await evaluate(isOpen("settings")) && await evaluate(`document.querySelector("#macro-form [aria-current='step']").dataset.step`) === "settings"
  && await picked("macro-step-way") === "down" && await picked("macro-step-size") === "3" && await visible("#macro-channels"), [spot, await picked("macro-step-way"), await picked("macro-step-size")]);
await pick("macro-step-size", "6");
await tap("#macro-channels .toggle", 4);
await typeLabel("Moins 29");
await tap("#macro-submit");
await sleep(900);
landed = await cellAt(spot);
check("le bouton réglé naît à la place choisie", !(await evaluate(isOpen("settings"))) && landed.length === 1 && landed[0].startsWith("Moins 29"), landed);
const made = (await cellIds()).filter(id => !idsBefore.includes(id));
await tap("#pad-arrange-done");
await sleep(400);
await pressNamed("Moins 29");
await sleep(700);
check("le bouton « un cran de moins » baisse sa voie de 6 dB", await consoleGain(4) === -10, await consoleGain(4));

// Ménage : les cases de ce passage quittent le pavé.
const mine = await evaluate(`[...document.querySelectorAll("#macro-list .macro-cell")].filter(cell => cell.textContent.includes(" 29")).map(cell => Number(cell.dataset.id))`);
for (const id of new Set([...mine, ...made])) await api("/api/macros/delete", { id });
await api("/api/set", { target: "strip", index: 4, param: "gain", value: 0 });
await sleep(500);
check("les cases de l'essai quittent le pavé", (await cellIds()).every(id => !made.includes(id) && !mine.includes(id)), [mine, made]);

// Version 0.29.1 : lancement à l'ouverture de session, réglé depuis les réglages.
section("Démarrage avec le PC");
await openRubric("app");
await sleep(300);
const autostart = () => evaluate(`({ on: document.getElementById("autostart").getAttribute("aria-checked") === "true", off: document.getElementById("autostart").disabled, text: document.getElementById("autostart-status").textContent })`);
const startupBefore = await autostart();
check("la rubrique dit que Régie ne démarre pas toute seule", !startupBefore.on && !startupBefore.off && startupBefore.text.includes("à la main"), startupBefore);
await tap("#autostart");
await sleep(400);
const startupOn = await autostart();
check("l'interrupteur active le lancement, et la rubrique le dit", startupOn.on && startupOn.text.includes("démarre avec le PC") && (await texts("#toast"))[0] === "Régie démarrera avec le PC", startupOn);
await tap("#diagnostic-run");
await sleep(1500);
const startupCheck = await evaluate(`[...document.querySelectorAll("#diagnostic-list li")].filter(line => line.textContent.includes("ouverture de session")).map(line => line.dataset.status + " " + line.textContent).join("|")`);
check("le diagnostic confirme que Régie démarre avec le PC", startupCheck.startsWith("ok") && startupCheck.includes("actif"), startupCheck);
await tap("#autostart");
await sleep(400);
const startupOff = await autostart();
check("l'éteindre le retire", !startupOff.on && startupOff.text.includes("à la main"), startupOff);
check("une demande ne porte ni fichier ni argument", await page.api("/api/autostart", { enabled: true, path: "C:/autre.exe" }) === 400);
await leave("settings");

// Version 0.29.2 : le QR code en grand, que l'icône de Régie demande sur le PC.
section("QR code en grand");
const largePairing = () => evaluate(`(dialog => dialog ? { open: dialog.open, qr: dialog.querySelectorAll("svg.qr").length, link: /^http:\\/\\/[^ ]+\\?k=/.test(dialog.querySelector("code")?.textContent ?? "") } : null)(document.getElementById("pairing-large"))`);
check("sans demande, le QR code en grand ne s'affiche pas", await largePairing() === null);
await evaluate(`location.hash = "#appairage"`);
await sleep(500);
const largeShown = await largePairing();
check("la page ouverte sur « #appairage » montre le QR code et le lien en grand", largeShown?.open === true && largeShown.qr >= 1 && largeShown.link, largeShown && { ...largeShown });
await tap("#pairing-large-close");
await sleep(300);
check("refermé, il ne revient pas au rechargement", await largePairing() === null && await evaluate(`location.hash`) === "");

// Version 0.30.0 : bandeau au choix, bouton glissé sur le bandeau, raccourcis et glissé sur l'écran de repos.
section("Bandeau au choix et écran de repos");
const STRIP_KEYS = ["regie-shortcuts", "regie-shortcut-count", "regie-strip-player", "regie-rest-exit", "regie-rest-delay"];
await page.device(1180, 820);
await evaluate(`${JSON.stringify(STRIP_KEYS)}.forEach(key => localStorage.removeItem(key))`);
await api("/api/macros/save", { index: 74, label: "Bandeau A", mode: "pulse" });
await api("/api/macros/save", { index: 75, label: "Bandeau B", mode: "pulse" });
await api("/api/macros/save", { index: 76, label: "Bandeau C", mode: "toggle" });
await api("/api/macros/save", { index: 77, label: "Bandeau D", mode: "pulse" });
await api("/api/macros/save", { label: "Bandeau large", kind: "value", value: "system" });
await page.reload();
await sleep(900);
await hidePairing();
// Le pavé, sur sa première page, en cours de rangement. Un second appui sur le rail le quitterait.
const arrangePad = async () => {
  if (!(await visible("#pad-arrange"))) await tap("#pad-toggle");
  await sleep(700);
  if (await count(".macro-pad [role='tab']")) await tap(".macro-pad [role='tab']");
  await tap("#pad-arrange");
  await sleep(500);
};
await arrangePad();
const stripIds = await evaluate(`Object.fromEntries(["A", "B", "C", "D", "large"].map(name => [name, Number([...document.querySelectorAll("#macro-list .macro-cell")].find(cell => cell.textContent.includes("Bandeau " + name))?.dataset.id)]))`);
check("les boutons de l'essai sont sur le pavé", Object.values(stripIds).every(Number.isInteger), stripIds);
await evaluate(`localStorage.setItem("regie-shortcuts", "${stripIds.A},${stripIds.B}")`);
await page.reload();
await sleep(900);
await hidePairing();

// Le bandeau au choix, dans Réglages › Interface.
const strip = () => evaluate(`(band => ({
  shown: band !== null,
  compact: band?.hasAttribute("data-compact") ?? false,
  player: document.getElementById("strip-title") !== null,
  pills: document.querySelectorAll("#strip-players button").length,
  shortcuts: [...document.querySelectorAll("#shortcuts .macro-label")].map(label => label.textContent).join("|"),
  fits: band ? band.scrollWidth <= band.clientWidth : true,
}))(document.getElementById("player-strip"))`);
await openRubric("interface");
const stripAtFirst = await strip();
check("d'origine : trois raccourcis au plus, le morceau en cours, et le choix du lecteur en un bouton", await evaluate(`document.querySelector('#shortcut-counts [aria-checked="true"]').dataset.count`) === "3"
  && await evaluate(`document.getElementById("strip-player").getAttribute("aria-checked") === "true"`) && stripAtFirst.player && !stripAtFirst.compact && stripAtFirst.pills === 1 && stripAtFirst.shortcuts === "Bandeau A|Bandeau B", stripAtFirst);
await tap('#shortcut-counts [data-count="5"]');
await sleep(300);
for (const name of ["C", "D"]) await evaluate(`document.querySelector('#shortcut-choices button[data-id="${stripIds[name]}"]').click()`);
await sleep(300);
const stripAtFive = await strip();
check("à cinq, le bandeau porte quatre raccourcis sans déborder, en plus serré", stripAtFive.compact && stripAtFive.pills === 1 && stripAtFive.fits
  && stripAtFive.shortcuts === "Bandeau A|Bandeau B|Bandeau C|Bandeau D" && await evaluate(`localStorage.getItem("regie-shortcut-count")`) === "5", stripAtFive);
const titleBefore = (await texts("#strip-title"))[0];
await tap("#strip-players button");
await sleep(1500);
check("ce bouton passe au lecteur suivant", (await texts("#strip-title"))[0] !== titleBefore, [titleBefore, await texts("#strip-title")]);
await tap("#strip-players button");
await sleep(1200);
await tap("#strip-player");
await sleep(300);
const stripAlone = await strip();
check("sans le morceau en cours, le bandeau ne garde que les raccourcis", stripAlone.shown && !stripAlone.player && stripAlone.shortcuts.split("|").length === 4 && await evaluate(`localStorage.getItem("regie-strip-player")`) === "0", stripAlone);
await tap("#strip-player");
await tap('#shortcut-counts [data-count="4"]');
await sleep(300);
check("la rubrique Interface ne glisse pas de côté avec ces réglages", (await slidesSideways()).length === 0, await slidesSideways());
await evaluate(`localStorage.setItem("regie-shortcuts", "${stripIds.A},${stripIds.B}")`);
await page.reload();
await sleep(900);
await hidePairing();

// Un bouton du pavé glissé sur le bandeau, pendant « Organiser ».
await arrangePad();
const slots = () => evaluate(`[...document.querySelectorAll("#shortcuts [data-slot]")].map(slot => slot.dataset.id ?? "-").join(",")`);
const slotBox = slot => box(`#shortcuts [data-slot="${slot}"]`);
const padFace = name => `#macro-list .macro-cell[data-id="${stripIds[name]}"]`;
const dragToSlot = async (from, slot) => {
  const to = await slotBox(slot);
  await page.drag(from.x, from.y, to.x, to.y, 20);
  await sleep(300);
};
check("pendant le rangement, le bandeau montre ses quatre emplacements, vides compris", await slots() === `${stripIds.A},${stripIds.B},-,-`, await slots());
const placeD = await box(padFace("D"));
await dragToSlot(placeD, 0);
const placeDAfter = await box(padFace("D"));
check("un bouton glissé sur un emplacement pris le remplace", await slots() === `${stripIds.D},${stripIds.B},-,-` && await lastToast() === "« Bandeau D » est dans le bandeau", [await slots(), await lastToast()]);
check("il garde sa place sur le pavé", Math.abs(placeDAfter.x - placeD.x) < 2 && Math.abs(placeDAfter.y - placeD.y) < 2, [placeD, placeDAfter]);
await dragToSlot(await box(padFace("C")), 3);
check("sur un emplacement vide, il s'ajoute à la suite", await slots() === `${stripIds.D},${stripIds.B},${stripIds.C},-`, await slots());
await dragToSlot(await box(padFace("large")), 1);
check("une case trop grande pour le bandeau est refusée", await slots() === `${stripIds.D},${stripIds.B},${stripIds.C},-` && await lastToast() === "Cette case ne tient pas dans le bandeau", [await slots(), await lastToast()]);
await dragToSlot(await slotBox(0), 2);
check("deux raccourcis échangent leur place d'un glissé", await slots() === `${stripIds.C},${stripIds.B},${stripIds.D},-`, await slots());
const leaving = await slotBox(1);
await page.drag(leaving.x, leaving.y, leaving.x, leaving.y - 320, 16);
await sleep(300);
check("glissé hors du bandeau, un raccourci le quitte", await slots() === `${stripIds.C},${stripIds.D},-,-` && await lastToast() === "« Bandeau B » quitte le bandeau", [await slots(), await lastToast()]);
check("le choix est retenu sur l'appareil, dans l'ordre", await evaluate(`localStorage.getItem("regie-shortcuts")`) === `${stripIds.C},${stripIds.D}`);
await tap("#pad-arrange-done");
await sleep(400);
check("le rangement terminé, le bandeau montre ces raccourcis", (await strip()).shortcuts === "Bandeau C|Bandeau D", await strip());

// Écran de repos : les raccourcis agissent, un glissé vers le haut le referme.
const resting = () => evaluate(`document.getElementById("rest").open`);
const swipeUp = async distance => { await page.drag(12, 420, 12, 420 - distance, 6); await sleep(200); };
await tap("#rest-open");
await sleep(600);
const restFaces = await evaluate(`[...document.querySelectorAll("#rest-shortcuts .macro-label")].map(label => label.textContent).join("|")`);
check("l'écran de repos reprend les raccourcis du bandeau", await resting() && restFaces === "Bandeau C|Bandeau D" && (await texts("#rest-hint"))[0].includes("Glisse vers le haut"), [restFaces, await texts("#rest-hint")]);
const restToggle = "#rest-shortcuts .macro";   // « Bandeau C », le premier
await tap(restToggle);
await sleep(900);
check("un raccourci agit sans quitter l'écran de repos", await resting() && await pressed(restToggle), await pressed(restToggle));
await tap(restToggle);
await sleep(600);
await tap("#rest-clock");
check("un appui ailleurs ne le referme pas, et l'indication se rappelle", await resting() && await evaluate(`document.getElementById("rest-hint").hasAttribute("data-nudged")`));
await swipeUp(30);
check("un glissé trop court non plus", await resting());
await swipeUp(240);
check("un glissé vers le haut le referme", !(await resting()));
await openRubric("interface");
await tap('#rest-exits [data-exit="tap"]');
await tap("#rest-now");
await sleep(600);
check("au choix, le simple appui revient, et l'indication le dit", await resting() && (await texts("#rest-hint"))[0].includes("Touche l'écran") && await evaluate(`localStorage.getItem("regie-rest-exit")`) === "tap", await texts("#rest-hint"));
await tap("#rest-clock");
await sleep(400);
check("il referme alors l'écran de repos", !(await resting()));
await tap('#rest-exits [data-exit="swipe"]');
await leave("settings");
await evaluate(`${JSON.stringify(STRIP_KEYS)}.forEach(key => localStorage.removeItem(key))`);

// Version 0.31.0 : voies ordonnées par leur nom, menu d'appui long d'une voie, dossiers par glissé sur le pavé.
section("Console au doigt et dossiers par glissé");
await page.device(1180, 820);
await evaluate(`localStorage.removeItem("regie-layout-lock")`);
await api("/api/visibility", { strips: [], buses: [] });
await page.reload();
await sleep(900);
await hidePairing();
if (!(await visible("#strips .channel-head"))) await nav("nav-console");
await sleep(400);

// Le nom d'une voie sert de poignée : un glissé la déplace, sans ouvrir son détail.
const voiceTitles = async () => (await texts("#strips .group[data-family='hardware'] .channel-title")).slice(0, 3);
const headAt = position => `#strips .group[data-family="hardware"] .channel:nth-child(${position + 1}) .channel-head`;
const detailOpen = () => evaluate(isOpen("sheet"));
const titlesBefore = await voiceTitles();
const firstHead = await box(headAt(0));
const thirdHead = await box(headAt(2));
await page.drag(firstHead.x, firstHead.y, thirdHead.x + 6, thirdHead.y, 18);
await sleep(600);
check("glisser une voie par son nom la déplace parmi ses voisines", (await voiceTitles()).join("|") === [titlesBefore[1], titlesBefore[2], titlesBefore[0]].join("|"), [titlesBefore, await voiceTitles()]);
check("ce glissé n'ouvre pas le détail de la voie", !(await detailOpen()));
await tap(headAt(0));
check("un appui sur le nom ouvre toujours le détail", await detailOpen());
await tap("#sheet-close");
await sleep(300);
const backHead = await box(headAt(2));
const frontHead = await box(headAt(0));
await page.drag(backHead.x, backHead.y, frontHead.x - 6, frontHead.y, 18);
await sleep(600);
check("la voie se ramène de la même façon", (await voiceTitles()).join("|") === titlesBefore.join("|"), await voiceTitles());
await evaluate(`localStorage.setItem("regie-layout-lock", "1")`);
await page.reload();
await sleep(900);
await hidePairing();
// (Sans poignée, un glissé sur le nom redevient un défilement de la page : on lit la poignée.)
const isHandle = () => evaluate(`document.querySelector(${JSON.stringify(headAt(0))}).hasAttribute("data-handle")`);
check("disposition verrouillée : le nom n'est plus une poignée", !(await isHandle()));
await evaluate(`localStorage.removeItem("regie-layout-lock")`);
await page.reload();
await sleep(900);
await hidePairing();
check("déverrouillée, il le redevient", await isHandle());

// Appui long sur le nom : le menu de la voie.
const menuHead = index => `#strips .channel[data-index="${index}"] .channel-head`;
const voiceMenu = () => evaluate(`(menu => menu && { index: menu.dataset.index, title: menu.querySelector("strong").textContent })(document.getElementById("channel-menu"))`);
await page.hold(menuHead(2), 800);
const menuShown = await voiceMenu();
check("un appui long sur le nom ouvre le menu de la voie, pas son détail", menuShown?.index === "2" && !(await detailOpen()), menuShown);
await tap('#channel-menu-swatches [data-value="green"]');
await sleep(500);
check("la couleur se choisit dans le menu, qui reste ouvert", await evaluate(`document.querySelector('#strips .channel[data-index="2"]').dataset.color`) === "green" && await voiceMenu() !== null);
await tap("#channel-menu-rename");
await page.type("#channel-menu-label", "Voie 31");
await tap("#channel-menu-save");
await sleep(600);
check("renommer depuis le menu change le nom de la voie et referme le menu", (await texts(`${menuHead(2)} .channel-title`))[0] === "Voie 31" && await voiceMenu() === null, await texts(`${menuHead(2)} .channel-title`));
await page.hold(menuHead(2), 800);
await tap("#channel-menu-pad");
await sleep(600);
check("« Mettre sur le pavé » y pose la tuile de la voie", (await texts("#toast"))[0] === "« Voie 31 » est sur le pavé", await texts("#toast"));
await page.hold(menuHead(3), 800);
await tap("#channel-menu-hide");
await sleep(600);
check("« Masquer la voie » la retire de la console", await count('#strips .channel[data-index="3"]') === 0 && ((await texts("#toast"))[0] ?? "").includes("masquée"), await texts("#toast"));
await page.hold(menuHead(2), 800);
await page.touch("touchStart", 640, 700);
await page.touch("touchEnd");
await sleep(300);
check("un appui à côté referme le menu", await voiceMenu() === null);
await api("/api/visibility", { strips: [], buses: [] });
await api("/api/name", { target: "strip", index: 2, label: "", icon: "" });
await api("/api/color", { target: "strip", index: 2, color: "" });

// Sur le pavé, un bouton lâché sur un autre crée un dossier ; lâché sur un dossier, il s'y range.
await api("/api/macros/save", { index: 66, label: "Nid A", mode: "pulse" });
await api("/api/macros/save", { index: 67, label: "Nid B", mode: "pulse" });
await api("/api/macros/save", { index: 68, label: "Nid C", mode: "pulse" });
await api("/api/macros/save", { kind: "label", label: "Nid titre" });
await sleep(600);
const openArranging = async () => {
  if (!(await visible("#pad-arrange"))) await tap("#pad-toggle");
  await sleep(700);
  if (await count(".macro-pad [role='tab']")) await tap(".macro-pad [role='tab']");
  await tap("#pad-arrange");
  await sleep(500);
};
await openArranging();
const padCellOf = text => evaluate(`[...document.querySelectorAll("#macro-list .macro-cell")].find(cell => cell.textContent.includes(${JSON.stringify(text)}))?.dataset.id ?? null`);
const padBoxOf = async text => box(`#macro-list .macro-cell[data-id="${await padCellOf(text)}"]`);
check("la tuile de la voie est sur le pavé", await padCellOf("Voie 31") !== null);
const nestA = await padBoxOf("Nid A");
const nestB = await padBoxOf("Nid B");
await page.drag(nestB.x, nestB.y, nestA.x, nestA.y, 20);
await sleep(700);
const folderBox = await padBoxOf("Dossier");
check("un bouton lâché sur un autre crée un dossier à sa place, qui les range tous les deux", await padCellOf("Nid A") === null && await padCellOf("Nid B") === null
  && folderBox !== null && Math.abs(folderBox.x - nestA.x) < 3 && Math.abs(folderBox.y - nestA.y) < 3 && (await texts("#toast"))[0].startsWith("Dossier créé"), [folderBox, nestA, await texts("#toast")]);
const nestC = await padBoxOf("Nid C");
await page.touch("touchStart", nestC.x, nestC.y);
for (let step = 1; step <= 20; step++) {
  await page.touch("touchMove", nestC.x + (folderBox.x - nestC.x) * step / 20, nestC.y + (folderBox.y - nestC.y) * step / 20);
  await sleep(14);
}
await sleep(250);
const nestShown = await evaluate(`({ frame: document.getElementById("pad-nest")?.dataset.nesting ?? "", label: document.getElementById("shortcut-ghost")?.textContent ?? "" })`);
await page.touch("touchEnd");
await sleep(700);
check("tenu au-dessus d'un dossier, le bouton annonce où il va se ranger", nestShown.frame === "into" && nestShown.label === "Ranger dans « Dossier »", nestShown);
check("lâché, il est rangé dans le dossier", await padCellOf("Nid C") === null && (await texts("#toast"))[0] === "« Nid C » est rangé dans « Dossier »", await texts("#toast"));
const nestTitle = await padBoxOf("Nid titre");
await page.drag(nestTitle.x, nestTitle.y, folderBox.x, folderBox.y, 20);
await sleep(600);
check("un titre de zone ne se range pas dans un dossier", await padCellOf("Nid titre") !== null);
await tap("#pad-arrange-done");
await sleep(400);
await tap(`#macro-list .macro-cell[data-id="${await padCellOf("Dossier")}"] .macro`);
await sleep(600);
const nested = await texts("#macro-list [data-folder-item] .macro-label");
check("ouvert, le dossier montre les trois boutons rangés dans son cadre", nested.join("|") === "Nid A|Nid B|Nid C" && await count("#macro-list .folder-frame") === 1, nested);

// Version 0.33.0 : tuiles vivantes et boutons préfaits, posés depuis le tiroir « Ajouter ».
section("Tuiles vivantes et boutons préfaits");
await page.device(1180, 820);
for (const name of ["Vif A", "Vif B"]) await api("/api/scenes/save", { name });
await api("/api/scenes/apply", { name: "Vif A" });
await page.reload();
await sleep(900);
await hidePairing();
if (!(await evaluate(`document.querySelector("main").classList.contains("is-pad")`))) await tap("#pad-toggle");
await sleep(600);
await tap("#pad-arrange");
await sleep(400);
await tap("#pad-add");
await sleep(400);
await pick("pad-drawer-tabs", "custom");
const customRows = await texts("#pad-drawer h4");
await pick("pad-drawer-tabs", "ready");
const livingRows = await texts("#pad-drawer h4");
check("le tiroir a deux onglets : ce qui est prêt à poser, et ce qui se règle",
  customRows.join("|") === "Voies|Cases en direct|Boutons" && await picked("pad-drawer-tabs") === "ready" && !(await evaluate(`(drawer => drawer.scrollHeight > drawer.clientHeight + 1)(document.getElementById("pad-drawer"))`)), customRows);
check("« Prêts à poser » commence par les tuiles vivantes et les boutons préfaits",
  livingRows[0] === "Tuiles vivantes" && livingRows[1] === "Boutons préfaits" && await count('#pad-drawer [data-add^="tile-"]') === 6 && await count('#pad-drawer [data-add^="ready-"]') === 8, livingRows);
const livingCells = await count("#macro-list .macro-cell");
const prefabToasts = [];
for (const id of ["tile-scene", "tile-mic", "tile-mixer", "tile-choice", "tile-cough", "ready-louder"]) {
  await tap(`#pad-drawer [data-add="${id}"]`);
  await sleep(700);
  prefabToasts.push((await texts("#toast"))[0] ?? "");
}
check("un préfait se pose d'un appui, le tiroir reste ouvert", await count("#macro-list .macro-cell") === livingCells + 6 && await visible("#pad-drawer"), [livingCells, await count("#macro-list .macro-cell")]);
check("un préfait qui devine ses voies dit lesquelles",
  prefabToasts[0] === "« Scène active » posé sur le pavé" && prefabToasts.slice(1).every(text => /^« .+ » posé, réglé sur « .+ »\. Touche-le pour changer\.$/.test(text)), prefabToasts);
// Largeur et hauteur d'une case, en cases de la grille.
const spanOf = selector => evaluate(`(() => {
  const cell = document.querySelector(${JSON.stringify(selector)})?.closest(".react-grid-item");
  const small = document.querySelector('#macro-list .macro-live[data-live="choice"]')?.closest(".react-grid-item");
  if (!cell || !small) return null;
  const column = (cell.parentElement.getBoundingClientRect().width - 8 - 110) / 12;
  const row = (small.getBoundingClientRect().height - 10) / 2;
  const box = cell.getBoundingClientRect();
  return Math.round((box.width + 10) / (column + 10)) + "x" + Math.round((box.height + 10) / (row + 10));
})()`);
const livingSpans = [await spanOf('.macro-live[data-live="scene"]'), await spanOf('.macro[data-display="live"][data-mode="toggle"]'), await spanOf('.macro-live[data-live="mixer"]'), await spanOf('.macro-live[data-live="choice"]'), await spanOf('.macro[data-display="live"][data-mode="hold"]')];
check("chaque tuile naît à sa taille", livingSpans.join(" ") === "4x4 4x4 6x4 4x2 4x2", livingSpans);
check("pendant le rangement, les tuiles gardent leur allure sans réagir au doigt",
  await count('#macro-list .strip-tile-still[inert] .macro-live[data-live="scene"]') === 1 && await count('#macro-list .strip-tile-still[inert] .mixer-row') === 3 && await count('#macro-list .strip-tile-still[inert] .choice-options [role="radio"]') === 2);
await tap("#pad-drawer-close");
await tap("#pad-arrange-done");
await sleep(600);

// Scène active : son nom en grand, les autres à rappeler d'un appui.
const sceneShown = () => evaluate(`({ big: document.querySelector("#macro-list .live-big")?.textContent, pressed: [...document.querySelectorAll('#macro-list .live-scenes [aria-pressed="true"]')].map(button => button.dataset.scene).join("|") })`);
const sceneBefore = await sceneShown();
await tap('#macro-list .live-scenes [data-scene="Vif B"]');
await sleep(800);
const sceneAfter = await sceneShown();
check("la tuile « Scène active » écrit la scène en grand", sceneBefore.big === "Vif A" && sceneBefore.pressed === "Vif A", sceneBefore);
check("toucher une autre scène la rappelle", sceneAfter.big === "Vif B" && sceneAfter.pressed === "Vif B" && (await texts("#toast"))[0] === "Scène « Vif B » rappelée", sceneAfter);

// Micro : un bouton de coupure qui écrit son état et montre le niveau de sa voie.
const micTile = '#macro-list .macro[data-display="live"][data-mode="toggle"]';
const micShown = () => evaluate(`(tile => ({ state: tile.querySelector(".macro-state").textContent, pressed: tile.getAttribute("aria-pressed"), meter: tile.querySelectorAll(".macro-meter .live-meter-level").length, gain: tile.querySelector(".macro-gain").textContent }))(document.querySelector(${JSON.stringify(micTile)}))`);
const micOpen = await micShown();
await tap(micTile);
await sleep(700);
const micCut = await micShown();
const livingCoughState = await evaluate(`document.querySelector('#macro-list .macro[data-display="live"][data-mode="hold"] .macro-state').textContent + "|" + document.querySelector('#macro-list .macro[data-display="live"][data-mode="hold"] .macro-badge').textContent`);
await tap(micTile);
await sleep(700);
check("la tuile « Micro » écrit « Ouvert », avec le vumètre et le niveau de la voie", micOpen.state === "Ouvert" && micOpen.pressed === "false" && micOpen.meter === 1 && /dB$/.test(micOpen.gain), micOpen);
check("touchée, elle coupe la voie et l'écrit", micCut.state === "Coupé" && micCut.pressed === "true", micCut);
check("« Tousser » suit la même voie, et dit qu'il se tient", livingCoughState === "Coupé|À tenir", livingCoughState);
check("touchée de nouveau, elle rouvre la voie", (await micShown()).state === "Ouvert");

// Mixage : une ligne par voie ; le curseur se glisse sans sauter sous le doigt.
const mixerRow = '#macro-list .mixer-row';
const rowGain = () => evaluate(`Number(document.querySelector(${JSON.stringify(`${mixerRow} .mixer-slider`)}).getAttribute("aria-valuenow"))`);
const sliderBox = await box(`${mixerRow} .mixer-slider`);
const gainAtRest = await rowGain();
await tap(`${mixerRow} .mixer-slider`);
await sleep(500);
const gainTapped = await rowGain();
await page.drag(sliderBox.x - 40, sliderBox.y, sliderBox.x + 40, sliderBox.y, 12);
await sleep(700);
const gainDragged = await rowGain();
check("poser le doigt sur un curseur du mixage ne change pas le niveau", gainTapped === gainAtRest, [gainAtRest, gainTapped]);
check("le glisser vers la droite monte la voie", gainDragged > gainAtRest, [gainAtRest, gainDragged]);
const mixedChannel = await evaluate(`document.querySelector(${JSON.stringify(mixerRow)}).dataset.channel`);
await api("/api/set", { target: "strip", index: Number(mixedChannel.split(":")[1]), param: "gain", value: gainAtRest });
await tap(`${mixerRow} .mixer-mute`);
await sleep(600);
const rowMuted = await evaluate(`document.querySelector(${JSON.stringify(mixerRow)}).dataset.muted + "|" + document.querySelector(${JSON.stringify(`${mixerRow} .mixer-mute`)}).getAttribute("aria-pressed")`);
await tap(`${mixerRow} .mixer-mute`);
await sleep(600);
check("son bouton coupe la voie, puis la rétablit", rowMuted === "true|true" && await evaluate(`document.querySelector(${JSON.stringify(mixerRow)}).dataset.muted`) === "false", rowMuted);

// Écoute : une seule sortie ouverte, celle qu'on touche.
const choices = () => evaluate(`[...document.querySelectorAll('#macro-list .choice-options [role="radio"]')].map(option => option.getAttribute("aria-checked")).join("|")`);
await tap('#macro-list .choice-options [role="radio"]', 1);
await sleep(700);
const secondChosen = await choices();
await tap('#macro-list .choice-options [role="radio"]', 0);
await sleep(700);
const firstChosen = await choices();
check("toucher une sortie de la tuile « Écoute » l'ouvre et coupe l'autre", secondChosen === "false|true" && firstChosen === "true|false", [secondChosen, firstChosen]);
for (const key of await evaluate(`[...document.querySelectorAll('#macro-list .choice-options [role="radio"]')].map(option => option.dataset.choice)`)) {
  await api("/api/set", { target: "bus", index: Number(key.split(":")[1]), param: "mute", value: 0 });
}

// L'éditeur connaît ces tuiles : l'affichage « État en direct », la tuile de mixage, le sélecteur.
await tap("#pad-arrange");
await sleep(400);
await tap(micTile);
await sleep(700);
check("l'éditeur de la tuile « Micro » montre l'affichage « État en direct »", await evaluate(isOpen("settings")) && await picked("macro-display") === "live" && await count("#macro-preview .macro-state") === 2, await picked("macro-display"));
await tap("#macro-cancel");
await sleep(400);
await tap('#macro-list .macro-live[data-live="mixer"]');
await sleep(700);
const mixerEditor = { recap: (await texts("#macro-recap-title"))[0], display: await count("#macro-display") };
await goStep("settings");
await sleep(300);
check("l'éditeur d'une tuile de mixage propose ses voies, pas d'affichage de bouton",
  mixerEditor.recap === "Tuile de mixage · 3 voies" && mixerEditor.display === 0 && await count('#macro-channels [aria-pressed="true"]') === 3 && await visible('[data-action-hint="mixer"]'), mixerEditor);
await tap("#macro-cancel");
await sleep(400);
await tap("#pad-arrange-done");
await sleep(400);

// Version 0.34.0 : animations (étincelles, lumière, chiffres roulants, écran de repos vivant).
section("Animations");
const animated = () => evaluate(`({
  lights: document.querySelectorAll("#macro-list .star-light").length,
  counters: document.querySelectorAll("#macro-list .mixer-gain .counter").length,
  gains: [...document.querySelectorAll("#macro-list .mixer-gain")].map(gain => gain.getAttribute("aria-label")).join("|"),
  sparks: document.querySelectorAll("span.sparks").length,
  stored: localStorage.getItem("regie-animations"),
})`);
// Un doigt qui se pose, sans le relâcher : rien n'est déclenché, seules les étincelles partent.
const sparksAt = selector => evaluate(`(target => {
  target.scrollIntoView({ block: "center" });   // hors de l'écran, il n'y a rien à dessiner
  const box = target.getBoundingClientRect();
  target.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch", clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 }));
  return document.querySelectorAll("span.sparks canvas").length;
})(document.querySelector(${JSON.stringify(selector)}))`);
const toPad = async () => {
  if (await evaluate(isOpen("settings"))) await leave("settings");
  await sleep(300);
  if (!(await evaluate(`document.querySelector("main").classList.contains("is-pad")`))) await tap("#pad-toggle");
  await sleep(500);
};
const switchOn = id => evaluate(`document.getElementById(${JSON.stringify(id)}).getAttribute("aria-checked")`);
const lively = await animated();
check("d'origine, les animations sont en marche : lumière sur ce qui est allumé, chiffres roulants, couche d'étincelles",
  lively.lights >= 1 && lively.counters === 3 && /^[−+]?\d+,\d dB(\|[−+]?\d+,\d dB){2}$/.test(lively.gains) && lively.sparks === 1 && lively.stored === null, lively);
const sceneTile = '#macro-list .macro-live[data-live="scene"]';
const sparkTarget = "#macro-list button.macro:not(.macro-title)";
const flying = [await sparksAt("#pad-arrange"), await sparksAt(sparkTarget)];
await sleep(900);
check("un doigt posé sur un bouton du pavé fait partir des étincelles, qui retombent ; ailleurs, rien",
  flying[0] === 0 && flying[1] === 1 && await count("span.sparks canvas") === 0, [flying, await count("span.sparks canvas")]);
check("la scène en cours porte la lumière, les autres non", await count(`${sceneTile} .live-scenes button[aria-pressed="true"] .star-light`) === 1
  && await count(`${sceneTile} .live-scenes button .star-light`) === 1, await count(`${sceneTile} .live-scenes button .star-light`));
await openRubric("interface");
await sleep(300);
check("la rubrique Interface a deux interrupteurs d'animation, tous deux en marche", await switchOn("animations") === "true" && await switchOn("rest-aurora") === "true"
  && await evaluate(`document.getElementById("animations").tagName + "|" + document.getElementById("animations").getAttribute("role")`) === "BUTTON|switch"
  && (await slidesSideways()).length === 0, [await switchOn("animations"), await switchOn("rest-aurora")]);
await evaluate(`document.getElementById("rest-now").scrollIntoView({ block: "center" })`);
await tap("#rest-now");
await sleep(900);
const livelyRest = await evaluate(`({ aurora: document.querySelectorAll("#rest .rest-aurora canvas").length, digits: document.querySelectorAll("#rest-clock .counter").length })`);
check("l'écran de repos a son fond animé et une horloge dont les chiffres roulent", await restOpen() && livelyRest.aurora === 1 && livelyRest.digits === 2
  && /^\d{2}:\d{2}$/.test(await label("#rest-clock")) && (await spoken("#rest-title")).length > 0, livelyRest);
await leaveRest();
await sleep(400);
await evaluate(`document.getElementById("rest-aurora").scrollIntoView({ block: "center" })`);
await tap("#rest-aurora");
check("le fond animé se coupe à part, et le réglage est retenu", !(await restOpen()) && await switchOn("rest-aurora") === "false" && await evaluate(`localStorage.getItem("regie-rest-aurora")`) === "0");
await tap("#rest-now");
await sleep(700);
check("sans son fond, l'écran de repos garde l'horloge animée", await restOpen() && await count("#rest .rest-aurora") === 0 && await count("#rest-clock .counter") === 2);
await leaveRest();
await sleep(400);
await tap("#rest-aurora");
await evaluate(`document.getElementById("animations").scrollIntoView({ block: "center" })`);
await tap("#animations");
await sleep(300);
check("couper les animations est retenu et grise le fond de l'écran de repos", await switchOn("animations") === "false" && await evaluate(`localStorage.getItem("regie-animations")`) === "0"
  && await evaluate(`document.getElementById("rest-aurora").disabled`), await switchOn("animations"));
await evaluate(`document.getElementById("rest-now").scrollIntoView({ block: "center" })`);
await tap("#rest-now");
await sleep(700);
check("animations coupées, l'écran de repos est fixe : heure en texte, pas de fond", await restOpen() && await count("#rest .rest-aurora") === 0 && await count("#rest-clock .counter") === 0
  && /^\d{2}:\d{2}$/.test((await texts("#rest-clock"))[0]), await texts("#rest-clock"));
await leaveRest();
await sleep(400);
await toPad();
const still = await animated();
check("animations coupées, le pavé est fixe : ni lumière, ni chiffre roulant, ni étincelle, et les niveaux restent lisibles",
  still.lights === 0 && still.counters === 0 && still.sparks === 0 && await sparksAt(sparkTarget) === 0 && still.gains === lively.gains
  && (await texts("#macro-list .mixer-gain")).every(text => /^[−+]?\d+,\d dB$/.test(text)), [still, await texts("#macro-list .mixer-gain")]);
await openRubric("interface");
await evaluate(`document.getElementById("animations").scrollIntoView({ block: "center" })`);
await tap("#animations");
await sleep(300);
await toPad();
const back = await animated();
check("les rallumer remet la lumière et les chiffres roulants", back.lights === lively.lights && back.counters === 3 && back.sparks === 1 && back.stored === "1", back);
// Les sélecteurs élastiques : un appui choisit, et ne valide qu'au clic (rien ne part deux fois).
await tap("#pad-arrange");
await sleep(300);
await tap("#pad-add");
await sleep(500);
const tilesBefore = await count("#macro-list .react-grid-item");
await pick("pad-drawer-tabs", "custom");
await sleep(300);
const onCustom = await picked("pad-drawer-tabs");
await pick("pad-drawer-tabs", "ready");
await sleep(300);
check("le tiroir change d'onglet d'un appui, sans rien poser sur la grille", onCustom === "custom" && await picked("pad-drawer-tabs") === "ready" && await count("#macro-list .react-grid-item") === tilesBefore,
  [onCustom, await picked("pad-drawer-tabs"), tilesBefore, await count("#macro-list .react-grid-item")]);
await tap("#pad-drawer-close");
await tap("#pad-arrange-done");
await sleep(400);

// Version 0.35.0 : passages animés (pages qui glissent, bouton qui devient son éditeur, thème
// en cercle, entrée en cascade, silhouette de chargement).
section("Passages");
// Chaque passage demandé au navigateur est noté : son genre, son sens, ce qui se transforme.
await evaluate(`(() => {
  window.__passes = [];
  const start = document.startViewTransition.bind(document);
  document.startViewTransition = update => {
    const entry = { kind: document.documentElement.dataset.transition };
    window.__passes.push(entry);
    const transition = start(update);
    transition.updateCallbackDone.then(() => {
      entry.way = document.documentElement.dataset.way;
      entry.morph = [...document.querySelectorAll("*")].some(element => element.style.viewTransitionName === "morph");
    });
    transition.ready.then(() => { entry.played = true; }, () => { entry.played = false; });
    transition.finished.then(() => { entry.finished = true; });
    return transition;
  };
})()`);
const passes = () => evaluate(`window.__passes.splice(0)`);
const shownPage = () => evaluate(`document.querySelector('.nav-tabs [aria-current="page"]')?.id + "|" + (document.documentElement.dataset.transition ?? "")`);
const passed = (list, kind, way) => list.length === 1 && list[0].kind === kind && list[0].played === true && list[0].finished === true && (way === undefined || list[0].way === way);
check("le pavé arrive en cascade : chaque case part un peu après la précédente", await evaluate(`[...document.querySelectorAll("#macro-list .react-grid-item")].slice(0, 3).map(item => getComputedStyle(item).animationName + ":" + getComputedStyle(item).animationDelay).join(" ")`) === "rise-in:0s rise-in:0.014s rise-in:0.028s"
  && await evaluate(`document.documentElement.dataset.motion`) === "on");
await tap("#scenes-open");
await sleep(500);
let pass = await passes();
check("aller vers un onglet de droite fait glisser la page dans ce sens, puis tout se remet au repos", await shownPage() === "scenes-open|" && passed(pass, "page", "next"), [await shownPage(), pass]);
await tap("#pad-toggle");
await sleep(500);
pass = await passes();
check("revenir vers la gauche la fait glisser dans l'autre sens", await shownPage() === "pad-toggle|" && passed(pass, "page", "back"), [await shownPage(), pass]);
await nav("nav-console");
await sleep(500);
await passes();
await nav("nav-console");
await sleep(400);
pass = await passes();
check("redemander la page affichée n'anime rien", await shownPage() === "mix-toggle|" && pass.length === 1 && pass[0].played === false, pass);
await tap("#pad-toggle");
await sleep(500);
await passes();
await tap("#pad-arrange");
await sleep(300);
await tap("#macro-list .macro-cell", 0);
await sleep(700);
pass = await passes();
check("pendant le rangement, le bouton touché ouvre son éditeur à côté du pavé, qui reste affiché", await shownSide() === "macros" && await visible("#macro-form") && await visible("#macro-list") && pass.length === 0, [await shownSide(), pass]);
await tap("#macro-cancel");
await sleep(700);
pass = await passes();
check("« Annuler » referme l'éditeur, sans changer de page", await shownSide() === "" && await visible("#macro-list") && pass.length === 0, [await shownSide(), pass]);
await tap("#pad-arrange-done");
await sleep(300);
await sleep(500);
await openRubric("interface");
await sleep(300);
await passes();
const themeAtFirst = await evaluate(`document.querySelector('#themes [aria-checked="true"]').dataset.themeChoice`);
await tap('#themes [data-theme-choice="light"]');
await sleep(800);
pass = await passes();
check("changer de thème étend le nouveau en cercle", await evaluate(`document.documentElement.dataset.theme`) === "light" && passed(pass, "theme"), pass);
await tap(`#themes [data-theme-choice="${themeAtFirst}"]`);
await sleep(800);
await passes();
await evaluate(`document.getElementById("animations").scrollIntoView({ block: "center" })`);
await tap("#animations");
await sleep(300);
await tap("#mix-toggle");
await sleep(400);
await tap("#pad-toggle");
await sleep(400);
pass = await passes();
check("animations coupées, les pages changent d'un coup, sans cascade", await shownPage() === "pad-toggle|" && pass.length === 0 && await evaluate(`document.documentElement.dataset.motion`) === "off"
  && await evaluate(`getComputedStyle(document.querySelector("#macro-list .react-grid-item")).animationName`) === "none", pass);
await openRubric("interface");
await evaluate(`document.getElementById("animations").scrollIntoView({ block: "center" })`);
await tap("#animations");
await sleep(300);
await tap("#pad-toggle");
await sleep(500);
const waiting = await evaluate(`(loading => ({ hidden: loading.hidden, seen: getComputedStyle(loading).visibility, shapes: loading.querySelectorAll(".loading-shape > span, .loading-strips i").length, note: loading.querySelector(".loading-note").textContent.trim() }))(document.getElementById("loading"))`);
check("l'écran d'attente est une silhouette de la console, effacée une fois le PC joint", waiting.hidden && waiting.seen === "hidden" && waiting.shapes === 11 && /^Régie\s*Connexion au PC…$/.test(waiting.note), waiting);

// Version 0.36.0 : le pavé en mouvement (appui qui s'enfonce, naissance et disparition des
// boutons, dossier en éventail, messages empilés qu'on chasse du doigt).
section("Pavé en mouvement");
// Les mouvements joués à la main sont notés : une naissance part de petit, une disparition y va.
await evaluate(`(() => {
  window.__moves = [];
  const animate = Element.prototype.animate;
  Element.prototype.animate = function (keyframes, options) {
    if (Array.isArray(keyframes) && keyframes.length === 2 && this.classList.contains("macro-cell")) {
      window.__moves.push((keyframes[0].scale === 0.6 ? "pop:" : keyframes[1].scale === 0.6 ? "shrink:" : "other:") + this.dataset.id);
    }
    return animate.call(this, keyframes, options);
  };
})()`);
const handMoves = () => evaluate(`window.__moves.splice(0)`);
const gridCellIds = () => evaluate(`[...document.querySelectorAll("#macro-list .react-grid-item.macro-cell")].map(cell => cell.dataset.id)`);
const toastStack = () => evaluate(`({ texts: [...document.querySelectorAll(".toasts .toast")].map(message => message.textContent), newest: document.getElementById("toast")?.textContent ?? null })`);
const pressStyle = await evaluate(`(button => getComputedStyle(button).transitionProperty + "|" + getComputedStyle(button).transitionDuration)(document.querySelector("#macro-list button.macro:not(.macro-live)"))`);
check("un bouton du pavé s'enfonce sous le doigt et revient avec un rebond", pressStyle === "scale|0.34s", pressStyle);
await sleep(2600);   // les messages d'avant s'en vont
await tap("#pad-arrange");
await sleep(300);
await tap("#pad-add");
await sleep(500);
const idsBeforeBirth = await gridCellIds();
await handMoves();
await tap('#pad-drawer [data-add="ready-louder"]');
await tap('#pad-drawer [data-add="ready-quieter"]');
await sleep(300);
const newborn = (await gridCellIds()).filter(id => !idsBeforeBirth.includes(id));
const popMoves = await handMoves();
check("un bouton posé pousse à sa place", newborn.length === 2 && newborn.every(id => popMoves.includes(`pop:${id}`)), [newborn, popMoves]);
const stacked = await toastStack();
check("deux messages s'empilent, le plus récent en bas", stacked.texts.length === 2 && stacked.texts[0] === stacked.newest && stacked.texts[0] !== stacked.texts[1], stacked);
await tap(".toasts .toast", 1);
await sleep(400);
const stackAfterTouch = await toastStack();
check("toucher un message le fait partir, l'autre reste", stackAfterTouch.texts.length === 1 && stackAfterTouch.texts[0] === stacked.newest, stackAfterTouch);
await sleep(2600);
await tap('#pad-drawer [data-add="ready-mic"]');
const swipeBox = await box("#toast");
await page.drag(swipeBox.x, swipeBox.y, swipeBox.x + 170, swipeBox.y, 8);
const stackAfterSwipe = await toastStack();
check("un glissé de côté chasse un message avant son heure", swipeBox !== null && stackAfterSwipe.texts.length === 0, stackAfterSwipe);
newborn.push(...(await gridCellIds()).filter(id => !idsBeforeBirth.includes(id) && !newborn.includes(id)));
await tap("#pad-drawer-close");
await tap("#pad-select");
for (const id of newborn) {
  await evaluate(`document.querySelector('#macro-list .macro-cell[data-id="${id}"]').scrollIntoView({ block: "center" })`);
  await tap(`#macro-list .macro-cell[data-id="${id}"]`);
}
await handMoves();
await tap("#pad-selection-delete");
await tap("#pad-selection-delete");
await sleep(1200);
const shrinkMoves = await handMoves();
check("les boutons supprimés rétrécissent avant de quitter le pavé", newborn.length === 3 && newborn.every(id => shrinkMoves.includes(`shrink:${id}`)) && (await gridCellIds()).every(id => !newborn.includes(id))
  && await lastToast() === "3 boutons supprimés", [newborn, shrinkMoves, await lastToast()]);
if (await count("#pad-select-done")) await tap("#pad-select-done");
await tap("#pad-arrange-done");
await sleep(300);
// Un dossier qui se déplie : ses boutons sortent l'un après l'autre.
for (const label of ["Éventail A", "Éventail B", "Éventail C"]) await api("/api/macros/save", { label, mode: "pulse" });
await sleep(700);
const fanCellIds = await evaluate(`[...document.querySelectorAll("#macro-list .react-grid-item.macro-cell")].filter(cell => cell.textContent.includes("Éventail")).map(cell => Number(cell.dataset.id))`);
await api("/api/macros/save", { label: "Éventail", kind: "folder", items: fanCellIds });
await sleep(900);
await evaluate(`[...document.querySelectorAll('#macro-list .macro-cell[data-pile="true"]')].find(cell => cell.textContent.includes("Éventail")).scrollIntoView({ block: "center" })`);
await evaluate(`[...document.querySelectorAll('#macro-list .macro-cell[data-pile="true"]')].find(cell => cell.textContent.includes("Éventail")).querySelector("button").click()`);
await sleep(200);
const fan = await evaluate(`[...document.querySelectorAll("#macro-list .folder-frame-items > .macro-cell")].map(cell => getComputedStyle(cell).animationName + ":" + getComputedStyle(cell).animationDelay).join(" ")`);
check("déplié, le dossier sort ses boutons en éventail", fanCellIds.length === 3 && fan === "fan-in:0s fan-in:0.035s fan-in:0.07s", [fanCellIds, fan]);
await sleep(500);

// Version 0.37.0 : le son qui se voit (points le long des liens, état d'un bouton qui se
// propage depuis le doigt, barre du morceau sans à-coups, heure qui dérive au repos).
section("Le son qui se voit");
await api("/api/macros/save", { label: "Onde", kind: "mute", channels: [{ target: "strip", index: 1 }] });
await sleep(800);
// Chaque disque de propagation posé dans un bouton est noté.
await evaluate(`(() => {
  window.__spreads = [];
  new MutationObserver(records => {
    for (const record of records) for (const node of record.addedNodes) {
      if (node.nodeType === 1 && node.classList.contains("press-spread")) window.__spreads.push(node.parentElement.textContent.trim() + "|" + node.parentElement.classList.contains("is-spreading"));
    }
  }).observe(document.body, { childList: true, subtree: true });
})()`);
const waveButton = () => evaluate(`(button => button && { pressed: button.getAttribute("aria-pressed"), left: button.querySelectorAll(".press-spread").length, busy: button.classList.contains("is-spreading") })([...document.querySelectorAll("#macro-list button.macro")].find(button => button.textContent.trim() === "Onde"))`);
await evaluate(`[...document.querySelectorAll("#macro-list button.macro")].find(button => button.textContent.trim() === "Onde").scrollIntoView({ block: "center" })`);
const waveAt = (await padLabels()).indexOf("Onde");
await tap("#macro-list .macro", waveAt);
await sleep(700);
const spreadOn = await evaluate(`window.__spreads.splice(0)`);
check("couper une voie depuis un bouton propage la couleur depuis le doigt, puis tout est rangé",
  (await waveButton())?.pressed === "true" && spreadOn.length === 1 && spreadOn[0] === "Onde|true" && (await waveButton()).left === 0 && !(await waveButton()).busy, [await waveButton(), spreadOn]);
await tap("#macro-list .macro", waveAt);
await sleep(700);
const spreadOff = await evaluate(`window.__spreads.splice(0)`);
check("la rouvrir aussi", (await waveButton())?.pressed === "false" && spreadOff.length === 1, [await waveButton(), spreadOff]);
check("la barre du bandeau avance sans à-coups", await evaluate(`getComputedStyle(document.querySelector(".strip-progress-bar span")).transitionDuration`) === "0.5s");
await nav("patch-toggle");
await sleep(900);
const flows = await evaluate(`(() => {
  const paths = [...document.querySelectorAll("#patch .patch-link-flow")];
  const look = path => { const style = getComputedStyle(path); return style.display + ":" + style.animationName + ":" + (path.style.getPropertyValue("--level") !== ""); };
  return { links: document.querySelectorAll("#patch .patch-link").length, flows: paths.length, first: paths[0] && look(paths[0]), second: paths[1] && look(paths[1]),
    muted: [...document.querySelectorAll('#patch .patch-link[data-muted="true"] .patch-link-flow')].every(path => getComputedStyle(path).display === "none") };
})()`);
check("sur la page des liens, deux files de points suivent chaque lien, au niveau de sa voie", flows.links > 0 && flows.flows === flows.links * 2
  && flows.first === "inline:link-flow:true" && flows.second === "inline:link-flow-more:true" && flows.muted, flows);
await evaluate(`document.documentElement.dataset.motion = "off"`);
const flowsOff = await evaluate(`[...document.querySelectorAll("#patch .patch-link-flow")].every(path => getComputedStyle(path).display === "none")`);
await evaluate(`document.documentElement.dataset.motion = "on"`);
check("sans animations, les liens restent de simples traits", flowsOff);
await sleep(500);
await openRubric("interface");
await sleep(300);
await evaluate(`document.getElementById("rest-now").scrollIntoView({ block: "center" })`);
await tap("#rest-now");
await sleep(700);
check("sur l'écran de repos, l'heure dérive lentement", await restOpen() && await evaluate(`getComputedStyle(document.getElementById("rest-clock")).animationName + ":" + getComputedStyle(document.getElementById("rest-clock")).animationDuration`) === "clock-drift:180s");
await leaveRest();
await sleep(400);

// Version 0.37.1 : corrections remontées de l'essai sur l'iPad.
section("Corrections de la v0.37.1");
// Un appui au doigt tel que Safari l'envoie : le clic arrive après le relâchement, avec retard.
const fixLateTap = (selector, far = false) => evaluate(`new Promise(resolve => {
  const target = [...document.querySelectorAll(${JSON.stringify(selector)})].find(element => element.offsetParent !== null);
  const box = target.getBoundingClientRect();
  const at = (x, y) => ({ bubbles: true, pointerId: 41, pointerType: "touch", isPrimary: true, button: 0, clientX: x, clientY: y });
  const x = box.left + box.width / 2, y = box.top + box.height / 2;
  target.dispatchEvent(new PointerEvent("pointerdown", at(x, y)));
  let slipped = "";
  if (${far}) {
    target.dispatchEvent(new PointerEvent("pointermove", at(x + box.width, y + box.height)));
    slipped = target.dataset.slipped ?? "";
    target.dispatchEvent(new PointerEvent("pointerup", at(x + box.width, y + box.height)));
  } else target.dispatchEvent(new PointerEvent("pointerup", at(x, y)));
  setTimeout(() => { target.click(); setTimeout(() => resolve(slipped), 150); }, 140);
})`);
const fixWaveOn = () => evaluate(`[...document.querySelectorAll("#macro-list button.macro")].find(button => button.textContent.trim() === "Onde").getAttribute("aria-pressed")`);
await tap("#pad-toggle");
await sleep(600);
await evaluate(`[...document.querySelectorAll("#macro-list button.macro")].find(button => button.textContent.trim() === "Onde").scrollIntoView({ block: "center" })`);
await evaluate(`[...document.querySelectorAll("#macro-list button.macro")].find(button => button.textContent.trim() === "Onde").id = "wave-button"`);
const fixWaveBefore = await fixWaveOn();
const fixSlip = await fixLateTap("#wave-button", true);
await sleep(400);
check("un appui relâché hors du bouton ne l'actionne pas, et il se relâche à l'écran dès que le doigt sort", fixSlip === "true" && await fixWaveOn() === fixWaveBefore
  && await evaluate(`document.getElementById("wave-button").dataset.slipped ?? ""`) === "", [fixSlip, fixWaveBefore, await fixWaveOn()]);
await fixLateTap("#wave-button");
await sleep(500);
check("relâché dessus, il agit, une seule fois", await fixWaveOn() !== fixWaveBefore, [fixWaveBefore, await fixWaveOn()]);
await fixLateTap("#wave-button");
await sleep(500);
// Un dossier tout en bas du pavé : ouvert, son cadre est amené à la vue.
for (const label of ["Fond A", "Fond B", "Fond C", "Fond D"]) await api("/api/macros/save", { label, mode: "pulse" });
await sleep(700);
const fixDeepIds = await evaluate(`[...document.querySelectorAll("#macro-list .react-grid-item.macro-cell")].filter(cell => cell.textContent.includes("Fond ")).map(cell => Number(cell.dataset.id))`);
await api("/api/macros/save", { label: "Tout en bas", kind: "folder", items: fixDeepIds, cell: { x: 0, y: 30, w: 2, h: 2 } });
await sleep(900);
const fixDeepFolder = `[...document.querySelectorAll("#macro-list .macro-cell")].find(cell => cell.textContent.includes("Tout en bas"))`;
await evaluate(`${fixDeepFolder}.scrollIntoView({ block: "end" })`);
await sleep(300);
await evaluate(`${fixDeepFolder}.querySelector("button").click()`);
await sleep(1300);
const fixDeepFrame = await evaluate(`(() => {
  const frame = ${fixDeepFolder}.getBoundingClientRect(), list = document.getElementById("macro-list").getBoundingClientRect();
  return { open: ${fixDeepFolder}.querySelector(".folder-frame") !== null, bottom: Math.round(frame.bottom), limit: Math.round(list.bottom), height: Math.round(frame.height) };
})()`);
check("un dossier ouvert tout en bas du pavé est amené à la vue, sans dépasser de l'écran", fixDeepFrame.open && fixDeepFrame.height > 150 && fixDeepFrame.bottom <= fixDeepFrame.limit + 1, fixDeepFrame);
await evaluate(`${fixDeepFolder}.querySelector(".folder-frame-head").click()`);
await sleep(800);
// Les interrupteurs des réglages : un appui bascule une fois, même quand le clic arrive en retard.
await sleep(500);
await openRubric("interface");
await sleep(300);
await evaluate(`document.getElementById("layout-lock").scrollIntoView({ block: "center" })`);
const fixLockBefore = await switchOn("layout-lock");
await fixLateTap("#layout-lock");
const fixLockAfter = await switchOn("layout-lock");
await fixLateTap("#layout-lock");
check("un interrupteur bascule d'un appui, même quand le navigateur envoie le clic après coup", fixLockBefore === "false" && fixLockAfter === "true" && await switchOn("layout-lock") === "false",
  [fixLockBefore, fixLockAfter, await switchOn("layout-lock")]);
// Écran de repos : la page entière passe au noir, pour la bande du bas de l'iPad.
await evaluate(`document.getElementById("rest-now").scrollIntoView({ block: "center" })`);
await tap("#rest-now");
await sleep(700);
const fixDarkPage = await evaluate(`document.documentElement.dataset.resting + "|" + getComputedStyle(document.documentElement).backgroundColor + "|" + getComputedStyle(document.body).backgroundColor`);
// Changement de morceau : la barre se place d'un coup, le titre n'arrive qu'une fois.
const fixTitleBefore = await spoken("#rest-title");
await tap('#rest [data-key="next"]');
const fixFreshBar = await evaluate(`document.querySelector("#rest .live-progress")?.dataset.fresh ?? ""`);
await sleep(1900);
const fixTitleAfter = await spoken("#rest-title");
check("au changement de morceau, la barre se place d'un coup puis reprend son glissement, et le titre suit", fixTitleAfter !== fixTitleBefore && fixTitleAfter.length > 0
  && (fixFreshBar === "true" || fixFreshBar === "") && await evaluate(`document.querySelector("#rest .live-progress")?.dataset.fresh ?? ""`) === "", [fixTitleBefore, fixTitleAfter, fixFreshBar]);
await leaveRest();
await sleep(400);
check("sous l'écran de repos la page est noire, puis retrouve son fond", fixDarkPage === "true|rgb(0, 0, 0)|rgb(0, 0, 0)"
  && await evaluate(`document.documentElement.dataset.resting ?? ""`) === "", fixDarkPage);

// Version 0.38.0 : habillage « Verre » (panneaux de verre sur les couleurs de la pochette).
section("Habillage Verre");
const glassLoaded = () => evaluate(`performance.getEntriesByType("resource").some(entry => /glass-layer/.test(entry.name))`);
const glassState = () => evaluate(`({
  skin: document.documentElement.dataset.skin,
  backdrop: document.querySelectorAll(".glass-backdrop").length,
  hosts: document.querySelectorAll("[data-glass-host]").length,
  ready: document.querySelectorAll("[data-glass-host][data-glass-ready]").length,
  stored: localStorage.getItem("regie-skin"),
  chosen: document.querySelector('#skins [aria-checked="true"]')?.dataset.skinChoice ?? null,
})`);
const toInterface = async () => {
  await openRubric("interface");
  await sleep(300);
  await evaluate(`document.getElementById("skins").scrollIntoView({ block: "center" })`);
};
await toInterface();
const plainSkin = await glassState();
check("d'origine, l'habillage est celui de Régie, et le verre n'est pas même chargé",
  plainSkin.skin === "regie" && plainSkin.chosen === "regie" && plainSkin.backdrop === 0 && plainSkin.hosts === 0 && plainSkin.stored === null && !(await glassLoaded()), plainSkin);
await tap('#skins [data-skin-choice="glass"]');
await sleep(2800);
const glassSkin = await glassState();
check("« Verre » pose un fond coloré, met le bandeau en verre, et le choix est retenu",
  glassSkin.skin === "glass" && glassSkin.chosen === "glass" && glassSkin.backdrop === 1 && glassSkin.hosts >= 1 && glassSkin.ready >= 1 && glassSkin.stored === "glass"
  && await glassLoaded() && (await slidesSideways()).length === 0, glassSkin);
check("le fond prend quatre teintes, et le bandeau flotte, détaché du bord", await evaluate(`["--blob-1", "--blob-2", "--blob-3", "--blob-4"].every(name => /^\\d+, \\d+, \\d+$/.test(document.querySelector(".glass-backdrop").style.getPropertyValue(name)))`)
  && await evaluate(`document.getElementById("player-strip").getBoundingClientRect().left`) >= 8);
await tap("#pad-toggle");
await sleep(2800);
const glassPad = await glassState();
check("sur le pavé, les boutons et les tuiles sont en verre", glassPad.ready >= 1
  && await evaluate(`document.querySelectorAll("#macro-list .macro[data-glass-ready], #macro-list .macro-live[data-glass-ready]").length`) >= 1, [glassSkin, glassPad]);
await toInterface();
await tap('#skins [data-skin-choice="regie"]');
await sleep(900);
const backSkin = await glassState();
check("revenir à « Régie » retire le fond et le verre", backSkin.skin === "regie" && backSkin.backdrop === 0 && backSkin.hosts === 0 && backSkin.stored === "regie", backSkin);

// Version 0.39.0 : trois onglets dans le bandeau du bas, les vues du mixage dans la barre du haut.
section("Trois onglets");
const whereNow = () => evaluate(`(() => {
  const shown = id => { const element = document.getElementById(id); return Boolean(element) && !element.hidden && getComputedStyle(element).display !== "none" && element.getBoundingClientRect().height > 0; };
  return {
    title: document.getElementById("page-title").textContent,
    tab: document.querySelector('.nav-tab[aria-current="page"]')?.id ?? "",
    view: document.querySelector('#mix-views [aria-pressed="true"]')?.id ?? "",
    views: document.querySelectorAll("#mix-views button").length,
    panes: ["mixer", "patch", "apps", "scenes-page", "settings", "macro-list"].filter(shown).join("|"),
  };
})()`);
const goTab = async id => { await tap(`#${id}`); await sleep(500); return whereNow(); };
if (await evaluate(isOpen("settings"))) await leave("settings");
await sleep(400);
let where = await goTab("mix-toggle");
check("trois onglets dans le bandeau, plus de rail, et la page part du bord de l'écran", (await texts(".nav-tab:not([hidden]) span")).join("|") === "Pavé|Mixage|Bibliothèque"
  && await count(".rail") === 0 && await evaluate(`Math.round(document.querySelector(".stage").getBoundingClientRect().left)`) === 0, await texts(".nav-tab span"));
await tap("#nav-console");
await sleep(400);
where = await whereNow();
check("« Mixage » s'ouvre sur les faders, avec ses trois vues dans la barre", where.title === "Mixage" && where.tab === "mix-toggle" && where.view === "nav-console" && where.views === 3 && where.panes === "mixer", where);
where = await goTab("patch-toggle");
check("« Câblage » montre les liens sans quitter l'onglet", where.title === "Mixage" && where.tab === "mix-toggle" && where.view === "patch-toggle" && where.panes === "patch", where);
where = await goTab("patch-toggle");
check("un second appui sur « Câblage » ramène aux faders", where.view === "nav-console" && where.panes === "mixer", where);
where = await goTab("apps-open");
check("« Applis » montre le volume des applications", where.tab === "mix-toggle" && where.view === "apps-open" && where.panes === "apps", where);
where = await goTab("pad-toggle");
check("« Pavé » montre les boutons, sans les vues du mixage", where.title === "Pavé" && where.tab === "pad-toggle" && where.views === 0 && where.panes === "macro-list", where);
where = await goTab("pad-toggle");
check("l'onglet déjà affiché ne fait rien de plus", where.tab === "pad-toggle" && where.panes === "macro-list", where);
where = await goTab("mix-toggle");
check("revenir à « Mixage » rouvre la dernière vue regardée", where.view === "apps-open" && where.panes === "apps", where);
where = await goTab("scenes-open");
check("« Bibliothèque » range les scènes", where.title === "Bibliothèque" && where.tab === "scenes-open" && where.views === 0 && where.panes === "scenes-page", where);
await tap("#look-open");
await sleep(500);
where = await whereNow();
check("le pinceau ouvre l'apparence à côté de la page, qui reste affichée", where.title === "Bibliothèque" && where.tab === "scenes-open" && where.panes === "scenes-page|settings" && await shownSide() === "interface"
  && await pressed("#look-open") === "true" && await pressed("#settings-open") === "false", [where, await shownSide()]);
await tap("#look-open");
await sleep(400);
check("un second appui la referme", await shownSide() === "" && (await whereNow()).panes === "scenes-page" && await pressed("#look-open") === "false");
await tap("#settings-open");
await sleep(500);
where = await whereNow();
check("la roue ouvre la page « Régie », aucun onglet n'étant alors en cours", where.title === "Régie" && where.tab === "" && where.panes === "settings" && await shownSide() === "" && await pressed("#settings-open") === "true", where);
await tap("#settings-open");
await sleep(500);
where = await whereNow();
check("un second appui sur la roue rend la vue quittée", where.title !== "Régie" && where.panes !== "settings" && await pressed("#settings-open") === "false", where);
where = await goTab("mix-toggle");
await tap("#nav-console");
await sleep(400);
const band = await evaluate(`(() => {
  const strip = document.getElementById("player-strip"), bar = document.querySelector("#player-strip .strip-progress-bar");
  return { overflow: strip.scrollWidth - strip.clientWidth, height: Math.round(strip.getBoundingClientRect().height), choice: document.querySelector("#strip-players")?.dataset.compact ?? "", bar: bar ? Math.round(bar.getBoundingClientRect().width) : 0,
    first: strip.querySelector(":scope > nav") !== null, top: Math.round(document.querySelector(".top-wide").scrollWidth - document.querySelector(".top-wide").clientWidth) };
})()`);
check("le bandeau garde le lecteur et les raccourcis à côté des onglets, sans déborder ni grandir", band.first && band.overflow === 0 && band.top === 0 && band.choice === "true" && band.bar >= 40 && band.height <= 65, band);

// Version 0.40.0 : les réglages éclatés. L'apparence, les voies affichées et les boutons
// s'ouvrent à côté de la page ; la roue ne garde que la page « Régie » et l'aide.
section("Réglages éclatés");
const sideNow = () => evaluate(`(() => {
  const side = document.querySelector("aside#settings"), full = document.querySelector("section#settings");
  const shown = element => Boolean(element) && !element.hidden;
  return {
    side: shown(side) ? side.dataset.side : "",
    width: shown(side) ? Math.round(side.getBoundingClientRect().width) : 0,
    title: shown(side) ? side.querySelector("#settings-title").textContent : "",
    top: shown(side) ? side.querySelector(".settings-body").scrollTop : 0,
    rubrics: shown(full) ? [...full.querySelectorAll("[role='tab']")].map(tab => tab.dataset.settingsTab).join("|") : "",
    page: document.getElementById("page-title").textContent,
    ids: document.querySelectorAll("#settings").length,
  };
})()`);
await nav("nav-console");
await sleep(400);
await tap("#look-open");
await sleep(500);
let sideState = await sideNow();
check("l'apparence s'ouvre à droite de la console, qui reste affichée et garde son titre", sideState.side === "interface" && sideState.title === "Apparence" && sideState.page === "Mixage"
  && sideState.width >= 380 && sideState.width <= 420 && sideState.ids === 1 && await visible("#mixer") && await visible("#themes"), sideState);
await evaluate(`document.querySelector("aside#settings .settings-body").scrollTop = 400`);
await tap("#channels-open");
await sleep(500);
sideState = await sideNow();
check("« Voies affichées » prend sa place, depuis le haut", sideState.side === "channels" && sideState.title === "Voies affichées" && sideState.top === 0 && sideState.ids === 1
  && await pressed("#channels-open") === "true" && await pressed("#look-open") === "false", sideState);
const stripsShown = () => count("#strips .channel");
const sideStripsBefore = await stripsShown();
await tap('aside#settings [data-settings-panel="channels"] .toggle.visibility');
await sleep(500);
const stripsHidden = await stripsShown();
await tap('aside#settings [data-settings-panel="channels"] .toggle.visibility');
await sleep(500);
check("masquer une voie se voit aussitôt sur la console d'à côté, et la remettre aussi", stripsHidden === sideStripsBefore - 1 && await stripsShown() === sideStripsBefore, [sideStripsBefore, stripsHidden, await stripsShown()]);
await tap("#settings-close");
await sleep(300);
check("la croix referme le panneau", (await sideNow()).side === "" && await pressed("#channels-open") === "false");
await tap("#pad-toggle");
await sleep(500);
check("hors de la console, « Voies affichées » n'est plus dans la barre", await count("#channels-open") === 0);
await tap("#pad-arrange");
await sleep(300);
await tap("#pad-list");
await sleep(500);
sideState = await sideNow();
check("pendant le rangement, « Liste » ouvre la liste des boutons à côté du pavé", sideState.side === "macros" && sideState.title === "Boutons" && sideState.page === "Pavé" && await visible("#macro-browser")
  && await count("#settings-macros li") >= 1 && await visible("#macro-list"), sideState);
await tap("#settings-macros [data-action='edit']");
await sleep(500);
check("« Modifier » y ouvre l'éditeur", await visible("#macro-form") && !(await visible("#macro-browser")) && (await sideNow()).side === "macros");
await tap("#macro-cancel");
await sleep(400);
check("« Annuler » ramène à la liste", await visible("#macro-browser") && (await sideNow()).side === "macros");
await tap("#settings-close");
await sleep(300);
await tap("#macro-list .macro-cell", 0);
await sleep(600);
check("toucher un bouton ouvre son éditeur à côté du pavé", (await sideNow()).side === "macros" && await visible("#macro-form") && await visible("#macro-list"));
await tap("#macro-cancel");
await sleep(400);
check("et « Annuler » le referme", (await sideNow()).side === "");
await tap("#pad-arrange-done");
await sleep(300);
await tap("#settings-open");
await sleep(500);
sideState = await sideNow();
check("la roue ne garde que Régie et l'aide", sideState.page === "Régie" && sideState.rubrics === "app|help" && sideState.side === "" && sideState.ids <= 1
  && await evaluate(`document.querySelector("section#settings [role='tab'][aria-selected='true']").dataset.settingsTab`) === "app", sideState);
await tap("#settings [data-settings-tab='help']");
await sleep(300);
check("l'aide y est une rubrique", await evaluate(`document.querySelector("section#settings [role='tab'][aria-selected='true']").dataset.settingsTab`) === "help" && (await texts("#settings-title"))[0] === "Aide");
await tap("#settings [data-settings-tab='app']");
await tap("#settings-open");
await sleep(400);

// Version 0.41.0 : la recherche. La loupe de la barre du haut trouve un bouton, une voie, une
// scène, un périphérique, une page ou un réglage ; un résultat y mène, sans rien déclencher.
section("Recherche");
const seekType = text => evaluate(`(() => {
  const field = document.getElementById("search-field");
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, ${JSON.stringify(text)});
  field.dispatchEvent(new Event("input", { bubbles: true }));
})()`);
const seekResults = () => evaluate(`[...document.querySelectorAll("#search-results [role='group']")].map(group =>
  group.getAttribute("aria-label") + ":" + [...group.querySelectorAll(".search-result span")].map(label => label.textContent).join(",")).join(" | ")`);
const seekFound = () => evaluate(`[...document.querySelectorAll("[data-found]")].map(element => element.dataset.id ?? element.dataset.index ?? element.dataset.scene ?? element.dataset.deviceCard ?? element.dataset.presetCard ?? element.id ?? "").join(",")`);
const seekOpen = async query => {
  if (!(await visible("#search-panel"))) await tap("#search-open");
  await sleep(250);
  await seekType(query);
  await sleep(250);
};
const seekPick = async (query, label) => {
  await seekOpen(query);
  const index = await evaluate(`[...document.querySelectorAll(".search-result")].findIndex(result => result.querySelector("span").textContent === ${JSON.stringify(label)})`);
  if (index < 0) return false;
  await tap(".search-result", index);
  await sleep(900);
  return true;
};
const seekKey = (key, code) => page.send("Input.dispatchKeyEvent", { type: "keyDown", key, windowsVirtualKeyCode: code }).then(() => page.send("Input.dispatchKeyEvent", { type: "keyUp", key, windowsVirtualKeyCode: code }));
await api("/api/macros/save", { label: "Sifflet", mode: "toggle", color: "green" });
await api("/api/macros/save", { label: "Caché du pavé", mode: "toggle", hidden: true });
await api("/api/scenes/save", { name: "Soirée calme" });
await sleep(700);
await tap("#mix-toggle");
await sleep(400);
await tap("#nav-console");
await sleep(400);
await tap("#search-open");
await sleep(300);
check("la loupe ouvre un champ, prêt à écrire, sous la barre du haut", await visible("#search-panel") && await evaluate(`document.activeElement?.id`) === "search-field"
  && await pressed("#search-open") === null && await evaluate(`document.getElementById("search-open").getAttribute("aria-expanded")`) === "true"
  && await evaluate(`document.querySelector(".top-wide").scrollWidth <= document.querySelector(".top-wide").clientWidth`));
check("vide, il dit ce qu'on peut y chercher", await count(".search-result") === 0 && (await texts(".search-note"))[0].includes("sans rien déclencher"));
await seekType("siff");
await sleep(250);
check("quelques lettres suffisent à trouver un bouton", (await seekResults()) === "Boutons:Sifflet", await seekResults());
await seekType("soiree");
await sleep(250);
check("les accents ne comptent pas", (await seekResults()).startsWith("Scènes:Soirée calme"), await seekResults());
await seekType("verre");
await sleep(250);
check("un réglage se trouve par ce qu'il propose", (await seekResults()) === "Réglages:Habillage", await seekResults());
await seekType("a");
await sleep(250);
check("une seule lettre ne se cherche que dans les noms", !(await seekResults()).includes("Habillage") && (await seekResults()).includes("Voies:"), await seekResults());
await seekType("zzzz");
await sleep(250);
check("sans résultat, le champ le dit", await count(".search-result") === 0 && (await texts("#search-empty"))[0] === "Rien ne correspond à « zzzz ».");
await page.touch("touchStart", 200, 400);
await page.touch("touchEnd");
await sleep(300);
check("un appui ailleurs referme la recherche", !(await visible("#search-panel")));

check("le résultat d'un bouton mène au pavé", await seekPick("siff", "Sifflet") && (await texts("#page-title"))[0] === "Pavé" && !(await visible("#search-panel")), await seekFound());
const seekCell = await evaluate(`(() => {
  const cells = [...document.querySelectorAll("#macro-list .macro-cell[data-found]")];
  return { count: cells.length, label: cells[0]?.textContent.trim() ?? "", on: cells[0]?.querySelector("button.macro")?.getAttribute("aria-pressed") ?? "" };
})()`);
check("le bouton y est cerclé, sans être déclenché", seekCell.count === 1 && seekCell.label === "Sifflet" && seekCell.on === "false", seekCell);
await sleep(1900);
check("le repère s'efface de lui-même", (await seekFound()) === "");
check("un bouton masqué ouvre son éditeur, seul endroit où le voir", await seekPick("cache", "Caché du pavé") && await shownSide() === "macros" && await visible("#macro-form")
  && await evaluate(`document.getElementById("macro-label").value`) === "Caché du pavé");
await tap("#macro-cancel");
await sleep(400);
check("une voie s'ouvre dans la console, avec son détail", await seekPick("enceint", "Enceintes") && (await texts("#page-title"))[0] === "Mixage" && await pressed("#nav-console") === "true"
  && await evaluate(`document.querySelector("#buses .channel[data-found]") !== null`) && await evaluate(`document.querySelector("#buses .channel[data-found]").dataset.selected`) === "true", await seekFound());
check("un périphérique mène à sa carte, dans la bibliothèque", await seekPick("microphone", "Microphone (USB Audio)") && (await texts("#page-title"))[0] === "Bibliothèque"
  && await evaluate(`document.querySelector("#scenes-page .device-card[data-found]") !== null`), await seekFound());
check("une scène est montrée dans la bibliothèque, sans être rappelée", await seekPick("soiree", "Soirée calme") && (await texts("#page-title"))[0] === "Bibliothèque" && (await seekFound()) === "Soirée calme");
check("un réglage d'apparence s'ouvre à côté de la page", await seekPick("anim", "Animations") && await shownSide() === "interface" && (await texts("#page-title"))[0] === "Bibliothèque"
  && await evaluate(`document.querySelector(".switch-line[data-found] #animations") !== null`));
check("« Réorganiser les voies » ramène à la console, où il s'applique", await seekPick("reorg", "Réorganiser les voies") && await shownSide() === "channels" && await pressed("#nav-console") === "true" && (await seekFound()) === "reorder-start", await seekFound());
check("un réglage de Régie ouvre sa page", await seekPick("diag", "Diagnostic") && (await texts("#page-title"))[0] === "Régie" && (await seekFound()) === "diagnostic-run", await seekFound());
check("une page se trouve par son nom ou par ce qu'elle contient", await seekPick("routage", "Câblage") && await pressed("#patch-toggle") === "true");

await seekOpen("casque");
const seekFirst = await evaluate(`document.querySelector(".search-result[aria-selected='true'] span").textContent + "/" + document.querySelector(".search-result[aria-selected='true']").closest("[role='group']").dataset.group`);
await seekKey("ArrowDown", 40);
await sleep(150);
const seekSecond = await evaluate(`document.querySelector(".search-result[aria-selected='true']").closest("[role='group']").dataset.group`);
check("au clavier, les flèches parcourent les résultats", seekFirst !== `Casque/${seekSecond}` && await count(".search-result[aria-selected='true']") === 1, [seekFirst, seekSecond]);
await seekKey("Enter", 13);
await sleep(900);
check("Entrée ouvre le résultat choisi", !(await visible("#search-panel")) && (await seekFound()) !== "", await seekFound());
await seekOpen("x");
await seekKey("Escape", 27);
await sleep(300);
check("Échap referme la recherche", !(await visible("#search-panel")));
await tap("#settings-close").catch(() => {});
await tap("#lock");
await sleep(300);
check("écran verrouillé, la loupe est inactive", await evaluate(`document.getElementById("search-open").disabled`));
await page.hold("#lock", 1100);
await sleep(300);
await page.device(390, 780);
await sleep(500);
check("le téléphone n'a pas de loupe", await count("#search-open") === 0);
await page.device(1180, 820);
await sleep(500);

// Version 0.42.0 : la bibliothèque complète. Deux volets s'ajoutent aux scènes : les effets
// préfaits (appliquer à une voie, enregistrer, supprimer) et les périphériques des voies matérielles.
section("Bibliothèque complète");
const libView = () => evaluate(`({
  title: document.getElementById("page-title").textContent,
  views: [...document.querySelectorAll("#library-views button")].map(button => button.textContent + (button.getAttribute("aria-pressed") === "true" ? "*" : "")).join("|"),
  shown: document.querySelector("#scenes-page .library-view")?.dataset.library ?? "",
  heading: document.getElementById("scenes-title")?.textContent ?? "",
  headings: document.querySelectorAll("#scenes-title").length,
  over: (top => top.scrollWidth - top.clientWidth)(document.querySelector(".top-wide")),
  status: (zone => Math.round(document.getElementById("status").getBoundingClientRect().right - zone.getBoundingClientRect().right))(document.querySelector(".top-wide .status-zone")),
})`);
const libType = (selector, text) => evaluate(`(() => {
  const field = document.querySelector(${JSON.stringify(selector)});
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, ${JSON.stringify(text)});
  field.dispatchEvent(new Event("input", { bubbles: true }));
})()`);
const libToast = () => evaluate(`document.getElementById("toast")?.textContent ?? ""`);
await tap("#pad-toggle");
await sleep(400);
check("hors de la bibliothèque, ses volets ne sont pas dans la barre", await count("#library-views") === 0);
await tap("#scenes-open");
await sleep(600);
await tap("#lib-scenes");
await sleep(400);
let lib = await libView();
check("la bibliothèque a trois volets, dont les scènes", lib.title === "Bibliothèque" && lib.views === "Scènes*|Effets préfaits|Périphériques" && lib.shown === "scenes" && lib.heading === "Scènes enregistrées"
  && await visible("#scene-cards"), lib);
check("la barre du haut ne déborde pas, et l'état de la connexion reste entier", lib.over <= 0 && lib.status <= 0, lib);

await tap("#lib-presets");
await sleep(500);
lib = await libView();
check("« Effets préfaits » les montre tous, entrées puis sorties", lib.shown === "presets" && lib.heading === "Effets préfaits" && lib.headings === 1 && !(await visible("#scene-cards"))
  && await count("[data-presets-for='strips'] .scene-card") >= 1 && await count("[data-presets-for='buses'] .scene-card") >= 1, lib);
const libFirst = await evaluate(`(card => ({ name: card.dataset.presetCard, about: card.querySelector("p").textContent, badge: card.querySelector(".library-badge").textContent, remove: card.querySelectorAll("[data-action='delete']").length }))(document.querySelector("[data-presets-for='strips'] .scene-card"))`);
check("chaque effet dit ce qu'il règle ; un effet fourni ne se supprime pas", libFirst.about.length > 3 && libFirst.badge === "Fourni avec Régie" && libFirst.remove === 0, libFirst);
await tap("[data-presets-for='strips'] .scene-card [data-action='apply']", 0);
await sleep(300);
const libTargets = await texts(".library-targets button");
check("« Appliquer à une voie » propose les voies qui s'y prêtent", libTargets.length >= 1 && await count(".library-targets") === 1, libTargets);
await tap(".library-targets button", 0);
await sleep(700);
check("un appui l'applique et le dit", (await libToast()) === `« ${libFirst.name} » appliqué à ${libTargets[0]}` && await count(".library-targets") === 0, await libToast());

await libType("#preset-name", "Ma voix");
await tap("#preset-form button[type='submit']");
await sleep(800);
check("« Nouvel effet » enregistre les réglages d'une voie sous un nom", await count("[data-preset-card='Ma voix'][data-builtin='false']") === 1 && (await libToast()).endsWith("enregistrés sous « Ma voix »")
  && await evaluate(`document.getElementById("preset-name").value`) === "", await libToast());
await tap("#mix-toggle");
await sleep(400);
await tap("#nav-console");
await sleep(400);
await tap("#strips .channel-head");
await sleep(600);
await sheetTab("sound");
await sleep(300);
const libInSheet = await count("#sheet [data-preset='Ma voix']");
await tap("#sheet-close");
await sleep(300);
await tap("#scenes-open");
await sleep(600);
lib = await libView();
check("l'effet enregistré est aussi proposé dans le détail de la voie", libInSheet >= 1, libInSheet);
check("l'onglet ramène au volet quitté", lib.shown === "presets" && lib.views.includes("Effets préfaits*"), lib);
await tap("[data-preset-card='Ma voix'] [data-action='delete']");
await sleep(250);
check("supprimer un effet demande un second appui", await count("[data-preset-card='Ma voix']") === 1 && (await texts("[data-preset-card='Ma voix'] [data-action='delete']"))[0] === "Supprimer ?");
await tap("[data-preset-card='Ma voix'] [data-action='delete']");
await sleep(800);
check("le second appui le supprime", await count("[data-preset-card='Ma voix']") === 0);

await evaluate(`document.getElementById("scenes-page").scrollTop = 99999`);
await tap("#lib-devices");
await sleep(500);
lib = await libView();
check("un volet s'ouvre par son début", await evaluate(`(title => title.getBoundingClientRect().top >= document.querySelector(".top-wide").getBoundingClientRect().bottom - 1)(document.getElementById("scenes-title"))`));
// Sur l'iPad, un conteneur placé au-dessus de la page peut avoir un peu de marge pour glisser.
// On lui en donne ici : changer de volet ou suivre un résultat de recherche ne doit faire
// défiler que la page, sans quoi tout l'écran remonte et laisse un vide en bas.
await evaluate(`document.body.append(Object.assign(document.createElement("div"), { id: "slack", style: "position:absolute;top:100%;left:0;width:1px;height:400px" }))`);
const barTop = () => evaluate(`Math.round(document.querySelector(".top-wide").getBoundingClientRect().top)`);
const unscroll = () => evaluate(`(() => { window.scrollTo(0, 0); for (const element of document.querySelectorAll("*")) if (element.scrollTop !== 0 && element.id !== "scenes-page") element.scrollTop = 0; })()`);
await evaluate(`document.querySelector("#scenes-page .library-view").scrollIntoView({ block: "start" })`);
const naive = await barTop();
await unscroll();
check("témoin : un défilement naïf ferait bien remonter l'écran entier", naive < 0 && await barTop() === 0, naive);
await evaluate(`document.getElementById("scenes-page").scrollTop = 99999`);
await tap("#lib-presets");
await sleep(500);
check("changer de volet ne fait défiler que la page : l'écran ne remonte pas", await barTop() === 0 && await evaluate(`document.getElementById("scenes-page").scrollTop`) === 0, await barTop());
await tap("#lib-scenes");
await sleep(300);
check("un résultat de recherche est amené à l'écran sans faire remonter l'écran entier", await seekPick("peripheriques", "Périphériques") && await barTop() === 0, await barTop());
await evaluate(`document.getElementById("slack").remove()`);
const libDevices = await evaluate(`[...document.querySelectorAll("#scenes-page .device-card")].map(card => ({ card: card.dataset.deviceCard, name: card.querySelector("h3").textContent, device: card.querySelector(".sheet-device-current strong").textContent, plugged: card.dataset.plugged }))`);
check("« Périphériques » liste les voies matérielles, entrées et sorties, avec ce qui y est branché", lib.shown === "devices" && lib.heading === "Périphériques" && libDevices.some(card => card.card.startsWith("strips-"))
  && libDevices.some(card => card.card.startsWith("buses-")) && libDevices.some(card => card.plugged === "true" && card.device !== "Aucun") && libDevices.every(card => (card.device === "Aucun") === (card.plugged === "false")), libDevices);
check("les voies virtuelles n'y sont pas", libDevices.length < await evaluate(`document.querySelectorAll("#strips .channel, #buses .channel").length || 99`) || libDevices.length > 0, libDevices.length);
const libFree = libDevices.find(card => card.plugged === "false").card;
await tap(`[data-device-card='${libFree}'] [data-action='change']`);
await sleep(900);
const libChoice = await evaluate(`(select => select ? { options: [...select.options].map(option => option.textContent), same: document.querySelectorAll("#" + select.id).length } : null)(document.querySelector("[data-device-card='${libFree}'] select"))`);
check("« Changer » donne la liste des périphériques du PC, sur cette carte seulement", libChoice !== null && libChoice.options.length >= 2 && libChoice.same === 1 && await count("#scenes-page select") === 1, libChoice);
await evaluate(`(select => { select.selectedIndex = 1; select.dispatchEvent(new Event("change", { bubbles: true })); })(document.querySelector("[data-device-card='${libFree}'] select"))`);
await tap(`[data-device-card='${libFree}'] [data-action='plug']`);
await sleep(900);
const libPlugged = await evaluate(`(card => ({ device: card.querySelector(".sheet-device-current strong")?.textContent ?? "", plugged: card.dataset.plugged }))(document.querySelector("[data-device-card='${libFree}']"))`);
check("« Brancher » le branche : la carte le montre", libPlugged.device === libChoice.options[1] && libPlugged.plugged === "true" && (await libToast()).includes(libChoice.options[1]), [libPlugged, await libToast()]);
await tap(`[data-device-card='${libFree}'] [data-action='change']`);
await sleep(900);
await evaluate(`(select => { select.selectedIndex = 0; select.dispatchEvent(new Event("change", { bubbles: true })); })(document.querySelector("[data-device-card='${libFree}'] select"))`);
await tap(`[data-device-card='${libFree}'] [data-action='plug']`);
await sleep(900);
check("et « Aucun périphérique » le débranche", await evaluate(`document.querySelector("[data-device-card='${libFree}']").dataset.plugged`) === "false");
await tap(`[data-device-card='${libFree}'] [data-action='show']`);
await sleep(800);
const [libBank, libIndex] = libFree.split("-");
check("« Voir la voie » ouvre son détail dans la console", (await texts("#page-title"))[0] === "Mixage" && await evaluate(`document.querySelector("#${libBank} .channel[data-selected='true']")?.dataset.index`) === libIndex);

check("la recherche trouve un effet et mène à sa carte", await seekPick(libFirst.name.slice(0, 5), libFirst.name) && (await libView()).shown === "presets"
  && await evaluate(`document.querySelector("[data-found]")?.dataset.presetCard`) === libFirst.name);
const libKnown = libDevices.find(card => card.plugged === "true");
check("un périphérique mène à sa carte, dans le volet des périphériques", await seekPick(libKnown.device.slice(0, 6), libKnown.device) && (await libView()).shown === "devices"
  && await evaluate(`document.querySelector("[data-found]")?.dataset.deviceCard`) === libKnown.card);
check("les volets se trouvent aussi par leur nom", await seekPick("effets pref", "Effets préfaits") && (await libView()).shown === "presets");
await tap("#lib-scenes");
await sleep(400);

// Version 0.43.0 : connexion sécurisée et écran qui reste allumé
section("Connexion sécurisée");
const httpsView = () => evaluate(`(status => ({
  state: status?.dataset.https ?? "",
  steps: document.querySelectorAll("#https-steps li").length,
  certificate: document.getElementById("https-certificate")?.getAttribute("href") ?? "",
  link: document.getElementById("https-open")?.getAttribute("href") ?? "",
}))(document.getElementById("https-status"))`);
const awakeView = () => evaluate(`(toggle => ({
  on: toggle.getAttribute("aria-checked") === "true" || toggle.checked === true,
  disabled: toggle.disabled,
  held: window.__held ?? -1,
  stored: localStorage.getItem("regie-awake"),
}))(document.getElementById("keep-awake"))`);
const showAwake = async () => {
  await openRubric("interface");
  await sleep(500);
  await evaluate(`document.getElementById("keep-awake").closest(".switch-line").scrollIntoView({ block: "center" })`);
  await sleep(250);
};
await tap("#settings-open");
await sleep(600);
check("sur le PC lui-même, la page est déjà sécurisée : rien à installer", (await httpsView()).state === "local" && (await httpsView()).steps === 0, await httpsView());
const authority = await evaluate(`fetch("/https/ca.crt", { credentials: "omit" }).then(async response => ({ status: response.status, type: response.headers.get("Content-Type"), body: await response.text() }))`);
check("le certificat de l'autorité se télécharge sans code d'accès, sans sa clé",
  authority.status === 200 && authority.type === "application/x-x509-ca-cert" && authority.body.startsWith("-----BEGIN CERTIFICATE-----") && !authority.body.includes("PRIVATE"), { status: authority.status, type: authority.type });
// Comme sur une tablette jointe en HTTP : page non sécurisée, pas de verrou d'écran.
await page.send("Page.enable");   // sans quoi les scripts ci-dessous ne sont pas injectés
const plainPage = await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `
  Object.defineProperty(window, "isSecureContext", { get: () => false, configurable: true });
  try { delete Navigator.prototype.wakeLock; } catch {}
` });
await evaluate(`localStorage.setItem("regie-shortcut-count", "4")`);
await page.reload();
await hidePairing();
await sleep(600);
await tap("#settings-open");
await sleep(600);
const guide = await httpsView();
check("sur une page non sécurisée, les étapes d'installation s'affichent", guide.state === "steps" && guide.steps === 5 && guide.certificate === "/https/ca.crt", { state: guide.state, steps: guide.steps });
const carried = (() => {
  const at = guide.link.indexOf("#reglages=");
  if (at < 0) return null;
  return { secure: guide.link.startsWith("https://"), keyed: /[?&]k=[A-Za-z0-9]+/.test(guide.link.slice(0, at)), settings: JSON.parse(decodeURIComponent(guide.link.slice(at + "#reglages=".length))) };
})();
check("le lien sécurisé garde le code d'accès et emporte les réglages de l'appareil", carried?.secure === true && carried.keyed && carried.settings["regie-shortcut-count"] === "4", carried?.settings);
await showAwake();
check("« Garder l'écran allumé » est grisé tant que la page n'est pas sécurisée", (await awakeView()).disabled && !(await awakeView()).on, await awakeView());
await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: plainPage.identifier });
// La page d'arrivée range les réglages apportés par le lien, et seulement ceux qu'elle connaît.
const lockedPage = await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `
  window.__held = 0;
  Object.defineProperty(Navigator.prototype, "wakeLock", { configurable: true, get: () => ({ request: async () => {
    window.__held++;
    const lock = { released: false, release: async () => { if (!lock.released) { lock.released = true; window.__held--; } } };
    return lock;
  } }) });
` });
await evaluate(`localStorage.removeItem("regie-shortcut-count")`);
await page.navigate(`${pageUrl.split("#")[0]}#reglages=${encodeURIComponent(JSON.stringify({ "regie-shortcut-count": "3", "inconnu": "x", "regie-skin": 12 }))}`);
await page.reload();   // même page, seule l'ancre change : sans rechargement, rien ne serait relu
await hidePairing();
await sleep(600);
const arrived = await evaluate(`({ count: localStorage.getItem("regie-shortcut-count"), unknown: localStorage.getItem("inconnu"), skin: localStorage.getItem("regie-skin"), hash: location.hash })`);
check("la page d'arrivée reprend les réglages du lien et efface l'ancre", arrived.count === "3" && arrived.unknown === null && arrived.skin === null && arrived.hash === "", arrived);
await evaluate(`localStorage.removeItem("regie-shortcut-count")`);
await showAwake();
check("l'écran suit la veille de l'appareil tant que rien n'est demandé", !(await awakeView()).on && (await awakeView()).held === 0, await awakeView());
await tap("#keep-awake");
await sleep(400);
check("l'interrupteur retient l'écran allumé", (await awakeView()).on && (await awakeView()).held === 1 && (await awakeView()).stored === "1", await awakeView());
await page.reload();
await hidePairing();
await sleep(700);
check("au rechargement, l'écran est de nouveau retenu", await evaluate(`window.__held`) === 1);
await showAwake();
await tap("#keep-awake");
await sleep(400);
check("éteint, l'interrupteur rend la veille à l'appareil", !(await awakeView()).on && (await awakeView()).held === 0 && (await awakeView()).stored === "0", await awakeView());
await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: lockedPage.identifier });
await evaluate(`localStorage.removeItem("regie-awake")`);
await page.reload();
await hidePairing();
await sleep(600);
check("la recherche mène à la connexion sécurisée", await seekPick("https", "Connexion sécurisée (HTTPS)") && (await httpsView()).state === "local", await httpsView());
await tap("#pad-toggle");
await sleep(400);

// Version 0.44.0 : lumières Philips Hue, sur le pont de démonstration
section("Lumières");
const setSelect = (selector, value) => evaluate(`(select => { Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(select, ${JSON.stringify(value)}); select.dispatchEvent(new Event("change", { bubbles: true })); })(document.querySelector(${JSON.stringify(selector)}))`);
const lightsNow = () => evaluate(`fetch("/api/lights").then(response => response.json())`);
const lightNamed = async name => (await lightsNow()).targets.find(target => target.name === name);
const lightsStatus = async () => (await texts("#lights-status"))[0] ?? "";
const padCell44 = label => `[...document.querySelectorAll("#macro-list .macro-cell")].find(cell => cell.textContent.includes(${JSON.stringify(label)}))`;
await tap("#settings-open");
await sleep(600);
check("sur tablette, les lumières ont leur rubrique, entre « Régie » et « Aide »", (await texts("#settings [role='tab'] strong")).join("|") === "Régie|Lumières|Aide" && await count("[data-settings-panel='app'] #lights-title") === 0);
await tap("#settings [data-settings-tab='lights']");
await sleep(400);
check("sans pont relié, la rubrique propose de le relier, et rien d'autre",
  await count("#lights-pair:disabled") === 1 && await count("#lights-forget") === 0 && await count("#witness-light") === 0 && !(await lightsNow()).paired);
await tap("#lights-find");
await sleep(600);
check("« Chercher » trouve l'adresse du pont", await evaluate(`document.getElementById("lights-host").value`) === "192.168.1.50" && await count("#lights-pair:disabled") === 0, await lightsStatus());
await tap("#lights-pair");
await sleep(600);
check("tant que le bouton du pont n'est pas pressé, Régie le demande, sans parler d'erreur",
  (await lightsStatus()).startsWith("Appuie sur le bouton du pont") && await count("#lights-pair") === 1, await lightsStatus());
await tap("#lights-pair");
await sleep(900);
const house = await lightsNow();
check("bouton pressé, le pont est relié : ses lampes et ses scènes sont lues",
  house.paired && (await lightsStatus()).includes("4 lampes, 3 scènes") && await count("#lights-forget") === 1 && await lastToast() === "Pont Hue relié", await lightsStatus());
check("la tablette ne reçoit jamais la clé du pont", Object.keys(house).sort().join("|") === "bridge|paired|scenes|targets" && !/key|pin|secret/i.test(JSON.stringify(house)), Object.keys(house));
const witnessLamps = await texts("#witness-light option");
check("la lampe témoin se choisit parmi les lumières de couleur", witnessLamps.includes("Ruban de l'écran") && witnessLamps.includes("Bureau") && !witnessLamps.includes("Plafonnier") && await count("#witness-strip:disabled") === 1, witnessLamps);
await setSelect("#witness-light", house.targets.find(target => target.name === "Ruban de l'écran").ref);
await sleep(700);
const witness = await evaluate(`["witness-strip", "witness-muted", "witness-open"].map(id => document.getElementById(id)).map(select => select.disabled ? "grisé" : select.value).join("|")`);
check("une fois choisie, elle suit le premier micro : rouge coupé, verte ouvert", witness === "0|#ff0000|#00ff00", witness);

// Les boutons : un interrupteur créé par l'éditeur, une scène et un curseur posés par le serveur.
const deskRef = house.targets.find(target => target.name === "Lampe du bureau").ref;
await api("/api/macros/save", { label: "Détente 44", kind: "glow", glow: house.scenes.find(scene => scene.name === "Détente").id, color: "orange" });
await api("/api/macros/save", { label: "Salon 44", kind: "fader", light: house.targets.find(target => target.name === "Salon").ref });
await tap("#pad-toggle");
await sleep(600);
await tap("#pad-arrange");
await sleep(400);
await tap("#pad-add");
await sleep(400);
await pick("pad-drawer-tabs", "custom");
await sleep(300);
check("le tiroir du pavé propose une lumière et une scène de lumières, sans avoir à défiler",
  await count('#pad-drawer [data-add="light"]') === 1 && await count('#pad-drawer [data-add="glow"]') === 1
  && !(await evaluate(`(drawer => drawer.scrollHeight > drawer.clientHeight + 1)(document.getElementById("pad-drawer"))`)));
await tap('#pad-drawer [data-add="light"]');
await sleep(800);
const lightChoices = await evaluate(`[...document.querySelectorAll("#macro-light optgroup")].map(group => group.label + " : " + group.children.length).join("|")`);
check("l'éditeur s'ouvre sur ses réglages, les lumières rangées par pièces puis par lampes", await editorStep() === "settings" && lightChoices === "Pièces et zones : 3|Lampes : 4" && await count("[data-lights-notice]") === 0, lightChoices);
await tap("#macro-next");
await sleep(300);
check("sans lumière choisie, le bouton n'est pas enregistré", await editorStep() === "settings", await editorStep());
await setSelect("#macro-light", deskRef);
await sleep(300);
await tap("#macro-next");
await sleep(400);
check("le bouton prend le nom de sa lumière", await evaluate(`document.getElementById("macro-label").value`) === "Lampe du bureau");
await tap("#macro-submit");
await sleep(900);
await evaluate(`document.getElementById("pad-arrange-done")?.click()`);
await sleep(700);
const lampLit = () => evaluate(`${padCell44("Lampe du bureau")}?.querySelector("[aria-pressed]")?.getAttribute("aria-pressed") ?? null`);
const salonTile = () => evaluate(`(cell => cell ? { text: cell.querySelector("small")?.textContent, value: cell.querySelector("input[type=range]")?.value } : null)(${padCell44("Salon 44")})`);
check("le bouton d'une lampe allumée est allumé, avec l'ampoule de Régie", await lampLit() === "true" && await evaluate(`Boolean(${padCell44("Lampe du bureau")}.querySelector("svg"))`), await lampLit());
check("le curseur d'une pièce éteinte le dit", (await salonTile())?.text === "éteinte", await salonTile());
await pressNamed("Lampe du bureau");
await sleep(1800);
check("un appui éteint la lampe, et le bouton s'éteint avec elle", await lampLit() === "false" && (await lightNamed("Lampe du bureau")).on === false, await lampLit());
await pressNamed("Détente 44");
await sleep(2200);
check("la scène de lumières allume sa pièce", (await lightNamed("Salon")).on === true && (await salonTile())?.text.endsWith("%"), await salonTile());
await evaluate(`(range => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(range, "85"); range.dispatchEvent(new Event("input", { bubbles: true })); })(${padCell44("Salon 44")}.querySelector("input[type=range]"))`);
await sleep(2800);
check("le curseur règle la luminosité de la pièce", (await lightNamed("Salon")).brightness === 85 && (await salonTile())?.value === "85", await salonTile());
check("la recherche mène au pont et à la lampe témoin", await seekPick("hue", "Pont Philips Hue") && await count("#lights-forget") === 1 && (await texts(".search-result span")).length === 0);

// Ménage : le pont est oublié, les boutons de ce passage quittent le pavé.
await tap("#lights-forget");
await sleep(250);
await tap("#lights-forget");
await sleep(900);
check("« Oublier le pont », en deux appuis, rend la rubrique à son état de départ", await count("#lights-pair") === 1 && !(await lightsNow()).paired && (await lightsNow()).targets.length === 0);
await tap("#pad-toggle");
await sleep(500);
check("sans pont, le curseur d'une lumière le dit au lieu de disparaître", (await salonTile())?.text === "Lumière indisponible", await salonTile());
const lightCells = await evaluate(`[...document.querySelectorAll("#macro-list .macro-cell")].filter(cell => ["Lampe du bureau", "Détente 44", "Salon 44"].some(label => cell.textContent.includes(label))).map(cell => Number(cell.dataset.id))`);
for (const id of lightCells) await api("/api/macros/delete", { id });
await sleep(400);

// Version 0.45.0 : réglages des boutons de lumière, sur le pont de démonstration
section("Lumières, réglages");
const demoBridge = { host: "192.168.1.50" };
await api("/api/lights/pair", demoBridge);   // le bouton du pont n'est pas encore pressé
check("le pont de démonstration se relie de nouveau", await api("/api/lights/pair", demoBridge) === 204);
await sleep(600);
const home45 = await lightsNow();
const ref45 = name => home45.targets.find(target => target.name === name).ref;
const setRange = (selector, value) => evaluate(`(range => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(range, ${JSON.stringify(String(value))}); range.dispatchEvent(new Event("input", { bubbles: true })); })(document.querySelector(${JSON.stringify(selector)}))`);
const pressed45 = label => evaluate(`${padCell44(label)}?.querySelector("[aria-pressed]")?.getAttribute("aria-pressed") ?? null`);
check("chaque lampe dit ce qu'elle sait faire : blanc réglable, effets",
  home45.targets.find(target => target.name === "Plafonnier").white && !home45.targets.find(target => target.name === "Plafonnier").effects
  && home45.targets.find(target => target.name === "Lampadaire").effects.join("|") === "candle|fire", home45.targets.map(target => `${target.name}:${target.white}:${(target.effects ?? []).length}`));

// Un bouton « Allumer » réglé dans l'éditeur : couleur, luminosité, fondu.
if (!(await visible("#pad-arrange"))) await tap("#pad-toggle");
await sleep(500);
await tap("#pad-arrange");
await sleep(400);
await tap("#pad-add");
await sleep(400);
await pick("pad-drawer-tabs", "custom");
await sleep(300);
await tap('#pad-drawer [data-add="light"]');
await sleep(800);
await goStep("action");
await sleep(300);
const lightCards = await evaluate(`[...document.querySelectorAll('#macro-actions [data-kind="light"], #macro-actions [data-kind="glow"], #macro-actions [data-kind="dim"], #macro-actions [data-kind="effect"], #macro-actions [data-kind="flash"]')].map(card => card.querySelector("b").textContent).join("|")`);
check("la famille des lumières propose cinq actions", lightCards === "Allumer ou éteindre|Scène de lumières|Un cran de lumière|Effet lumineux|Faire clignoter", lightCards);
await goStep("settings");
await sleep(300);
await setSelect("#macro-light", ref45("Lampe du bureau"));
await sleep(300);
check("d'origine, le bouton a deux positions et laisse la lumière comme elle est",
  await picked("macro-light-mode") === "" && await picked("macro-light-look") === "keep" && await count("#macro-light-tint") === 0 && await count("#macro-light-warmth") === 0);
await pick("macro-light-mode", "on");
await sleep(250);
await pick("macro-light-look", "color");
await sleep(300);
check("« Couleur » montre huit teintes et une couleur libre", await count("#macro-light-tint .swatch") === 9 && await count("#macro-light-tint .swatch-custom input[type=color]") === 1);
await tap('#macro-light-tint [data-value="#ff0000"]');
await sleep(200);
await setRange("#macro-light-level", 30);
await sleep(200);
await setSelect("#macro-light-fade", "2");
await sleep(200);
const levelCaption = await evaluate(`document.getElementById("macro-light-level").closest(".field").querySelector("span").textContent`);
check("la luminosité choisie s'écrit au-dessus de son curseur", levelCaption === "Luminosité : 30 %", levelCaption);
await pick("macro-light-look", "white");
await sleep(300);
const whiteCaption = await evaluate(`document.getElementById("macro-light-warmth").closest(".field").querySelector("span").textContent`);
check("« Blanc » remplace les teintes par un curseur, lu en kelvins", await count("#macro-light-tint") === 0 && whiteCaption.startsWith("Blanc : 2700 K"), whiteCaption);
await pick("macro-light-look", "color");
await sleep(250);
await pick("macro-light-mode", "off");
await sleep(300);
check("un bouton qui éteint ne propose ni couleur ni luminosité, mais garde le fondu",
  await count("#macro-light-look") === 0 && await count("#macro-light-level") === 0 && await count("#macro-light-fade") === 1);
await pick("macro-light-mode", "on");
await sleep(300);
await typeLabel("Rouge 45");
await sleep(200);
const recap45 = (await texts("#macro-recap-title"))[0];
check("le résumé du bouton dit tout ce qu'il donne à la lumière", recap45 === "Allume Lampe du bureau (en couleur, à 30 %, en 2 s)", recap45);
await tap("#macro-submit");
await sleep(900);

// Un effet : seules les lampes qui en connaissent, chacune avec les siens.
await tap("#pad-add");
await sleep(400);
await tap('#pad-drawer [data-add="light"]');
await sleep(800);
await chooseAction("effect");
await sleep(400);
const effectLamps = await texts("#macro-effect-light option");
check("un effet ne se pose que sur une lampe qui en connaît", effectLamps.join("|") === "Choisir…|Lampe du bureau|Lampadaire|Ruban de l'écran", effectLamps);
await setSelect("#macro-effect-light", ref45("Lampadaire"));
await sleep(300);
const effects45 = await texts("#macro-effect option");
check("la liste des effets est celle de la lampe choisie", effects45.join("|") === "Choisir…|Bougie|Feu de cheminée", effects45);
await tap("#macro-next");
await sleep(300);
check("sans effet choisi, le bouton n'est pas enregistré", await editorStep() === "settings", await editorStep());
await setSelect("#macro-effect", "fire");
await sleep(200);
await typeLabel("Feu 45");
await tap("#macro-submit");
await sleep(900);
await evaluate(`document.getElementById("pad-arrange-done")?.click()`);
await sleep(600);

// Les autres par le serveur : un cran, un clignotement, un curseur de blanc.
check("le serveur accepte un cran, un clignotement et un curseur de blanc",
  await api("/api/macros/save", { label: "Clair 45", kind: "dim", light: ref45("Lampe du bureau"), shift: "brighter", level: 10 }) === 204
  && await api("/api/macros/save", { label: "Signal 45", kind: "flash", light: ref45("Bureau"), last: 5, tint: "#ff0000", tint2: "#0050ff" }) === 204
  && await api("/api/macros/save", { label: "Blanc 45", kind: "fader", light: ref45("Plafonnier"), value: "warmth" }) === 204);
check("il refuse un effet sur une pièce et une couleur avec un blanc",
  await api("/api/macros/save", { label: "Non", kind: "effect", light: ref45("Bureau"), effect: "candle" }) === 400
  && await api("/api/macros/save", { label: "Non", kind: "light", light: ref45("Bureau"), tint: "#ff0000", warmth: 300 }) === 400);
await sleep(700);

check("un bouton qui ne fait qu'allumer reste éteint, même lampe allumée", await pressed45("Rouge 45") !== "true" && (await lightNamed("Lampe du bureau")).on === true, await pressed45("Rouge 45"));
await pressNamed("Rouge 45");
await sleep(1800);
check("il allume la lampe à la luminosité choisie", (await lightNamed("Lampe du bureau")).brightness === 30, (await lightNamed("Lampe du bureau")).brightness);
await pressNamed("Clair 45");
await sleep(1800);
check("un cran l'éclaircit de dix points", (await lightNamed("Lampe du bureau")).brightness === 40, (await lightNamed("Lampe du bureau")).brightness);
await pressNamed("Feu 45");
await sleep(1800);
const fire = await lightNamed("Lampadaire");
check("le bouton d'un effet le lance, allume la lampe et s'allume", fire.effect === "fire" && fire.on && await pressed45("Feu 45") === "true", fire);
await pressNamed("Feu 45");
await sleep(1800);
check("un second appui arrête l'effet", !(await lightNamed("Lampadaire")).effect && await pressed45("Feu 45") === "false", await lightNamed("Lampadaire"));
await pressNamed("Signal 45");
await sleep(800);
check("le clignotement part sans erreur", !/refus|erreur|impossible/i.test(await lastToast()), await lastToast());
const whiteTile = () => evaluate(`(cell => cell ? { text: cell.querySelector("small")?.textContent, value: cell.querySelector("input[type=range]")?.value, min: cell.querySelector("input[type=range]")?.min, max: cell.querySelector("input[type=range]")?.max } : null)(${padCell44("Blanc 45")})`);
const whiteBefore = await whiteTile();
check("le curseur de blanc va du plus froid au plus chaud, et se lit en kelvins", whiteBefore?.min === "153" && whiteBefore?.max === "500" && /K$|éteinte/.test(whiteBefore?.text ?? ""), whiteBefore);
await evaluate(`(range => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(range, "200"); range.dispatchEvent(new Event("input", { bubbles: true })); })(${padCell44("Blanc 45")}.querySelector("input[type=range]"))`);
await sleep(2800);
const ceiling45 = await lightNamed("Plafonnier");
check("il règle le blanc de la lampe et l'allume", ceiling45.mirek === 200 && ceiling45.on && (await whiteTile())?.text === "5000 K", { ceiling45, tile: await whiteTile() });

// Ménage : les boutons de ce passage quittent le pavé, le pont est oublié.
const cells45 = await evaluate(`[...document.querySelectorAll("#macro-list .macro-cell")].filter(cell => cell.textContent.includes(" 45")).map(cell => Number(cell.dataset.id))`);
for (const id of cells45) await api("/api/macros/delete", { id });
await api("/api/lights/forget", {});
await sleep(500);

section("Erreurs JavaScript");
check("aucune erreur dans la page", page.errors.length === 0, page.errors);

const exitCode = summary();
await page.close();
process.exit(exitCode);
