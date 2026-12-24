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
const SNAP_DB = 0.7;              // aimant : à moins de 0,7 dB de zéro, le fader se cale sur 0 dB
const FINE_OFFSET_PX = 70;        // doigt écarté d'autant sur le côté : réglage fin
const FINE_FACTOR = 0.2;          // le fader va alors cinq fois moins vite
const REORDER_EDGE_PX = 48;       // près d'un bord, la zone des voies défile pendant un déplacement
const REORDER_SCROLL_PX = 14;
const PATCH_DRAG_PX = 6;          // en dessous, un appui sur une pastille n'est pas un glissé
const BANK_CAPTIONS = { strips: "Entrées", buses: "Sorties" };
const COLORS = ["red", "orange", "yellow", "green", "teal", "blue", "purple", "pink"];
const CUSTOM_COLOR = /^#[0-9a-f]{6}$/;
const CUSTOM_COLOR_DEFAULT = "#4c9aff";   // proposée à la première ouverture du sélecteur
const COLOR_SEND_DELAY_MS = 200;          // le sélecteur émet en continu pendant qu'on y glisse
const COLOR_SETTLE_MS = 1000;             // après un choix, le temps que le serveur le renvoie
const COLOR_NAMES = { red: "Rouge", orange: "Orange", yellow: "Jaune", green: "Vert", teal: "Turquoise", blue: "Bleu", purple: "Violet", pink: "Rose" };
const ARMED_MS = 3000;            // délai pour confirmer une action à deux appuis
const STALE_AFTER_MS = 2000;      // sans nouvelle du serveur, l'affichage est tenu pour périmé
const WATCHDOG_MS = 1000;
const RECONNECT_PAUSE_MS = 3000;  // entre deux reconnexions forcées
const UNLOCK_HOLD_MS = 800;       // durée d'appui sur le cadenas pour déverrouiller
const TOAST_MS = 2500;
const MACRO_FLASH_MS = 250;       // retour visuel d'un bouton macro à impulsion
const MACRO_HOLD_RENEW_MS = 500;  // un bouton maintenu se redemande au PC, qui relâche seul au bout de 1,5 s de silence
const MACRO_MODES = { pulse: "impulsion", toggle: "deux positions", hold: "maintenu" };
const MACRO_ICONS = ["🎤", "🔇", "🔊", "🎧", "🎵", "▶️", "⏸️", "⏹️", "⏺️", "🎬", "📷", "💬", "🎮", "⭐", "🔔", "⚡"];
const MACRO_LONG_WORD = 11;       // au-delà, un mot ne tient plus dans une case étroite de la colonne
const INK_LUMINANCE = 0.179;
const APP_CHOICES_SHOWN = 60;     // au-delà, la recherche affine la liste des applications      // au-dessus, une teinte est assez claire pour porter un texte sombre
const PAD_STORAGE_KEY = "regie-pad-view";
const KEYBOARD_MIN_HEIGHT_PX = 120;   // zone visible réduite d'au moins autant : le clavier est ouvert
const FOCUS_SETTLE_MS = 100;
const WELCOME_STORAGE_KEY = "regie-welcome-dismissed";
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
// Message bref en bas de l'écran. Une fenêtre ouverte passe au-dessus du reste de la
// page : le message est alors placé dans cette fenêtre, pour rester visible.
function showToast(text, kind = "info") {
  clearTimeout(toastTimer);
  const host = document.querySelector("dialog[open]") ?? document.body;
  if (toastElement.parentElement !== host) host.append(toastElement);
  toastElement.textContent = text;
  toastElement.dataset.kind = kind;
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
// Une action refusée ou échouée se signale par un message bref ; le bandeau du haut est
// réservé aux états durables (Voicemeeter arrêté, PC injoignable).
const report = error => showToast(error.message, "error");
const notify = text => () => showToast(text);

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
    // x, y : dernier point traité ; originX, originY : axe du fader, pour mesurer l'écart du doigt.
    drag = {
      x: event.clientX, y: event.clientY, originX: event.clientX, originY: event.clientY,
      raw: view[bank][index].gain, engaged: false, vertical: consoleLayout.matches,
    };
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
    // Doigt écarté sur le côté : réglage fin, sans aimant. Sinon le fader se cale sur
    // 0 dB quand il passe tout près.
    const across = Math.abs(drag.vertical ? event.clientX - drag.originX : event.clientY - drag.originY);
    const fine = across > FINE_OFFSET_PX;
    drag.raw = clamp(drag.raw + along / drag.travel * GAIN_RANGE * (fine ? FINE_FACTOR : 1), GAIN_MIN, GAIN_MAX);
    drag.x = event.clientX;
    drag.y = event.clientY;
    root.dataset.fine = fine;
    setGain(bank, index, !fine && Math.abs(drag.raw) < SNAP_DB ? 0 : drag.raw);
  });

  const endDrag = event => {
    if (!drag) return;
    const { engaged } = drag;
    drag = null;
    fader.dataset.dragging = root.dataset.dragging = root.dataset.fine = "false";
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
  root.dataset.index = index;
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
  row.head.dataset.gain = formatNumber(channel.gain);   // affiché en grand pendant un glissé
  setColor(row.root, channel.color);
  row.root.dataset.muted = channel.mute;
  row.mute.setAttribute("aria-pressed", channel.mute);
  row.mute.setAttribute("aria-label", `Couper ${name}`);
  if (bank === "strips") {
    row.solo.setAttribute("aria-pressed", channel.solo);
    row.solo.setAttribute("aria-label", `Solo ${name}`);
    renderRoutes(row, channel);
  }
  if (sheet.bank === bank && sheet.index === index) renderSheet();
  schedulePatch();
}

