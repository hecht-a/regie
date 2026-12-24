// Outils des tests de bout en bout : pilote Chrome par le DevTools Protocol, en émulation
// tactile, et collecte les vérifications. Aucune dépendance (Node 22 ou plus récent).

import { writeFileSync } from "node:fs";

export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const CONNECT_ATTEMPTS = 40;
const READY_ATTEMPTS = 60;

// Ouvre un onglet dans le Chrome lancé avec --remote-debugging-port et renvoie de quoi
// le piloter.
export async function openPage(debugUrl = "http://127.0.0.1:9333") {
  let target;
  for (let attempt = 0; attempt < CONNECT_ATTEMPTS && !target; attempt++) {
    try {
      target = await (await fetch(`${debugUrl}/json/new?about:blank`, { method: "PUT" })).json();
    } catch {
      await sleep(250);
    }
  }
  if (!target) throw new Error(`Chrome injoignable sur ${debugUrl}`);

  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let nextId = 0;
  const pending = new Map();
  const errors = [];
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      pending.get(message.id)(message);
      pending.delete(message.id);
    }
    if (message.method === "Runtime.exceptionThrown") {
      errors.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text);
    }
    if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
      errors.push(message.params.args.map(argument => argument.value ?? argument.description).join(" "));
    }
  };

  const send = (method, params = {}) => new Promise(resolve => {
    pending.set(++nextId, message => resolve(message.result ?? message));
    socket.send(JSON.stringify({ id: nextId, method, params }));
  });
  const evaluate = async expression =>
    (await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result?.value;
  const quote = value => JSON.stringify(value);

  const touch = (type, x, y) =>
    send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });

  // Rectangle de la n-ième correspondance d'un sélecteur (null si absente).
  const box = (selector, nth = 0) => evaluate(`(() => {
    const element = document.querySelectorAll(${quote(selector)})[${nth}];
    if (!element) return null;
    const r = element.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, width: r.width, height: r.height, left: r.x, top: r.y };
  })()`);

  const tap = async (selector, nth = 0) => {
    // Comme un utilisateur, on fait d'abord défiler jusqu'à l'élément s'il est hors de vue.
    await evaluate(`document.querySelectorAll(${quote(selector)})[${nth}]?.scrollIntoView({ block: "nearest", inline: "nearest" })`);
    const target = await box(selector, nth);
    if (!target) throw new Error(`élément introuvable : ${selector} [${nth}]`);
    await touch("touchStart", target.x, target.y);
    await touch("touchEnd");
    await sleep(300);
  };

  const hold = async (selector, ms) => {
    const target = await box(selector);
    await touch("touchStart", target.x, target.y);
    await sleep(ms);
    await touch("touchEnd");
    await sleep(250);
  };

  // Glissé en ligne droite, par petits pas comme un doigt.
  const drag = async (fromX, fromY, toX, toY, steps = 14) => {
    await touch("touchStart", fromX, fromY);
    for (let step = 1; step <= steps; step++) {
      await touch("touchMove", fromX + (toX - fromX) * step / steps, fromY + (toY - fromY) * step / steps);
      await sleep(14);
    }
    await touch("touchEnd");
    await sleep(500);
  };

  // Attend que la console soit affichée et à jour (le premier chargement de Chrome est lent).
  const ready = async () => {
    for (let attempt = 0; attempt < READY_ATTEMPTS; attempt++) {
      const shown = await evaluate(`document.querySelectorAll(".channel").length > 0 && document.body.dataset.stale !== "true"`);
      if (shown) {
        await sleep(300);
        return;
      }
      await sleep(250);
    }
    throw new Error("la console ne s'affiche pas");
  };

  await send("Runtime.enable");
  await send("Emulation.setTouchEmulationEnabled", { enabled: true });

  return {
    send, evaluate, touch, box, tap, hold, drag, ready, errors,
    texts: selector => evaluate(`[...document.querySelectorAll(${quote(selector)})].map(e => e.textContent.replace(/\\s+/g, " ").trim())`),
    count: selector => evaluate(`document.querySelectorAll(${quote(selector)}).length`),
    pressed: (selector, nth = 0) => evaluate(`document.querySelectorAll(${quote(selector)})[${nth}]?.getAttribute("aria-pressed")`),
    visible: selector => evaluate(`(() => { const e = document.querySelector(${quote(selector)}); return Boolean(e) && !e.hidden && getComputedStyle(e).display !== "none"; })()`),
    // Appel direct de l'API depuis la page, avec son cookie d'accès.
    api: (path, body) => evaluate(`fetch(${quote(path)}, { method: "POST", headers: { "Content-Type": "application/json" }, body: ${quote(JSON.stringify(body))} }).then(r => r.status)`),
    device: (width, height) => send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: true }),
    theme: value => send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value }] }),
    navigate: async url => { await send("Page.navigate", { url }); await ready(); },
    reload: async () => { await send("Page.reload"); await sleep(500); await ready(); },
    // Pose la valeur d'un champ comme le ferait une saisie. React suit la valeur de ses champs :
    // il faut passer par le mutateur natif, puis émettre les événements qu'il écoute.
    fill: (selector, value) => evaluate(`(() => {
      const field = document.querySelector(${quote(selector)});
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value").set.call(field, ${quote(value)});
      field.dispatchEvent(new Event("input", { bubbles: true }));
      field.dispatchEvent(new Event("change", { bubbles: true }));
    })()`),
    type: async (selector, text) => { await tap(selector); await send("Input.insertText", { text }); await sleep(120); },
    screenshot: async path => writeFileSync(path, Buffer.from((await send("Page.captureScreenshot", { format: "png" })).data, "base64")),
    close: () => send("Browser.close"),
  };
}

// Petit carnet de vérifications : chaque échec est affiché, le bilan donne le code de sortie.
export function createChecks() {
  let failures = 0;
  let total = 0;
  let section = "";
  return {
    section(name) {
      section = name;
      console.log(`\n${name}`);
    },
    check(label, ok, detail = "") {
      total++;
      if (!ok) failures++;
      console.log(`  [${ok ? "OK" : "ÉCHEC"}] ${label}${ok || detail === "" ? "" : ` — ${JSON.stringify(detail)}`}`);
    },
    summary() {
      console.log(`\n${failures === 0 ? "TOUT EST VERT" : "DES TESTS ÉCHOUENT"} : ${total - failures}/${total} vérifications (dernière section : ${section})`);
      return failures === 0 ? 0 : 1;
    },
  };
}
