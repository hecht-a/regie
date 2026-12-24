// Interface de la télécommande Voicemeeter.
// - L'état arrive par Server-Sent Events, les réglages partent par POST.
// - `server` est le dernier état reçu, `view` ce qui est affiché : un réglage s'affiche
//   tout de suite (optimiste), puis la voie se recale sur le serveur.
// - Les faders se pilotent en glissé relatif : poser le doigt ne change rien.

const GAIN_MIN = -60;
const GAIN_MAX = 12;
const GAIN_RANGE = GAIN_MAX - GAIN_MIN;
const GAIN_KEY_STEP = 0.5;
const SEND_INTERVAL_MS = 50;      // au plus 20 envois de gain par seconde et par voie
const LOCK_MS = 300;              // après un réglage, la voie ignore le serveur ce temps-là
const ENGAGE_DISTANCE_PX = 6;     // évite de bouger un fader en faisant défiler la page
const DOUBLE_TAP_MS = 350;        // double appui sur un fader : retour à 0 dB
const ARMED_MS = 3000;            // délai pour confirmer une action à deux appuis
const STALE_AFTER_MS = 2000;      // sans nouvelle du serveur, l'affichage est tenu pour périmé
const WATCHDOG_MS = 1000;
const RECONNECT_PAUSE_MS = 3000;  // entre deux reconnexions forcées
const UNLOCK_HOLD_MS = 800;       // durée d'appui sur le cadenas pour déverrouiller
const TOAST_MS = 2500;
const MACRO_FLASH_MS = 250;       // retour visuel d'un bouton macro à impulsion
const LOCK_STORAGE_KEY = "regie-locked";
const MACROS_WIDTH_STORAGE_KEY = "regie-macros-width";
const MACROS_WIDTH_DEFAULT = 138;
const MACROS_WIDTH_MIN = 104;     // un bouton macro au moins
const MIXER_WIDTH_MIN = 260;      // largeur toujours laissée aux voies
const SPLITTER_KEY_STEP = 16;
const QR_QUIET_ZONE = 4;          // marge blanche réglementaire, en modules
const METER_RELEASE_DB = 1.5;     // descente du VU-mètre par rafraîchissement (≈ 37 dB/s)
const PEAK_HOLD_MS = 1200;
const PEAK_FALL_DB = 1;
const METER_FLOOR_DB = -60;

const TARGETS = { strips: "strip", buses: "bus" };
const GROUP_CAPTIONS = {
  "in": "Entrées",
  "virtual-in": "Entrées virtuelles",
  "out": "Sorties",
  "virtual-out": "Sorties virtuelles",
};

const consoleLayout = window.matchMedia("(min-width: 720px)");
const titleElement = document.getElementById("title");
const statusElement = document.getElementById("status");
const noticeElement = document.getElementById("notice");
const toastElement = document.getElementById("toast");
const mainElement = document.querySelector("main");
const banks = { strips: document.getElementById("strips"), buses: document.getElementById("buses") };
const templates = {
  group: document.getElementById("group-template"),
  channel: document.getElementById("channel-template"),
  route: document.getElementById("route-template"),
  link: document.getElementById("link-template"),
  sceneRow: document.getElementById("scene-row-template"),
  macroRow: document.getElementById("macro-row-template"),
};

let server = null;
const view = { strips: [], buses: [] };
const rows = { strips: [], buses: [] };
const layouts = { strips: "", buses: "" };
const locks = new Map();        // voie -> minuterie de recalage (null pendant un glissé)
const gainQueue = new Map();    // voie -> { value, timer }

const keyOf = (bank, index) => `${bank}:${index}`;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const roundGain = gain => Math.round(clamp(gain, GAIN_MIN, GAIN_MAX) * 10) / 10;
const toFraction = decibels => (clamp(decibels, GAIN_MIN, GAIN_MAX) - GAIN_MIN) / GAIN_RANGE;
const displayName = channel => channel.label || channel.name;
const clone = value => JSON.parse(JSON.stringify(value));

function formatNumber(gain) {
  const text = Math.abs(gain).toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const sign = gain > 0 ? "+" : gain < 0 ? "−" : "";
  return `${sign}${text}`;
}

const formatGain = gain => `${formatNumber(gain)} dB`;

function setStatus(state, text) {
  statusElement.dataset.state = state;
  statusElement.textContent = text;
}

function setNotice(text) {
  noticeElement.hidden = !text;
  noticeElement.textContent = text || "";
}

let toastTimer = null;
function showToast(text) {
  clearTimeout(toastTimer);
  toastElement.textContent = text;
  toastElement.hidden = false;
  toastTimer = setTimeout(() => { toastElement.hidden = true; }, TOAST_MS);
}