// Pose (ou retire) la couleur d'une voie sur un élément : les styles lisent data-color.
// Une couleur est un nom de la palette, ou une couleur libre en #rrggbb : celle-ci est
// alors posée en style, là où la palette passe par la feuille de style.
function setColor(element, color) {
  element.style.removeProperty("--channel-rgb");
  if (!color) {
    delete element.dataset.color;
    return;
  }
  if (!CUSTOM_COLOR.test(color)) {
    element.dataset.color = color;
    return;
  }
  const value = parseInt(color.slice(1), 16);
  element.dataset.color = "custom";
  element.style.setProperty("--channel-rgb", `${value >> 16} ${(value >> 8) & 255} ${value & 255}`);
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

// Les voies visibles d'une banque, dans l'ordre d'affichage choisi.
const orderOf = bank => (bank === "strips" ? server.stripOrder : server.busOrder);
const visibleOrder = bank => orderOf(bank).filter(index => !server[bank][index].hidden);

function buildBank(bank, channels) {
  rows[bank] = channels.map((channel, index) => channel.hidden ? null : createRow(bank, index));
  const shown = visibleOrder(bank);
  const section = templates.group.content.firstElementChild.cloneNode(true);
  section.querySelector(".group-caption").textContent = BANK_CAPTIONS[bank];
  section.querySelector(".channels").append(...shown.map(index => rows[bank][index].root));
  banks[bank].replaceChildren(section);
  banks[bank].style.setProperty("--count", shown.length);
  banks[bank].classList.toggle("is-empty", shown.length === 0);
  if (sheet.bank === bank && !rows[bank][sheet.index]) sheet.element.close();
}

function applyBank(bank, channels) {
  const layout = `${orderOf(bank).join(",")}|${channels.map(channel => channel.hidden ? "0" : "1").join("")}`;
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
  renderWelcome();
  schedulePatch();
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
  swatches: document.getElementById("sheet-swatches"),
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
  sheet.selectColor(channel.color ?? "");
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

  // Pastilles de couleur : « aucune », puis la palette. La couleur est partagée par tous
  // les appareils, donc elle s'affiche au retour du serveur.
  let sendTimer;
  sheet.selectColor = createSwatches(sheet.swatches, (color, sliding) => {
    // Le sélecteur émet en continu pendant qu'on y glisse : seule la teinte où il s'arrête part.
    clearTimeout(sendTimer);
    sendTimer = setTimeout(() => {
      post("/api/color", { target: TARGETS[sheet.bank], index: sheet.index, color }).catch(report);
    }, sliding ? COLOR_SEND_DELAY_MS : 0);
  });
}

// Remplit un conteneur de pastilles : « aucune », la palette, puis une couleur libre par
// le sélecteur de couleur de l'appareil. onPick reçoit chaque choix (sliding : le
// sélecteur est encore ouvert). La fonction rendue coche la couleur en cours.
function createSwatches(container, onPick) {
  const presets = ["", ...COLORS].map(color => {
    const swatch = document.createElement("button");
    swatch.type = "button";
    swatch.className = "swatch";
    swatch.dataset.value = color;
    swatch.setAttribute("aria-label", color ? COLOR_NAMES[color] : "Aucune couleur");
    setColor(swatch, color);
    swatch.addEventListener("click", () => onPick(color, false));
    return swatch;
  });
  const custom = document.createElement("label");
  custom.className = "swatch swatch-custom";
  const picker = document.createElement("input");
  picker.type = "color";
  picker.value = CUSTOM_COLOR_DEFAULT;
  picker.setAttribute("aria-label", "Autre couleur");
  let pickedAt = -COLOR_SETTLE_MS;
  picker.addEventListener("input", () => {
    const color = picker.value.toLowerCase();
    pickedAt = performance.now();
    setColor(custom, color);
    onPick(color, true);
  });
  custom.append(picker);
  container.replaceChildren(...presets, custom);

  return color => {
    const isCustom = CUSTOM_COLOR.test(color);
    for (const swatch of presets) swatch.setAttribute("aria-pressed", swatch.dataset.value === color);
    custom.dataset.selected = isCustom;
    // Pendant qu'on choisit, le sélecteur garde la main : l'état du serveur a un temps de
    // retard, et le recaler dessus ferait sauter la teinte sous le doigt.
    if (isCustom && performance.now() - pickedAt < COLOR_SETTLE_MS) return;
    setColor(custom, isCustom ? color : "");
    if (isCustom) picker.value = color;
  };
}

// ───────────── Boutons macro ─────────────

const macrosPanel = document.getElementById("macros");
const macrosTab = document.getElementById("tab-macros");
const macroList = document.getElementById("macro-list");
const padToggle = document.getElementById("pad-toggle");
const macroButtons = new Map();    // identifiant du bouton -> bouton affiché
const heldMacros = new Map();      // boutons maintenus en ce moment : identifiant -> { button, timer }
const macroQueues = new Map();     // envois en cours par bouton, pour qu'ils partent dans l'ordre
const disarmTimers = new WeakMap();
let macrosShown = null;

// Encre lisible sur la couleur d'un élément : sombre sur une teinte claire, blanche sinon
// (luminance relative du WCAG). Vide si l'élément n'a pas de couleur.
function inkFor(element) {
  const channels = getComputedStyle(element).getPropertyValue("--channel-rgb").trim().split(/\s+/).map(Number);
  if (channels.length !== 3 || channels.some(Number.isNaN)) return "";
  const [red, green, blue] = channels.map(value => {
    const share = value / 255;
    return share <= 0.03928 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue > INK_LUMINANCE ? "dark" : "light";
}

// Colore un élément et choisit l'encre qui va avec. L'élément doit déjà être dans la page.
function paint(element, color) {
  setColor(element, color);
  element.dataset.ink = color ? inkFor(element) : "";
}

const appIconUrl = id => `/api/apps/icon?id=${encodeURIComponent(id)}`;
// « user:Jeux/Echecs.lnk » → « Echecs » : le nom du raccourci, sans dossier ni extension.
const appName = id => id.slice(id.indexOf(":") + 1).split("/").at(-1).replace(/\.[^.]+$/, "");

function createAppIcon(id) {
  const image = document.createElement("img");
  image.className = "app-icon";
  image.alt = "";
  image.loading = "lazy";
  image.draggable = false;
  image.src = appIconUrl(id);
  // Application retirée du PC : pas d'icône, le libellé suffit.
  image.addEventListener("error", () => image.remove());
  return image;
}

// Un bouton qui ouvre une application porte l'icône de celle-ci, sauf émoji choisi.
function fillMacroIcon(element, macro) {
  if (macro.kind === "app" && macro.app && !macro.icon) element.replaceChildren(createAppIcon(macro.app));
  else element.textContent = macro.icon ?? "";
}

function createMacroButton(macro) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "toggle macro";
  button.dataset.mode = macro.mode;
  button.dataset.wide = Boolean(macro.wide);
  // Un mot trop long pour une case étroite s'écrit plus petit plutôt que d'être coupé.
  button.dataset.long = macro.label.split(/\s+/).some(word => word.length > MACRO_LONG_WORD);
  const icon = document.createElement("span");
  icon.className = "macro-icon";
  fillMacroIcon(icon, macro);
  const label = document.createElement("span");
  label.className = "macro-label";
  label.textContent = macro.label;
  button.append(icon, label);
  return button;
}

// Les demandes d'un même bouton partent l'une après l'autre : un relâchement ne peut pas
// doubler l'appui qui le précède.
function sendMacro(id, on) {
  const sent = (macroQueues.get(id) ?? Promise.resolve()).then(() => post("/api/macros/trigger", { id, on }));
  macroQueues.set(id, sent.catch(() => {}));   // la file continue ; l'erreur est signalée par l'appelant
  return sent;
}

// Bouton maintenu : la demande est renouvelée tant que le doigt reste posé. Si la tablette
// se tait (veille, Wi-Fi coupé), c'est le PC qui relâche.
function holdMacro(macro, button) {
  if (heldMacros.has(macro.id)) return;
  const renew = () => sendMacro(macro.id, true).catch(error => {
    releaseMacro(macro.id);
    report(error);
  });
  heldMacros.set(macro.id, { button, timer: setInterval(renew, MACRO_HOLD_RENEW_MS) });
  button.dataset.held = "true";
  renew();
}

function releaseMacro(id) {
  const held = heldMacros.get(id);
  if (!held) return;
  clearInterval(held.timer);
  heldMacros.delete(id);
  held.button.dataset.held = "false";
  sendMacro(id, false).catch(report);
}

function releaseHeldMacros() {
  for (const id of [...heldMacros.keys()]) releaseMacro(id);
}

// Bouton à confirmation : le premier appui l'arme, le second (rendu vrai ici) agit.
function confirmedMacro(button) {
  const label = button.querySelector(".macro-label");
  const disarm = () => {
    button.dataset.armed = "false";
    label.textContent = button.dataset.label;
  };
  clearTimeout(disarmTimers.get(button));
  if (button.dataset.armed === "true") {
    disarm();
    return true;
  }
  button.dataset.armed = "true";
  button.dataset.label = label.textContent;
  label.textContent = "Confirmer ?";
  disarmTimers.set(button, setTimeout(disarm, ARMED_MS));
  return false;
}

function triggerMacro(macro, button) {
  if (macro.mode === "pulse") {
    // Impulsion : le serveur enfonce puis relâche le bouton lui-même.
    button.dataset.flash = "true";
    setTimeout(() => { button.dataset.flash = "false"; }, MACRO_FLASH_MS);
    post("/api/macros/trigger", { id: macro.id, on: true }).catch(report);
    return;
  }
  const wanted = button.getAttribute("aria-pressed") !== "true";
  button.setAttribute("aria-pressed", wanted);
  post("/api/macros/trigger", { id: macro.id, on: wanted }).catch(error => {
    button.setAttribute("aria-pressed", !wanted);
    report(error);
  });
}

function attachMacro(button, macro) {
  if (macro.mode !== "hold") {
    button.addEventListener("click", () => {
      if (!macro.confirm || confirmedMacro(button)) triggerMacro(macro, button);
    });
    return;
  }
  button.addEventListener("pointerdown", event => {
    if (event.button !== 0) return;
    button.setPointerCapture(event.pointerId);
    holdMacro(macro, button);
  });
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
    button.addEventListener(type, () => releaseMacro(macro.id));
  }
  button.addEventListener("contextmenu", event => event.preventDefault());   // l'appui long ne doit pas ouvrir de menu
}

// Les boutons sans groupe viennent d'abord, puis chaque groupe sous son intertitre, dans
// l'ordre où les groupes apparaissent.
function renderMacros(macros) {
  const signature = JSON.stringify(macros.map(({ on, ...shape }) => shape));
  if (signature !== macrosShown) {
    macrosShown = signature;
    releaseHeldMacros();
    macroButtons.clear();
    const groups = new Map([["", []]]);
    for (const macro of macros) {
      const name = macro.group ?? "";
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(macro);
    }
    const items = [];
    for (const [name, members] of groups) {
      if (name) {
        const caption = document.createElement("h3");
        caption.className = "macro-group";
        caption.textContent = name;
        items.push(caption);
      }
      for (const macro of members) {
        const button = createMacroButton(macro);
        attachMacro(button, macro);
        macroButtons.set(macro.id, button);
        items.push(button);
      }
    }
    macroList.replaceChildren(...items);
    for (const macro of macros) paint(macroButtons.get(macro.id), macro.color);
    macrosPanel.classList.toggle("is-empty", macros.length === 0);
    splitter.hidden = padToggle.hidden = macrosTab.hidden = macros.length === 0;
    if (macros.length === 0) {
      // Plus aucune macro alors que leur onglet ou leur pavé est ouvert : retour à la console.
      if (macrosTab.getAttribute("aria-selected") === "true") document.getElementById("tab-strips").click();
      if (document.body.dataset.view === "pad") setView("console");
    }
  }
  for (const macro of macros) {
    if (macro.mode !== "pulse") macroButtons.get(macro.id).setAttribute("aria-pressed", macro.on);
  }
}

function setupPad() {
  padToggle.addEventListener("click", () => setView(document.body.dataset.view === "pad" ? "console" : "pad"));
  let wanted = false;
  try {
    wanted = localStorage.getItem(PAD_STORAGE_KEY) === "1";
  } catch {
    // Stockage indisponible : on démarre sur la console.
  }
  if (wanted) setView("pad");
  // Un bouton maintenu ne survit ni à la mise en veille ni à la fermeture de la page.
  window.addEventListener("pagehide", releaseHeldMacros);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") releaseHeldMacros();
  });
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

// ───────────── Réorganisation des voies ─────────────

const reorderBar = document.getElementById("reorder-bar");
const mixerElement = document.getElementById("mixer");
let reordering = false;

function setReordering(active) {
  reordering = active;
  document.body.dataset.reorder = active;
  reorderBar.hidden = !active;
}

// En vue console, approcher un bord fait défiler la zone des voies.
function scrollNearEdges(pointerX) {
  const area = mixerElement.getBoundingClientRect();
  if (pointerX < area.left + REORDER_EDGE_PX) mixerElement.scrollLeft -= REORDER_SCROLL_PX;
  else if (pointerX > area.right - REORDER_EDGE_PX) mixerElement.scrollLeft += REORDER_SCROLL_PX;
}

// En mode réorganisation, glisser une voie la déplace parmi ses voisines (à l'horizontale
// en vue console, à la verticale en vue liste) ; l'ordre obtenu est enregistré au lâcher.
function setupReorder() {
  document.getElementById("reorder-done").addEventListener("click", () => setReordering(false));
  for (const [bank, element] of Object.entries(banks)) {
    let drag = null;
    const startOf = (item, horizontal) => (horizontal ? item.offsetLeft : item.offsetTop);
    const sizeOf = (item, horizontal) => (horizontal ? item.offsetWidth : item.offsetHeight);
    const pointerIn = (list, event, horizontal) => {
      const origin = list.getBoundingClientRect();
      return horizontal ? event.clientX - origin.left : event.clientY - origin.top;
    };

    element.addEventListener("pointerdown", event => {
      const channel = event.target.closest(".channel");
      if (!reordering || !channel || event.button !== 0) return;
      const horizontal = consoleLayout.matches;
      const list = channel.parentElement;
      drag = { channel, list, horizontal, grab: pointerIn(list, event, horizontal) - startOf(channel, horizontal) };
      channel.setPointerCapture(event.pointerId);
      channel.dataset.moving = "true";
    });

    element.addEventListener("pointermove", event => {
      if (!drag) return;
      const { channel, list, horizontal } = drag;
      if (horizontal) scrollNearEdges(event.clientX);
      const start = pointerIn(list, event, horizontal) - drag.grab;
      const center = start + sizeOf(channel, horizontal) / 2;
      // La voie prend place devant la première voisine dont elle n'a pas dépassé le milieu.
      const next = [...list.children].find(other =>
        other !== channel && center < startOf(other, horizontal) + sizeOf(other, horizontal) / 2) ?? null;
      if (channel.nextElementSibling !== next) list.insertBefore(channel, next);
      const offset = start - startOf(channel, horizontal);
      channel.style.transform = horizontal ? `translateX(${offset}px)` : `translateY(${offset}px)`;
    });

    const drop = () => {
      if (!drag) return;
      const { channel, list } = drag;
      drag = null;
      channel.style.transform = "";
      channel.dataset.moving = "false";
      const shown = [...list.children].map(item => Number(item.dataset.index));
      const hidden = orderOf(bank).filter(index => !shown.includes(index));
      post("/api/order", { target: TARGETS[bank], order: [...shown, ...hidden] }).catch(report);
    };
    element.addEventListener("pointerup", drop);
    element.addEventListener("pointercancel", drop);
  }
}