// Bouton à deux appuis : le premier l'arme et pose la question, le second agit.
function confirmOnSecondTap(button, label, question, action) {
  let disarm = null;
  const reset = () => {
    button.dataset.armed = "false";
    button.textContent = label;
  };
  reset();
  button.addEventListener("click", () => {
    clearTimeout(disarm);
    if (button.dataset.armed === "true") {
      reset();
      action();
      return;
    }
    button.dataset.armed = "true";
    button.textContent = question;
    disarm = setTimeout(reset, ARMED_MS);
  });
}

// ───────────── Échanges avec le serveur ─────────────

async function post(path, body) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(await response.text());
}

const send = command => post("/api/set", command);
const report = error => setNotice(error.message);

// Recale une voie sur le dernier état du serveur.
function syncChannel(bank, index) {
  if (!server?.[bank]?.[index]) return;
  view[bank][index] = clone(server[bank][index]);
  renderChannel(bank, index);
  renderSoloAlert();
}

function hold(bank, index) {
  const key = keyOf(bank, index);
  clearTimeout(locks.get(key));
  locks.set(key, null);
}

function release(bank, index) {
  const key = keyOf(bank, index);
  clearTimeout(locks.get(key));
  locks.set(key, setTimeout(() => {
    locks.delete(key);
    syncChannel(bank, index);
  }, LOCK_MS));
}

function fail(bank, index, error) {
  clearTimeout(locks.get(keyOf(bank, index)));
  locks.delete(keyOf(bank, index));
  syncChannel(bank, index);
  setNotice(error.message);
}

// Applique un réglage à bascule (mute, solo, envoi vers un bus) : affichage immédiat, puis envoi.
function applySwitch(bank, index, change, command) {
  change(view[bank][index]);
  renderChannel(bank, index);
  renderSoloAlert();
  release(bank, index);
  send({ target: TARGETS[bank], index, ...command }).catch(error => fail(bank, index, error));
}

function toggle(bank, index, param) {
  const wanted = !view[bank][index][param];
  applySwitch(bank, index, channel => { channel[param] = wanted; }, { param, value: wanted ? 1 : 0 });
}

function toggleRoute(index, routeIndex) {
  const wanted = !view.strips[index].routes[routeIndex];
  applySwitch("strips", index, channel => { channel.routes[routeIndex] = wanted; },
    { param: "route", route: server.routes[routeIndex], value: wanted ? 1 : 0 });
}

function flushGain(bank, index) {
  const key = keyOf(bank, index);
  const queued = gainQueue.get(key);
  if (!queued) return;
  clearTimeout(queued.timer);
  gainQueue.delete(key);
  send({ target: TARGETS[bank], index, param: "gain", value: queued.value }).catch(error => fail(bank, index, error));
}

// Change le gain affiché et programme l'envoi : la dernière valeur gagne.
function setGain(bank, index, gain) {
  const rounded = roundGain(gain);
  const channel = view[bank][index];
  if (rounded === channel.gain) return;
  channel.gain = rounded;
  renderChannel(bank, index);
  const key = keyOf(bank, index);
  const queued = gainQueue.get(key);
  if (queued) {
    queued.value = rounded;
  } else {
    gainQueue.set(key, { value: rounded, timer: setTimeout(() => flushGain(bank, index), SEND_INTERVAL_MS) });
  }
}

// Réglage ponctuel du gain (clavier, panneau de détail, double appui).
function nudgeGain(bank, index, gain) {
  setGain(bank, index, gain);
  flushGain(bank, index);
  release(bank, index);
}

// ───────────── Une voie ─────────────

function attachFader(row, bank, index) {
  const { fader, root } = row;
  let drag = null;
  let lastTap = 0;

  fader.addEventListener("pointerdown", event => {
    if (event.button !== 0) return;
    drag = { x: event.clientX, y: event.clientY, gain: view[bank][index].gain, engaged: false, vertical: consoleLayout.matches };
    fader.setPointerCapture(event.pointerId);
  });

  fader.addEventListener("pointermove", event => {
    if (!drag) return;
    const along = drag.vertical ? drag.y - event.clientY : event.clientX - drag.x;
    if (!drag.engaged) {
      if (Math.abs(along) < ENGAGE_DISTANCE_PX) return;
      // On repart du point d'engagement : aucun saut de volume.
      Object.assign(drag, { engaged: true, x: event.clientX, y: event.clientY });
      const capLength = parseFloat(getComputedStyle(fader).getPropertyValue("--cap")) || 0;
      drag.travel = Math.max(1, (drag.vertical ? fader.clientHeight : fader.clientWidth) - capLength);
      hold(bank, index);
      fader.dataset.dragging = root.dataset.dragging = "true";
      return;
    }
    setGain(bank, index, drag.gain + along / drag.travel * GAIN_RANGE);
  });

  const endDrag = event => {
    if (!drag) return;
    const { engaged } = drag;
    drag = null;
    fader.dataset.dragging = root.dataset.dragging = "false";
    if (engaged) {
      flushGain(bank, index);
      release(bank, index);
      lastTap = 0;
    } else if (event.type === "pointerup") {
      const now = performance.now();
      if (now - lastTap < DOUBLE_TAP_MS) {
        nudgeGain(bank, index, 0);
        lastTap = 0;
      } else {
        lastTap = now;
      }
    }
  };
  fader.addEventListener("pointerup", endDrag);
  fader.addEventListener("pointercancel", endDrag);

  fader.addEventListener("keydown", event => {
    const steps = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 };
    if (!(event.key in steps)) return;
    event.preventDefault();
    nudgeGain(bank, index, view[bank][index].gain + steps[event.key] * GAIN_KEY_STEP);
  });
}

function createRow(bank, index) {
  const root = templates.channel.content.firstElementChild.cloneNode(true);
  const row = {
    root,
    head: root.querySelector(".channel-head"),
    title: root.querySelector(".channel-title"),
    name: root.querySelector(".channel-name"),
    routes: root.querySelector(".channel-routes"),
    fader: root.querySelector(".fader"),
    gain: root.querySelector(".gain-value"),
    solo: root.querySelector(".solo"),
    mute: root.querySelector(".mute"),
    routesShown: null,
    meter: { shown: METER_FLOOR_DB, peak: METER_FLOOR_DB, peakAt: 0 },
  };
  if (bank === "buses") {
    root.classList.add("is-bus");
    row.solo.remove();
    row.routes.remove();
  } else {
    row.solo.addEventListener("click", () => toggle(bank, index, "solo"));
  }
  row.fader.setAttribute("aria-orientation", consoleLayout.matches ? "vertical" : "horizontal");
  row.head.addEventListener("click", () => openSheet(bank, index));
  row.mute.addEventListener("click", () => toggle(bank, index, "mute"));
  attachFader(row, bank, index);
  return row;
}

function renderRoutes(row, channel) {
  const active = server.routes.filter((_, routeIndex) => channel.routes[routeIndex]);
  const signature = active.join(" ");
  if (signature === row.routesShown) return;
  row.routesShown = signature;
  const chips = active.map(route => {
    const chip = document.createElement("span");
    chip.className = route.startsWith("B") ? "is-b" : "is-a";
    chip.textContent = route;
    return chip;
  });
  if (chips.length === 0) {
    const none = document.createElement("span");
    none.className = "is-none";
    none.textContent = "aucune sortie";
    chips.push(none);
  }
  row.routes.replaceChildren(...chips);
}

function renderChannel(bank, index) {
  const channel = view[bank][index];
  const row = rows[bank][index];
  if (!channel || !row) return;
  const name = displayName(channel);
  row.title.textContent = name;
  row.name.textContent = channel.label ? channel.name : "";
  row.head.setAttribute("aria-label", `Détails de ${name}`);
  row.fader.setAttribute("aria-label", `Gain ${name}`);
  row.fader.setAttribute("aria-valuenow", channel.gain);
  row.fader.setAttribute("aria-valuetext", formatGain(channel.gain));
  row.fader.style.setProperty("--position", toFraction(channel.gain));
  row.gain.textContent = formatNumber(channel.gain);
  row.root.dataset.muted = channel.mute;
  row.mute.setAttribute("aria-pressed", channel.mute);
  row.mute.setAttribute("aria-label", `Couper ${name}`);
  if (bank === "strips") {
    row.solo.setAttribute("aria-pressed", channel.solo);
    row.solo.setAttribute("aria-label", `Solo ${name}`);
    renderRoutes(row, channel);
  }
  if (sheet.bank === bank && sheet.index === index) renderSheet();
}

// ───────────── Alerte de solo ─────────────

const soloAlert = document.getElementById("solo-alert");
const soloedStrips = () => view.strips.flatMap((channel, index) => channel.solo ? [index] : []);

// Les voies masquées comptent aussi : un solo invisible est le plus trompeur.
function renderSoloAlert() {
  const soloed = soloedStrips();
  soloAlert.hidden = soloed.length === 0;
  const names = soloed.map(index => displayName(view.strips[index])).join(", ");
  soloAlert.setAttribute("aria-label", `Solo actif sur ${names} : désactiver`);
  soloAlert.title = names;
}

function setupSoloAlert() {
  soloAlert.addEventListener("click", () => {
    for (const index of soloedStrips()) toggle("strips", index, "solo");
  });
}