// ───────────── Routage par liens ─────────────
// Une vue « baie de brassage » : entrées à gauche, sorties à droite, un lien par envoi.
// On tire un lien d'une pastille à une autre pour le créer, on touche un lien pour le retirer.

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
const patch = {
  toggle: document.getElementById("patch-toggle"),
  element: document.getElementById("patch"),
  board: document.getElementById("patch-board"),
  lists: { strips: document.getElementById("patch-inputs"), buses: document.getElementById("patch-outputs") },
  lines: document.getElementById("patch-lines"),
  draft: document.createElementNS(SVG_NAMESPACE, "path"),
  focus: null,        // pastille mise en avant : { bank, index }
  dragging: false,
  scheduled: false,
};
patch.draft.setAttribute("class", "patch-draft");

// Redessine la vue au prochain rafraîchissement d'écran, une seule fois même si plusieurs
// voies changent d'un coup.
function schedulePatch() {
  if (patch.element.hidden || patch.scheduled) return;
  patch.scheduled = true;
  requestAnimationFrame(() => {
    patch.scheduled = false;
    renderPatch();
  });
}

function createPad(bank, index) {
  const channel = view[bank][index];
  const pad = document.createElement("button");
  pad.type = "button";
  pad.className = "patch-pad";
  pad.dataset.bank = bank;
  pad.dataset.index = index;
  pad.dataset.muted = channel.mute;
  pad.dataset.focus = patch.focus?.bank === bank && patch.focus.index === index;
  setColor(pad, channel.color);
  const title = document.createElement("span");
  title.className = "patch-pad-title";
  title.textContent = displayName(channel);
  const detail = document.createElement("small");
  // Un envoi vers une sortie masquée n'a pas de lien à l'écran : on le signale ici.
  const unseen = bank === "strips" ? server.routes.filter((_, route) => channel.routes[route] && view.buses[route]?.hidden) : [];
  detail.textContent = [channel.label ? channel.name : "", unseen.length ? `+ ${unseen.join(", ")}` : ""].filter(Boolean).join(" · ");
  pad.append(title, detail);
  return pad;
}

// Point d'accroche d'un lien sur une pastille, dans le repère du tableau.
function padAnchor(pad) {
  const box = pad.getBoundingClientRect();
  const board = patch.board.getBoundingClientRect();
  const x = pad.dataset.bank === "strips" ? box.right : box.left;
  return { x: x - board.left, y: box.top + box.height / 2 - board.top };
}

function linkCurve(from, to) {
  const bend = Math.max(30, (to.x - from.x) * 0.45);
  return `M${from.x} ${from.y}C${from.x + bend} ${from.y},${to.x - bend} ${to.y},${to.x} ${to.y}`;
}

function drawLinks() {
  const pads = { strips: new Map(), buses: new Map() };
  for (const pad of patch.board.querySelectorAll(".patch-pad")) pads[pad.dataset.bank].set(Number(pad.dataset.index), pad);
  const links = [];
  for (const [stripIndex, input] of pads.strips) {
    const strip = view.strips[stripIndex];
    strip.routes.forEach((enabled, busIndex) => {
      const output = pads.buses.get(busIndex);
      if (!enabled || !output) return;
      const curve = linkCurve(padAnchor(input), padAnchor(output));
      const link = document.createElementNS(SVG_NAMESPACE, "g");
      link.setAttribute("class", "patch-link");
      link.dataset.muted = strip.mute;
      link.dataset.dim = Boolean(patch.focus) && (patch.focus.bank === "strips" ? patch.focus.index !== stripIndex : patch.focus.index !== busIndex);
      setColor(link, strip.color);
      const line = document.createElementNS(SVG_NAMESPACE, "path");
      line.setAttribute("class", "patch-link-line");
      line.setAttribute("d", curve);
      // Un tracé invisible plus large, pour qu'un doigt attrape le lien.
      const hit = document.createElementNS(SVG_NAMESPACE, "path");
      hit.setAttribute("class", "patch-link-hit");
      hit.setAttribute("d", curve);
      hit.addEventListener("click", () => toggleRoute(stripIndex, busIndex));
      link.append(line, hit);
      links.push(link);
    });
  }
  patch.lines.replaceChildren(...links, patch.draft);
}

function renderPatch() {
  if (!server || patch.element.hidden || patch.dragging) return;
  for (const [bank, list] of Object.entries(patch.lists)) {
    list.replaceChildren(...visibleOrder(bank).map(index => {
      const item = document.createElement("li");
      item.append(createPad(bank, index));
      return item;
    }));
  }
  drawLinks();
}

// En mode console, trois vues se partagent l'écran : la console ("console"), le routage
// par liens ("patch") et le pavé de boutons macro ("pad"). Le pavé est retenu d'une
// ouverture à l'autre, pour une tablette qui ne sert qu'à cela.
function setView(name) {
  const patchActive = name === "patch";
  const padActive = name === "pad";
  patch.element.hidden = !patchActive;
  mainElement.classList.toggle("is-patch", patchActive);
  mainElement.classList.toggle("is-pad", padActive);
  document.body.dataset.view = name;
  patch.toggle.setAttribute("aria-pressed", patchActive);
  padToggle.setAttribute("aria-pressed", padActive);
  try {
    localStorage.setItem(PAD_STORAGE_KEY, padActive ? "1" : "0");
  } catch {
    // Stockage indisponible : la vue ne sera pas retenue.
  }
  if (name !== "console") setReordering(false);
  if (patchActive) renderPatch();
}

// Entrée et sortie reliées par un glissé, quel que soit le sens dans lequel il a été fait.
function patchPair(pad, target) {
  const input = pad.dataset.bank === "strips" ? pad : target;
  const output = input === pad ? target : pad;
  return { stripIndex: Number(input.dataset.index), busIndex: Number(output.dataset.index) };
}

function setupPatch() {
  patch.toggle.addEventListener("click", () => setView(patch.element.hidden ? "patch" : "console"));
  new ResizeObserver(schedulePatch).observe(patch.board);

  let drag = null;
  patch.board.addEventListener("pointerdown", event => {
    const pad = event.target.closest(".patch-pad");
    if (!pad || event.button !== 0) return;
    drag = { pad, x: event.clientX, y: event.clientY, moved: false, target: null };
    pad.setPointerCapture(event.pointerId);
  });

  patch.board.addEventListener("pointermove", event => {
    if (!drag) return;
    if (!drag.moved) {
      if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < PATCH_DRAG_PX) return;
      drag.moved = patch.dragging = true;
      drag.pad.dataset.source = "true";
    }
    const board = patch.board.getBoundingClientRect();
    const pointer = { x: event.clientX - board.left, y: event.clientY - board.top };
    const anchor = padAnchor(drag.pad);
    patch.draft.setAttribute("d", drag.pad.dataset.bank === "strips" ? linkCurve(anchor, pointer) : linkCurve(pointer, anchor));
    // Seule une pastille de l'autre colonne peut recevoir le lien.
    const under = document.elementFromPoint(event.clientX, event.clientY)?.closest(".patch-pad");
    const target = under && under.dataset.bank !== drag.pad.dataset.bank ? under : null;
    if (target !== drag.target) {
      drag.target?.removeAttribute("data-target");
      drag.target = target;
      // Refaire un lien qui existe le retire : la pastille et le tracé l'annoncent en rouge.
      let action = "";
      if (target) {
        const { stripIndex, busIndex } = patchPair(drag.pad, target);
        action = view.strips[stripIndex].routes[busIndex] ? "remove" : "add";
        target.dataset.target = action;
      }
      patch.draft.dataset.action = action;
    }
  });

  const endDrag = event => {
    if (!drag) return;
    const { pad, moved, target } = drag;
    drag = null;
    patch.dragging = false;
    patch.draft.removeAttribute("d");
    patch.draft.dataset.action = "";
    const released = event.type === "pointerup";
    if (!moved && released) {
      // Simple appui : met en avant les liens de cette pastille, ou annule la mise en avant.
      const same = patch.focus?.bank === pad.dataset.bank && patch.focus.index === Number(pad.dataset.index);
      patch.focus = same ? null : { bank: pad.dataset.bank, index: Number(pad.dataset.index) };
    } else if (target && released) {
      const { stripIndex, busIndex } = patchPair(pad, target);
      const removing = view.strips[stripIndex].routes[busIndex];
      toggleRoute(stripIndex, busIndex);
      showToast(`${displayName(view.strips[stripIndex])} → ${server.routes[busIndex]} : lien ${removing ? "retiré" : "créé"}`);
    }
    renderPatch();
  };
  patch.board.addEventListener("pointerup", endDrag);
  patch.board.addEventListener("pointercancel", endDrag);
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
    confirmOnSecondTap(button, name, `Rappeler ${name} ?`, () => {
      post("/api/scenes/apply", { name }).then(notify(`Scène « ${name} » rappelée`)).catch(report);
    });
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
  body: document.querySelector("#settings .settings-body"),
  tab: "channels",   // rubrique affichée, retenue tant que la page reste ouverte
  sorting: false,    // une ligne de bouton macro est en cours de déplacement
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
    item.querySelector('[data-action="save"]').addEventListener("click", () => {
      post("/api/scenes/save", { name }).then(notify(`Scène « ${name} » remplacée par l'état actuel`)).catch(report);
    });
    item.querySelector('[data-action="delete"]').addEventListener("click", () => {
      post("/api/scenes/delete", { name }).then(notify(`Scène « ${name} » supprimée`)).catch(report);
    });
    return item;
  }));

  // Pendant qu'on déplace une ligne, la liste reste telle que le doigt l'a rangée.
  if (!settings.sorting) {
    settings.macros.replaceChildren(...server.macros.map(macro => {
      const item = templates.macroRow.content.firstElementChild.cloneNode(true);
      item.dataset.id = macro.id;
      fillMacroIcon(item.querySelector(".macro-chip"), macro);
      item.querySelector("strong").textContent = macro.label;
      item.querySelector("small").textContent = [describeMacro(macro), macro.group].filter(Boolean).join(" · ");
      item.querySelector('[data-action="edit"]').addEventListener("click", () => openMacroEditor(macro));
      item.querySelector('[data-action="delete"]').addEventListener("click", () => {
        post("/api/macros/delete", { id: macro.id }).then(notify(`Bouton « ${macro.label} » retiré`)).catch(report);
      });
      return item;
    }));
    server.macros.forEach((macro, position) => paint(settings.macros.children[position].querySelector(".macro-chip"), macro.color));
  }

  document.getElementById("settings-scenes-empty").hidden = server.scenes.length > 0;
  document.getElementById("settings-macros-empty").hidden = server.macros.length > 0;
}

// ───────────── Réglages : éditeur de bouton macro ─────────────
// Le même formulaire sert à créer un bouton et à en modifier un ; un aperçu montre le
// bouton tel qu'il sera, couleur et contraste compris.

const macroEditor = {
  browser: document.getElementById("macro-browser"),
  form: document.getElementById("macro-form"),
  title: document.getElementById("macro-editor-title"),
  preview: document.getElementById("macro-preview"),
  index: document.getElementById("macro-index"),
  label: document.getElementById("macro-label"),
  kind: document.getElementById("macro-kind"),
  icon: document.getElementById("macro-icon"),
  icons: document.getElementById("macro-icons"),
  group: document.getElementById("macro-group"),
  groups: document.getElementById("macro-groups"),
  wide: document.getElementById("macro-wide"),
  confirm: document.getElementById("macro-confirm"),
  submit: document.getElementById("macro-submit"),
  action: document.getElementById("macro-action"),
  scene: document.getElementById("macro-scene"),
  sceneEmpty: document.getElementById("macro-scene-empty"),
  channelList: document.getElementById("macro-channels"),
  gain: document.getElementById("macro-gain"),
  appSearch: document.getElementById("macro-app-search"),
  appList: document.getElementById("macro-apps"),
  appStatus: document.getElementById("macro-apps-status"),
  app: "",     // identifiant de l'application à ouvrir
  apps: null,  // applications du PC, demandées à la première ouverture de la liste
  id: 0,       // 0 : création ; sinon l'identifiant du bouton modifié
  color: "",
  channels: new Set(),   // voies visées par une action sur les voies, sous la forme « strip:3 »
};