// VU-mètre : montée immédiate, descente progressive, crête tenue un instant.
function showLevel(row, tenths) {
  const { meter, fader } = row;
  const now = performance.now();
  const level = Math.max(METER_FLOOR_DB, tenths / 10);
  meter.shown = Math.max(level, meter.shown - METER_RELEASE_DB);
  if (level >= meter.peak) {
    meter.peak = level;
    meter.peakAt = now;
  } else if (now - meter.peakAt > PEAK_HOLD_MS) {
    meter.peak = Math.max(level, meter.peak - PEAK_FALL_DB);
  }
  fader.style.setProperty("--level", toFraction(meter.shown));
  fader.style.setProperty("--peak", toFraction(meter.peak));
  fader.dataset.signal = meter.peak > METER_FLOOR_DB + 0.5;
  fader.dataset.clip = meter.peak > 0;
}

// ───────────── Banques de voies ─────────────

function buildBank(bank, channels) {
  rows[bank] = channels.map((channel, index) => channel.hidden ? null : createRow(bank, index));
  const sections = [];
  let current = null;
  channels.forEach((channel, index) => {
    if (channel.hidden) return;
    if (!current || current.group !== channel.group) {
      const element = templates.group.content.firstElementChild.cloneNode(true);
      element.querySelector(".group-caption").textContent = GROUP_CAPTIONS[channel.group] ?? "";
      current = { group: channel.group, element, list: element.querySelector(".channels"), count: 0 };
      sections.push(current);
    }
    current.list.append(rows[bank][index].root);
    current.count += 1;
  });
  for (const section of sections) section.element.style.setProperty("--count", section.count);
  banks[bank].replaceChildren(...sections.map(section => section.element));
  banks[bank].style.setProperty("--count", rows[bank].filter(Boolean).length);
  banks[bank].classList.toggle("is-empty", sections.length === 0);
  if (sheet.bank === bank && !rows[bank][sheet.index]) sheet.element.close();
}

function applyBank(bank, channels) {
  const layout = channels.map(channel => channel.group + (channel.hidden ? "!" : "")).join(",");
  if (layout !== layouts[bank]) {
    layouts[bank] = layout;
    view[bank] = clone(channels);
    buildBank(bank, channels);
  }
  channels.forEach((channel, index) => {
    if (!locks.has(keyOf(bank, index))) view[bank][index] = clone(channel);
    renderChannel(bank, index);
  });
}

function applyState(state) {
  connection.voicemeeter = state.connected;
  if (!state.connected) {
    setStatus("offline", "Voicemeeter arrêté");
    setNotice("Voicemeeter n'est pas lancé sur le PC. L'affichage reprendra dès son démarrage.");
    return;
  }
  server = state;
  titleElement.textContent = state.title;
  setStatus("online", "Connecté");
  setNotice("");
  applyBank("strips", state.strips);
  applyBank("buses", state.buses);
  renderScenes(state.scenes);
  renderMacros(state.macros);
  renderSoloAlert();
  if (settings.element.open) renderSettings();
}

function applyLevels(levels) {
  levels.s.forEach((tenths, index) => rows.strips[index] && showLevel(rows.strips[index], tenths));
  levels.b.forEach((tenths, index) => rows.buses[index] && showLevel(rows.buses[index], tenths));
}

// ───────────── Panneau de détail ─────────────

const sheet = {
  element: document.getElementById("sheet"),
  title: document.getElementById("sheet-title"),
  name: document.getElementById("sheet-name"),
  gain: document.getElementById("sheet-gain"),
  mute: document.getElementById("sheet-mute"),
  solo: document.getElementById("sheet-solo"),
  routing: document.getElementById("sheet-routing"),
  routes: document.getElementById("sheet-routes"),
  bank: null,
  index: null,
};

function renderSheet() {
  const channel = view[sheet.bank]?.[sheet.index];
  if (!channel) return;
  const isStrip = sheet.bank === "strips";
  sheet.title.textContent = displayName(channel);
  sheet.name.textContent = channel.label ? channel.name : "";
  sheet.gain.textContent = formatGain(channel.gain);
  sheet.mute.setAttribute("aria-pressed", channel.mute);
  sheet.solo.hidden = !isStrip;
  sheet.routing.hidden = !isStrip;
  if (!isStrip) return;
  sheet.solo.setAttribute("aria-pressed", channel.solo);
  if (sheet.routes.childElementCount !== server.routes.length) {
    sheet.routes.replaceChildren(...server.routes.map((route, routeIndex) => {
      const button = templates.route.content.firstElementChild.cloneNode(true);
      button.classList.toggle("is-virtual", route.startsWith("B"));
      button.querySelector("strong").textContent = route;
      button.addEventListener("click", () => toggleRoute(sheet.index, routeIndex));
      return button;
    }));
  }
  [...sheet.routes.children].forEach((button, routeIndex) => {
    button.setAttribute("aria-pressed", channel.routes[routeIndex]);
    button.querySelector("span").textContent = view.buses[routeIndex]?.label ?? "";
    button.hidden = Boolean(view.buses[routeIndex]?.hidden) && !channel.routes[routeIndex];
  });
}