// Ce que fait un bouton, en clair, pour la liste des réglages.
function describeMacro(macro) {
  const count = macro.channels?.length ?? 0;
  const channels = `${count} voie${count > 1 ? "s" : ""}`;
  switch (macro.kind ?? "") {
    case "scene": return `Rappelle la scène « ${macro.scene} »`;
    case "mute": return `Coupe ${channels}`;
    case "gain": return `Met ${channels} à ${formatGain(macro.gain ?? 0)}`;
    case "app": return `Ouvre ${appName(macro.app ?? "")}`;
    default: return `N° ${macro.index} · ${MACRO_MODES[macro.mode]}`;
  }
}

function macroDraft() {
  const kind = macroEditor.action.value;
  // Une action de Régie impose son mode ; le serveur fait de même de son côté.
  const mode = { "": macroEditor.kind.value, mute: "toggle" }[kind] ?? "pulse";
  const action = { kind };
  if (kind === "") action.index = Number(macroEditor.index.value);
  if (kind === "scene") action.scene = macroEditor.scene.value;
  if (kind === "mute" || kind === "gain") {
    action.channels = [...macroEditor.channels].map(key => {
      const [target, index] = key.split(":");
      return { target, index: Number(index) };
    });
  }
  if (kind === "gain") action.gain = Number(macroEditor.gain.value);
  if (kind === "app") action.app = macroEditor.app;
  return {
    id: macroEditor.id,
    ...action,
    label: macroEditor.label.value.trim(),
    mode,
    color: macroEditor.color,
    icon: macroEditor.icon.value.trim(),
    wide: macroEditor.wide.checked,
    group: macroEditor.group.value.trim(),
    confirm: macroEditor.confirm.checked && mode !== "hold",
  };
}

// N'affiche que les champs de l'action choisie. Un groupe masqué est aussi désactivé,
// pour que ses champs obligatoires ne bloquent pas l'enregistrement.
function renderMacroAction() {
  const kind = macroEditor.action.value;
  for (const fields of macroEditor.form.querySelectorAll("[data-action-fields]")) {
    fields.hidden = fields.disabled = !fields.dataset.actionFields.split(" ").includes(kind);
  }
  for (const hint of macroEditor.form.querySelectorAll("[data-action-hint]")) hint.hidden = hint.dataset.actionHint !== kind;
  macroEditor.sceneEmpty.hidden = macroEditor.scene.options.length > 0;
  if (kind === "app" && !macroEditor.apps) loadApps();
}

// Sans accents ni majuscules, pour que « echecs » trouve « Échecs ».
const searchKey = text => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

async function loadApps() {
  macroEditor.apps = [];
  macroEditor.appStatus.textContent = "Lecture du menu Démarrer du PC…";
  try {
    const response = await fetch("/api/apps");
    if (!response.ok) throw new Error(await response.text());
    macroEditor.apps = (await response.json()).apps;
    renderApps();
  } catch (error) {
    macroEditor.apps = null;   // nouvel essai à la prochaine ouverture
    macroEditor.appStatus.textContent = `Liste des applications indisponible : ${error.message}`;
  }
}

function renderApps() {
  const apps = macroEditor.apps ?? [];
  const wanted = searchKey(macroEditor.appSearch.value.trim());
  const matches = apps.filter(app => searchKey(app.name).includes(wanted));
  // L'application choisie reste en tête, même quand la recherche ne la retient pas.
  const chosen = apps.find(app => app.id === macroEditor.app);
  const shown = [...(chosen ? [chosen] : []), ...matches.filter(app => app !== chosen)].slice(0, APP_CHOICES_SHOWN);
  macroEditor.appList.replaceChildren(...shown.map(app => {
    const choice = document.createElement("button");
    choice.type = "button";
    choice.className = "app-choice";
    choice.setAttribute("role", "option");
    choice.setAttribute("aria-selected", app.id === macroEditor.app);
    const name = document.createElement("span");
    name.textContent = app.name;
    choice.append(createAppIcon(app.id), name);
    choice.addEventListener("click", () => {
      macroEditor.app = app.id;
      if (!macroEditor.label.value.trim()) macroEditor.label.value = app.name.slice(0, macroEditor.label.maxLength);
      renderApps();
      renderMacroPreview();
    });
    return choice;
  }));
  const hidden = matches.length - shown.length;
  if (macroEditor.app && !chosen) macroEditor.appStatus.textContent = `« ${appName(macroEditor.app)} » n'est plus dans le menu Démarrer du PC.`;
  else if (apps.length === 0) macroEditor.appStatus.textContent = "Aucune application trouvée dans le menu Démarrer du PC.";
  else if (matches.length === 0) macroEditor.appStatus.textContent = "Aucune application ne correspond.";
  else macroEditor.appStatus.textContent = hidden > 0 ? `${hidden} autres applications : précise la recherche.` : "";
}

function renderMacroPreview() {
  renderMacroAction();
  const draft = macroDraft();
  // Un bouton maintenu agit dès que le doigt se pose : il n'y a rien à confirmer.
  macroEditor.confirm.disabled = draft.mode === "hold";
  const button = createMacroButton({ ...draft, label: draft.label || "Libellé" });
  macroEditor.preview.replaceChildren(button);
  paint(button, draft.color);
  for (const choice of macroEditor.icons.children) choice.setAttribute("aria-pressed", choice.textContent === draft.icon);
}