function openSheet(bank, index) {
  sheet.bank = bank;
  sheet.index = index;
  renderSheet();
  sheet.element.showModal();
}

function setupSheet() {
  const current = () => view[sheet.bank][sheet.index];
  document.getElementById("sheet-close").addEventListener("click", () => sheet.element.close());
  // Un appui en dehors du panneau le ferme.
  sheet.element.addEventListener("click", event => {
    if (event.target === sheet.element) sheet.element.close();
  });
  sheet.element.addEventListener("close", () => { sheet.bank = sheet.index = null; });
  for (const button of sheet.element.querySelectorAll("[data-step]")) {
    button.addEventListener("click", () => nudgeGain(sheet.bank, sheet.index, current().gain + Number(button.dataset.step)));
  }
  document.getElementById("sheet-zero").addEventListener("click", () => nudgeGain(sheet.bank, sheet.index, 0));
  sheet.mute.addEventListener("click", () => toggle(sheet.bank, sheet.index, "mute"));
  sheet.solo.addEventListener("click", () => toggle(sheet.bank, sheet.index, "solo"));
}

// ───────────── Boutons macro ─────────────

const macrosPanel = document.getElementById("macros");
const macrosTab = document.getElementById("tab-macros");
const macroList = document.getElementById("macro-list");
const macroButtons = new Map();   // numéro du bouton dans MacroButtons -> bouton affiché
let macrosShown = null;

function triggerMacro(macro) {
  const button = macroButtons.get(macro.index);
  if (!macro.toggle) {
    // Impulsion : le serveur enfonce puis relâche le bouton lui-même.
    button.dataset.flash = "true";
    setTimeout(() => { button.dataset.flash = "false"; }, MACRO_FLASH_MS);
    post("/api/macros/trigger", { index: macro.index, on: true }).catch(report);
    return;
  }
  const wanted = button.getAttribute("aria-pressed") !== "true";
  button.setAttribute("aria-pressed", wanted);
  post("/api/macros/trigger", { index: macro.index, on: wanted }).catch(error => {
    button.setAttribute("aria-pressed", !wanted);
    report(error);
  });
}

function renderMacros(macros) {
  const signature = JSON.stringify(macros.map(({ index, label, toggle }) => [index, label, toggle]));
  if (signature !== macrosShown) {
    macrosShown = signature;
    macroButtons.clear();
    macroList.replaceChildren(...macros.map(macro => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "toggle macro";
      button.textContent = macro.label;
      button.addEventListener("click", () => triggerMacro(macro));
      macroButtons.set(macro.index, button);
      return button;
    }));
    macrosPanel.classList.toggle("is-empty", macros.length === 0);
    splitter.hidden = macros.length === 0;
    macrosTab.hidden = macros.length === 0;
    // Plus aucune macro alors que leur onglet est ouvert : retour aux entrées.
    if (macros.length === 0 && macrosTab.getAttribute("aria-selected") === "true") document.getElementById("tab-strips").click();
  }
  for (const macro of macros) {
    if (macro.toggle) macroButtons.get(macro.index).setAttribute("aria-pressed", macro.on);
  }
}

// Poignée entre les voies et les macros (vue console) : la largeur choisie est retenue
// par appareil.
const splitter = document.getElementById("splitter");

function setMacrosWidth(width) {
  const style = getComputedStyle(mainElement);
  const available = mainElement.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  const largest = Math.max(MACROS_WIDTH_MIN, available - MIXER_WIDTH_MIN - splitter.offsetWidth);
  const clamped = clamp(Math.round(width), MACROS_WIDTH_MIN, largest);
  macrosPanel.style.setProperty("--macros-width", `${clamped}px`);
  splitter.setAttribute("aria-valuemin", MACROS_WIDTH_MIN);
  splitter.setAttribute("aria-valuemax", largest);
  splitter.setAttribute("aria-valuenow", clamped);
  return clamped;
}

function storeMacrosWidth(width) {
  try {
    localStorage.setItem(MACROS_WIDTH_STORAGE_KEY, String(width));
  } catch {
    // Stockage indisponible : la largeur reviendra à sa valeur par défaut au rechargement.
  }
}