function openMacroEditor(macro = null) {
  macroEditor.id = macro?.id ?? 0;
  macroEditor.color = macro?.color ?? "";
  macroEditor.title.textContent = macro ? `Modifier « ${macro.label} »` : "Nouveau bouton";
  macroEditor.submit.textContent = macro ? "Enregistrer" : "Ajouter";
  const kind = macro?.kind ?? "";
  macroEditor.action.value = kind;
  macroEditor.index.value = kind === "" ? macro?.index ?? "" : "";
  macroEditor.label.value = macro?.label ?? "";
  macroEditor.kind.value = kind === "" ? macro?.mode ?? "pulse" : "pulse";
  // La scène d'un bouton reste proposée même si elle a été supprimée depuis.
  const scenes = [...new Set([...server.scenes, ...(macro?.scene ? [macro.scene] : [])])];
  macroEditor.scene.replaceChildren(...scenes.map(name => new Option(name)));
  macroEditor.scene.value = macro?.scene ?? scenes[0] ?? "";
  macroEditor.gain.value = macro?.gain ?? 0;
  macroEditor.app = macro?.app ?? "";
  macroEditor.apps = null;   // la liste est relue à chaque ouverture : le menu Démarrer a pu changer
  macroEditor.appSearch.value = "";
  macroEditor.appList.replaceChildren();
  macroEditor.channels = new Set((macro?.channels ?? []).map(channel => `${channel.target}:${channel.index}`));
  macroEditor.channelList.replaceChildren(...Object.entries(TARGETS).map(([bank, target]) => {
    const group = document.createElement("div");
    group.className = "settings-group";
    const caption = document.createElement("span");
    caption.className = "settings-group-caption";
    caption.textContent = BANK_CAPTIONS[bank];
    group.append(caption, ...view[bank].map((channel, index) => {
      const key = `${target}:${index}`;
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "toggle visibility";
      chip.textContent = displayName(channel);
      chip.setAttribute("aria-pressed", macroEditor.channels.has(key));
      chip.addEventListener("click", () => {
        if (!macroEditor.channels.delete(key)) macroEditor.channels.add(key);
        chip.setAttribute("aria-pressed", macroEditor.channels.has(key));
      });
      return chip;
    }));
    return group;
  }));
  macroEditor.icon.value = macro?.icon ?? "";
  macroEditor.group.value = macro?.group ?? "";
  macroEditor.wide.checked = Boolean(macro?.wide);
  macroEditor.confirm.checked = Boolean(macro?.confirm);
  const groups = [...new Set(server.macros.map(other => other.group).filter(Boolean))];
  macroEditor.groups.replaceChildren(...groups.map(name => new Option(name)));
  macroEditor.selectColor(macroEditor.color);
  macroEditor.browser.hidden = true;
  macroEditor.form.hidden = false;
  settings.body.scrollTop = 0;
  renderMacroPreview();
}

function closeMacroEditor() {
  macroEditor.form.hidden = true;
  macroEditor.browser.hidden = false;
}