function setupSplitter() {
  let stored = null;
  try {
    stored = Number(localStorage.getItem(MACROS_WIDTH_STORAGE_KEY));
  } catch {
    // Stockage indisponible : largeur par défaut.
  }
  let width = setMacrosWidth(stored || MACROS_WIDTH_DEFAULT);
  let drag = null;

  splitter.addEventListener("pointerdown", event => {
    drag = { x: event.clientX, width };
    splitter.setPointerCapture(event.pointerId);
    splitter.dataset.dragging = "true";
  });
  splitter.addEventListener("pointermove", event => {
    // Glisser vers la gauche agrandit les macros, vers la droite les voies.
    if (drag) width = setMacrosWidth(drag.width - (event.clientX - drag.x));
  });
  const endDrag = () => {
    if (!drag) return;
    drag = null;
    splitter.dataset.dragging = "false";
    storeMacrosWidth(width);
  };
  splitter.addEventListener("pointerup", endDrag);
  splitter.addEventListener("pointercancel", endDrag);
  splitter.addEventListener("keydown", event => {
    const steps = { ArrowLeft: 1, ArrowRight: -1 };
    if (!(event.key in steps)) return;
    event.preventDefault();
    width = setMacrosWidth(width + steps[event.key] * SPLITTER_KEY_STEP);
    storeMacrosWidth(width);
  });
  // Une fenêtre plus étroite peut imposer de réduire la colonne.
  window.addEventListener("resize", () => { width = setMacrosWidth(width); });
}

// ───────────── Scènes ─────────────

const scenesElement = document.getElementById("scenes");
let scenesShown = null;

function renderScenes(names) {
  const signature = JSON.stringify(names);
  if (signature === scenesShown) return;
  scenesShown = signature;
  scenesElement.replaceChildren(...names.map(name => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "scene";
    // Un rappel change tout le mixeur : il faut un second appui pour le confirmer.
    confirmOnSecondTap(button, name, `Rappeler ${name} ?`, () => post("/api/scenes/apply", { name }).catch(report));
    return button;
  }));
}

// ───────────── Réglages : voies affichées et scènes ─────────────

const settings = {
  element: document.getElementById("settings"),
  channels: document.getElementById("settings-channels"),
  scenes: document.getElementById("settings-scenes"),
  form: document.getElementById("scene-form"),
  name: document.getElementById("scene-name"),
  macros: document.getElementById("settings-macros"),
  macroForm: document.getElementById("macro-form"),
  macroIndex: document.getElementById("macro-index"),
  macroLabel: document.getElementById("macro-label"),
  macroKind: document.getElementById("macro-kind"),
};

function setHidden(bank, index, hidden) {
  const hiddenIndexes = name => server[name].flatMap((channel, i) => {
    const isHidden = name === bank && i === index ? hidden : channel.hidden;
    return isHidden ? [i] : [];
  });
  post("/api/visibility", { strips: hiddenIndexes("strips"), buses: hiddenIndexes("buses") }).catch(report);
}

function renderSettings() {
  if (!server) return;
  const groups = [];
  for (const bank of ["strips", "buses"]) {
    let current = null;
    server[bank].forEach((channel, index) => {
      if (!current || current.dataset.group !== channel.group) {
        current = document.createElement("div");
        current.className = "settings-group";
        current.dataset.group = channel.group;
        const caption = document.createElement("div");
        caption.className = "settings-group-caption";
        caption.textContent = GROUP_CAPTIONS[channel.group] ?? "";
        current.append(caption);
        groups.push(current);
      }
      const button = document.createElement("button");
      button.type = "button";
      button.className = "toggle visibility";
      button.setAttribute("aria-pressed", !channel.hidden);
      button.setAttribute("aria-label", `Afficher ${displayName(channel)}`);
      const title = document.createElement("span");
      title.textContent = displayName(channel);
      const name = document.createElement("small");
      name.textContent = channel.label ? channel.name : "";
      button.append(title, name);
      button.addEventListener("click", () => setHidden(bank, index, !channel.hidden));
      current.append(button);
    });
  }
  settings.channels.replaceChildren(...groups);

  settings.scenes.replaceChildren(...server.scenes.map(name => {
    const item = templates.sceneRow.content.firstElementChild.cloneNode(true);
    item.querySelector("span").textContent = name;
    item.querySelector('[data-action="save"]').addEventListener("click", () => post("/api/scenes/save", { name }).catch(report));
    item.querySelector('[data-action="delete"]').addEventListener("click", () => post("/api/scenes/delete", { name }).catch(report));
    return item;
  }));

  settings.macros.replaceChildren(...server.macros.map(macro => {
    const item = templates.macroRow.content.firstElementChild.cloneNode(true);
    item.querySelector("span").textContent = `N° ${macro.index} · ${macro.label} · ${macro.toggle ? "deux positions" : "impulsion"}`;
    item.querySelector("button").addEventListener("click", () => post("/api/macros/delete", { index: macro.index }).catch(report));
    return item;
  }));
}

// ───────────── Mise à jour de Régie ─────────────

const update = {
  status: document.getElementById("update-status"),
  apply: document.getElementById("update-apply"),
};