function setupMacroEditor() {
  macroEditor.selectColor = createSwatches(document.getElementById("macro-swatches"), color => {
    macroEditor.color = color;
    macroEditor.selectColor(color);
    renderMacroPreview();
  });
  macroEditor.icons.replaceChildren(...MACRO_ICONS.map(icon => {
    const choice = document.createElement("button");
    choice.type = "button";
    choice.textContent = icon;
    choice.addEventListener("click", () => {
      macroEditor.icon.value = macroEditor.icon.value.trim() === icon ? "" : icon;
      renderMacroPreview();
    });
    return choice;
  }));
  macroEditor.form.addEventListener("input", renderMacroPreview);
  document.getElementById("macro-add").addEventListener("click", () => openMacroEditor());
  document.getElementById("macro-cancel").addEventListener("click", closeMacroEditor);
  macroEditor.appSearch.addEventListener("input", event => {
    event.stopPropagation();   // la recherche ne change pas le bouton : l'aperçu reste tel quel
    renderApps();
  });
  const learn = document.getElementById("macro-learn");
  learn.addEventListener("click", async () => {
    // Le PC répond dès qu'un bouton bouge dans MacroButtons, ou au bout de dix secondes.
    learn.disabled = true;
    learn.textContent = "Appuie dans MacroButtons…";
    try {
      const response = await fetch("/api/macros/learn", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      if (!response.ok) throw new Error(await response.text());
      const { index } = await response.json();
      if (index < 0) {
        showToast("Aucun appui détecté. MacroButtons est-il lancé ?", "error");
      } else {
        macroEditor.index.value = index;
        renderMacroPreview();
        showToast(`Bouton n° ${index} détecté`);
      }
    } catch (error) {
      report(error);
    } finally {
      learn.disabled = false;
      learn.textContent = "Détecter";
    }
  });
  document.getElementById("macro-test").addEventListener("click", () => {
    if (macroEditor.index.value === "" || !macroEditor.index.checkValidity()) {
      showToast("Indique d'abord un numéro de 0 à 79", "error");
      return;
    }
    const index = Number(macroEditor.index.value);
    post("/api/macros/test", { index }).then(notify(`Appui envoyé au bouton n° ${index}`)).catch(report);
  });
  macroEditor.form.addEventListener("submit", event => {
    event.preventDefault();
    const draft = macroDraft();
    if (!draft.label) return;
    if (draft.channels?.length === 0) {
      showToast("Choisis au moins une voie", "error");
      return;
    }
    if (draft.kind === "app" && !draft.app) {
      showToast("Choisis une application", "error");
      return;
    }
    post("/api/macros/save", draft).then(() => {
      closeMacroEditor();
      showToast(`Bouton « ${draft.label} » ${draft.id ? "modifié" : "ajouté"}`);
    }).catch(report);
  });
}

// Les lignes de la liste se déplacent par leur poignée ; l'ordre est enregistré au lâcher.
function setupMacroSorting() {
  const list = settings.macros;
  const idsOf = () => [...list.children].map(row => Number(row.dataset.id));
  let drag = null;
  list.addEventListener("pointerdown", event => {
    const grip = event.target.closest(".grip");
    if (!grip || event.button !== 0) return;
    const item = grip.closest("li");
    drag = { item, grab: event.clientY - item.getBoundingClientRect().top, before: idsOf().join() };
    grip.setPointerCapture(event.pointerId);
    item.dataset.moving = "true";
    settings.sorting = true;
  });
  list.addEventListener("pointermove", event => {
    if (!drag) return;
    const { item } = drag;
    // Approcher le haut ou le bas de la fenêtre fait défiler la liste.
    const area = settings.body.getBoundingClientRect();
    if (event.clientY < area.top + REORDER_EDGE_PX) settings.body.scrollTop -= REORDER_SCROLL_PX;
    else if (event.clientY > area.bottom - REORDER_EDGE_PX) settings.body.scrollTop += REORDER_SCROLL_PX;
    const start = event.clientY - list.getBoundingClientRect().top - drag.grab;
    const center = start + item.offsetHeight / 2;
    // La ligne prend place devant la première voisine dont elle n'a pas dépassé le milieu.
    const next = [...list.children].find(other => other !== item && center < other.offsetTop + other.offsetHeight / 2) ?? null;
    if (item.nextElementSibling !== next) list.insertBefore(item, next);
    item.style.transform = `translateY(${start - item.offsetTop}px)`;
  });
  const drop = () => {
    if (!drag) return;
    const { item, before } = drag;
    drag = null;
    item.style.transform = "";
    item.dataset.moving = "false";
    settings.sorting = false;
    const order = idsOf();
    if (order.join() === before) return;
    post("/api/macros/order", { order }).catch(error => {
      report(error);
      renderSettings();   // l'ordre refusé ne doit pas rester affiché
    });
  };
  list.addEventListener("pointerup", drop);
  list.addEventListener("pointercancel", drop);
}

// Affiche une rubrique des réglages et ouvre la fenêtre si elle ne l'est pas déjà.
function openSettings(tab = settings.tab) {
  settings.tab = tab;
  for (const button of settings.element.querySelectorAll("[data-settings-tab]")) {
    button.setAttribute("aria-selected", button.dataset.settingsTab === tab);
  }
  for (const panel of settings.element.querySelectorAll("[data-settings-panel]")) {
    panel.hidden = panel.dataset.settingsPanel !== tab;
  }
  if (settings.element.open) return;
  closeMacroEditor();
  renderSettings();
  refreshUpdate();
  settings.element.showModal();
}

// ───────────── Accueil ─────────────

const welcome = document.getElementById("welcome");

function welcomeDismissed() {
  try {
    return localStorage.getItem(WELCOME_STORAGE_KEY) === "1";
  } catch {
    return false;   // stockage indisponible : le message reviendra à chaque ouverture
  }
}

// Le message d'accueil ne s'affiche que sur une installation encore vierge (ni scène ni
// bouton macro), et plus jamais sur cet appareil une fois refermé.
function renderWelcome() {
  welcome.hidden = welcomeDismissed() || server.scenes.length > 0 || server.macros.length > 0;
}

// Une fenêtre qui se ferme ne doit pas emporter le message qu'elle affichait.
function setupToast() {
  for (const dialog of document.querySelectorAll("dialog")) {
    dialog.addEventListener("close", () => document.body.append(toastElement));
  }
}

function setupWelcome() {
  const dismiss = () => {
    try {
      localStorage.setItem(WELCOME_STORAGE_KEY, "1");
    } catch {
      // Stockage indisponible : on se contente de masquer le message pour cette fois.
    }
    welcome.hidden = true;
  };
  document.getElementById("welcome-dismiss").addEventListener("click", dismiss);
  document.getElementById("welcome-help").addEventListener("click", () => {
    dismiss();
    openSettings("help");
  });
}

// ───────────── Clavier virtuel ─────────────
// Sur tablette, l'ouverture du clavier dans une fenêtre fait remonter toute la page, et
// Safari ne la redescend pas toujours à la fermeture. On tient donc la page immobile
// (styles), on cale les fenêtres dans la zone restée visible, et on recale la page dès
// que le clavier se referme ou qu'un champ perd le focus.

function resetPageScroll() {
  if (window.scrollX !== 0 || window.scrollY !== 0) window.scrollTo(0, 0);
}

function setupKeyboard() {
  const viewport = window.visualViewport;
  if (!viewport) return;
  const root = document.documentElement;
  const update = () => {
    const open = window.innerHeight - viewport.height > KEYBOARD_MIN_HEIGHT_PX;
    root.style.setProperty("--visible-height", `${viewport.height}px`);
    root.style.setProperty("--visible-top", `${viewport.offsetTop}px`);
    root.style.setProperty("--keyboard-inset", `${Math.max(0, root.clientHeight - viewport.offsetTop - viewport.height)}px`);
    document.body.dataset.keyboard = open;
    if (open) document.activeElement?.scrollIntoView({ block: "nearest" });
    else resetPageScroll();
  };
  viewport.addEventListener("resize", update);
  viewport.addEventListener("scroll", update);
  const isTextField = element => element?.matches?.("input, select, textarea") ?? false;
  document.addEventListener("focusout", () => {
    // Laisse le temps au focus de passer à un autre champ avant de conclure.
    setTimeout(() => { if (!isTextField(document.activeElement)) resetPageScroll(); }, FOCUS_SETTLE_MS);
  });
  update();
}

// ───────────── Mise à jour de Régie ─────────────

const update = {
  status: document.getElementById("update-status"),
  apply: document.getElementById("update-apply"),
  check: document.getElementById("update-check"),
};

// Interroge le PC, qui demande lui-même à GitHub s'il existe une version plus récente.
// Le PC garde la réponse quelques minutes ; `force` lui fait reposer la question.
async function refreshUpdate(force = false) {
  update.apply.hidden = true;
  update.check.disabled = true;
  if (force) update.status.textContent = "Vérification en cours…";
  try {
    const response = force
      ? await fetch("/api/update/check", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })
      : await fetch("/api/update");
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
  } finally {
    update.check.disabled = false;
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
  document.getElementById("settings-open").addEventListener("click", () => openSettings());
  for (const button of settings.element.querySelectorAll("[data-settings-tab]")) {
    button.addEventListener("click", () => openSettings(button.dataset.settingsTab));
  }
  confirmOnSecondTap(update.apply, "Installer la mise à jour", "Redémarrer Régie ?", applyUpdate);
  update.check.addEventListener("click", () => refreshUpdate(true));
  document.getElementById("reorder-start").addEventListener("click", () => {
    settings.element.close();
    setView("console");
    setReordering(true);
  });
  document.getElementById("settings-close").addEventListener("click", () => settings.element.close());
  settings.element.addEventListener("click", event => {
    if (event.target === settings.element) settings.element.close();
  });
  confirmOnSecondTap(document.getElementById("engine-restart"), "Redémarrer le moteur audio", "Couper le son un instant ?", () => {
    post("/api/engine/restart", {}).then(() => showToast("Redémarrage du moteur audio demandé")).catch(report);
  });
  settings.form.addEventListener("submit", event => {
    event.preventDefault();
    const name = settings.name.value.trim();
    if (!name) return;
    post("/api/scenes/save", { name }).then(() => {
      settings.name.value = "";
      showToast(`Scène « ${name} » enregistrée`);
    }).catch(report);
  });
}

// ───────────── Mise en route ─────────────

// ───────────── Connexion au serveur ─────────────

const connection = { source: null, lastEventAt: 0, lastConnectAt: 0, stale: false, voicemeeter: false, version: "" };
const loadingElement = document.getElementById("loading");

// Bloque les réglages quand l'affichage est périmé ou l'écran verrouillé.
function updateInteractivity() {
  const blocked = connection.stale || lock.engaged;
  mainElement.inert = scenesElement.inert = blocked;   // la console entière, macros comprises
  if (blocked) releaseHeldMacros();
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
    const state = JSON.parse(event.data);
    // Régie vient d'être mis à jour sur le PC : la page, restée ouverte ou installée sur
    // l'écran d'accueil, se recharge pour prendre les nouveaux fichiers.
    if (connection.version && state.version !== connection.version) {
      location.reload();
      return;
    }
    connection.version = state.version;
    loadingElement.hidden = true;
    setStale(false);
    applyState(state);
  });
  source.addEventListener("levels", event => {
    connection.lastEventAt = performance.now();
    applyLevels(JSON.parse(event.data));
  });
  source.addEventListener("error", () => {
    loadingElement.hidden = true;   // le message d'erreur doit se voir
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
    schedulePatch();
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
setupReorder();
setupPatch();
setupPad();
setupMacroEditor();
setupMacroSorting();
setupWelcome();
setupToast();
setupKeyboard();
setupOrientation();
setupLock();
setupConnection();
setupPairing().catch(() => {});