// Interroge le PC, qui demande lui-même à GitHub s'il existe une version plus récente.
async function refreshUpdate() {
  update.apply.hidden = true;
  try {
    const response = await fetch("/api/update");
    if (!response.ok) throw new Error(await response.text());
    const state = await response.json();
    const current = `Version ${state.current}`;
    if (!state.enabled) {
      update.status.textContent = `${current}. Mise à jour automatique indisponible : ${state.reason}.`;
    } else if (state.error) {
      update.status.textContent = `${current}. Vérification impossible : ${state.error}`;
    } else if (state.available) {
      update.status.textContent = `${current}. La version ${state.latest} est disponible.`;
      update.apply.hidden = false;
    } else {
      update.status.textContent = `${current}, à jour.`;
    }
  } catch (error) {
    update.status.textContent = `Vérification impossible : ${error.message}`;
  }
}

async function applyUpdate() {
  update.apply.hidden = true;
  update.status.textContent = "Téléchargement et installation en cours…";
  try {
    const response = await fetch("/api/update/apply", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    if (!response.ok) throw new Error(await response.text());
    const { version } = await response.json();
    // Le PC relance Régie : la connexion se coupe un instant puis revient d'elle-même.
    update.status.textContent = `Version ${version} installée. Régie redémarre…`;
  } catch (error) {
    update.status.textContent = `Mise à jour impossible : ${error.message}`;
  }
}

function setupSettings() {
  document.getElementById("settings-open").addEventListener("click", () => {
    renderSettings();
    refreshUpdate();
    settings.element.showModal();
  });
  confirmOnSecondTap(update.apply, "Installer la mise à jour", "Redémarrer Régie ?", applyUpdate);
  document.getElementById("settings-close").addEventListener("click", () => settings.element.close());
  settings.element.addEventListener("click", event => {
    if (event.target === settings.element) settings.element.close();
  });
  confirmOnSecondTap(document.getElementById("engine-restart"), "Redémarrer le moteur audio", "Couper le son un instant ?", () => {
    post("/api/engine/restart", {}).then(() => showToast("Redémarrage du moteur audio demandé")).catch(report);
  });
  settings.macroForm.addEventListener("submit", event => {
    event.preventDefault();
    const macro = {
      index: Number(settings.macroIndex.value),
      label: settings.macroLabel.value.trim(),
      toggle: settings.macroKind.value === "toggle",
    };
    if (!macro.label || !Number.isInteger(macro.index)) return;
    post("/api/macros/save", macro).then(() => { settings.macroForm.reset(); }).catch(report);
  });
  settings.form.addEventListener("submit", event => {
    event.preventDefault();
    const name = settings.name.value.trim();
    if (!name) return;
    post("/api/scenes/save", { name }).then(() => { settings.name.value = ""; }).catch(report);
  });
}

// ───────────── Mise en route ─────────────

// ───────────── Connexion au serveur ─────────────

const connection = { source: null, lastEventAt: 0, lastConnectAt: 0, stale: false, voicemeeter: false };

// Bloque les réglages quand l'affichage est périmé ou l'écran verrouillé.
function updateInteractivity() {
  const blocked = connection.stale || lock.engaged;
  mainElement.inert = scenesElement.inert = blocked;   // la console entière, macros comprises
  soloAlert.disabled = document.getElementById("settings-open").disabled = blocked;
}

function setStale(stale) {
  if (stale === connection.stale) return;
  connection.stale = stale;
  document.body.dataset.stale = stale;
  if (stale) setStatus("pending", "Reconnexion…");
  updateInteractivity();
}

function connect() {
  connection.source?.close();
  connection.lastConnectAt = performance.now();
  const source = new EventSource("/api/events");
  connection.source = source;
  source.addEventListener("state", event => {
    connection.lastEventAt = performance.now();
    setStale(false);
    applyState(JSON.parse(event.data));
  });
  source.addEventListener("levels", event => {
    connection.lastEventAt = performance.now();
    applyLevels(JSON.parse(event.data));
  });
  source.addEventListener("error", () => {
    if (source.readyState === EventSource.CLOSED) {
      setStatus("offline", "Accès refusé");
      setNotice("Accès refusé : ouvre le lien complet affiché sur le PC (celui qui se termine par ?k=…).");
      return;
    }
    setStale(true);
    setStatus("offline", "PC injoignable");
    setNotice("Le PC ne répond pas. Nouvelle tentative en cours…");
  });
}

function setupConnection() {
  // Au réveil de l'appareil, l'ancien flux est souvent mort sans le dire : on repart
  // d'une connexion neuve, et l'affichage reste estompé jusqu'au premier état reçu.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      connection.source?.close();
      return;
    }
    setStale(true);
    connect();
  });
  // Tant que Voicemeeter tourne, les niveaux arrivent 25 fois par seconde : un silence
  // prolongé signifie que le réseau a décroché.
  setInterval(() => {
    const now = performance.now();
    if (document.visibilityState !== "visible" || !connection.voicemeeter) return;
    if (now - connection.lastEventAt < STALE_AFTER_MS) return;
    setStale(true);
    if (now - connection.lastConnectAt >= RECONNECT_PAUSE_MS) connect();
  }, WATCHDOG_MS);
  connect();
}

// ───────────── Verrouillage de l'écran ─────────────

const lock = { button: document.getElementById("lock"), engaged: false };

function setLocked(engaged) {
  lock.engaged = engaged;
  lock.button.setAttribute("aria-pressed", engaged);
  lock.button.setAttribute("aria-label", engaged ? "Déverrouiller l'écran (appui maintenu)" : "Verrouiller l'écran");
  try {
    localStorage.setItem(LOCK_STORAGE_KEY, engaged ? "1" : "0");
  } catch {
    // Stockage indisponible (navigation privée) : le verrou ne survivra pas au rechargement.
  }
  if (engaged) {
    sheet.element.close();
    settings.element.close();
  }
  updateInteractivity();
}

function setupLock() {
  const { button } = lock;
  button.style.setProperty("--unlock-hold", `${UNLOCK_HOLD_MS}ms`);
  let hold = null;
  let justUnlocked = false;
  const stopHolding = () => {
    clearTimeout(hold);
    button.dataset.holding = "false";
  };
  button.addEventListener("pointerdown", () => {
    if (!lock.engaged) return;
    button.dataset.holding = "true";
    hold = setTimeout(() => {
      stopHolding();
      justUnlocked = true;
      setLocked(false);
    }, UNLOCK_HOLD_MS);
  });
  for (const type of ["pointerup", "pointercancel", "pointerleave"]) button.addEventListener(type, stopHolding);
  button.addEventListener("click", event => {
    if (justUnlocked) {   // le relâchement qui suit un déverrouillage ne doit pas reverrouiller
      justUnlocked = false;
      return;
    }
    const fromKeyboard = event.detail === 0;   // le maintien ne protège que des appuis tactiles
    if (!lock.engaged) setLocked(true);
    else if (fromKeyboard) setLocked(false);
  });
  document.addEventListener("pointerdown", event => {
    if (lock.engaged && !button.contains(event.target)) showToast("Écran verrouillé : maintiens le cadenas pour déverrouiller.");
  }, true);

  let stored = null;
  try {
    stored = localStorage.getItem(LOCK_STORAGE_KEY);
  } catch {
    // Stockage indisponible : l'écran démarre déverrouillé.
  }
  setLocked(stored === "1");
}

function setupTabs() {
  const tabs = [...document.querySelectorAll("[data-tab]")];
  for (const tab of tabs) {
    tab.addEventListener("click", () => {
      for (const other of tabs) other.setAttribute("aria-selected", other === tab);
      for (const [name, element] of Object.entries({ ...banks, macros: macrosPanel })) element.classList.toggle("is-inactive", name !== tab.dataset.tab);
    });
  }
}

function setupOrientation() {
  consoleLayout.addEventListener("change", () => {
    const orientation = consoleLayout.matches ? "vertical" : "horizontal";
    for (const row of [...rows.strips, ...rows.buses].filter(Boolean)) row.fader.setAttribute("aria-orientation", orientation);
  });
}

// Dessine un QR code (lignes de '0' et '1') : fond blanc et marge, quel que soit le thème.
function drawQR(svg, rows) {
  svg.hidden = rows.length === 0;
  const size = rows.length + 2 * QR_QUIET_ZONE;
  svg.setAttribute("viewBox", `${-QR_QUIET_ZONE} ${-QR_QUIET_ZONE} ${size} ${size}`);
  const background = svg.querySelector("rect");
  for (const [name, value] of [["x", -QR_QUIET_ZONE], ["y", -QR_QUIET_ZONE], ["width", size], ["height", size]]) {
    background.setAttribute(name, value);
  }
  const modules = [];
  rows.forEach((row, y) => [...row].forEach((module, x) => {
    if (module === "1") modules.push(`M${x} ${y}h1v1h-1z`);
  }));
  svg.querySelector("path").setAttribute("d", modules.join(""));
}

// Sur le PC uniquement : affiche les liens à ouvrir sur la tablette ou le téléphone.
async function setupPairing() {
  const response = await fetch("/api/info");
  if (!response.ok) return;
  const { links } = await response.json();
  if (links.length === 0) return;
  const items = links.map(link => {
    const item = templates.link.content.firstElementChild.cloneNode(true);
    item.querySelector("code").textContent = link.url;
    drawQR(item.querySelector(".qr"), link.qr ?? []);
    const button = item.querySelector("button");
    button.addEventListener("click", async () => {
      await navigator.clipboard.writeText(link.url);
      button.textContent = "Copié";
    });
    return item;
  });
  document.getElementById("pairing-links").replaceChildren(...items);
  document.getElementById("pairing").hidden = false;
}

setupTabs();
setupSheet();
setupSettings();
setupSoloAlert();
setupSplitter();
setupOrientation();
setupLock();
setupConnection();
setupPairing().catch(() => {});
