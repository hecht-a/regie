import { post } from "./api";
import { clamp, roundGain } from "./lib/format";
import { getState, setState } from "./store";
import { EFFECT_LEVEL_MAX, TARGETS, type Bank, type Channel, type MixerState } from "./types";
import { report } from "./ui";

// Commandes du mixeur. Un réglage s'affiche tout de suite (optimiste), part vers le
// serveur, puis la voie se recale sur ce que le serveur renvoie.

const SEND_INTERVAL_MS = 50;   // au plus 20 envois de gain par seconde et par voie
const LOCK_MS = 300;           // après un réglage, la voie ignore le serveur ce temps-là

type Timer = ReturnType<typeof setTimeout>;
const locks = new Map<string, Timer | null>();   // voie -> minuterie de recalage (null pendant un glissé)
const gainQueue = new Map<string, { value: number; timer: Timer }>();

const keyOf = (bank: Bank, index: number) => `${bank}:${index}`;
const send = (bank: Bank, index: number, command: Record<string, unknown>) =>
  post("/api/set", { target: TARGETS[bank], index, ...command });

// ───────────── État reçu du serveur ─────────────

// Garde l'ancienne valeur quand la nouvelle lui est identique : un composant qui la lit
// n'a alors rien à redessiner.
function reuse<T>(previous: T | undefined, next: T): T {
  if (previous === undefined) return next;
  if (Array.isArray(previous) && Array.isArray(next)) {
    const items = next.map((item, position) => reuse(previous[position], item));
    const unchanged = items.length === previous.length && items.every((item, position) => item === previous[position]);
    return (unchanged ? previous : items) as T;
  }
  return JSON.stringify(previous) === JSON.stringify(next) ? previous : next;
}

export function applyState(received: MixerState) {
  if (!received.connected) {
    setState({
      status: { state: "offline", text: "Voicemeeter arrêté" },
      notice: "Voicemeeter n'est pas lancé sur le PC. L'affichage reprendra dès son démarrage.",
    });
    return;
  }
  setState(current => {
    const previous = current.server;
    const server: MixerState = {
      ...received,
      stripOrder: reuse(previous?.stripOrder, received.stripOrder),
      busOrder: reuse(previous?.busOrder, received.busOrder),
      routes: reuse(previous?.routes, received.routes),
      effects: reuse(previous?.effects, received.effects ?? []),
      controls: reuse(previous?.controls, received.controls ?? []),
      scenes: reuse(previous?.scenes, received.scenes),
      macros: reuse(previous?.macros, received.macros),
      strips: reuse(previous?.strips, received.strips),
      buses: reuse(previous?.buses, received.buses),
    };
    // Une voie en cours de réglage garde ce que le doigt lui a donné.
    const shown = (bank: Bank) => reuse(current.view[bank], server[bank].map((channel, index) =>
      (locks.has(keyOf(bank, index)) && current.view[bank][index]) || channel));
    return {
      server,
      view: { strips: shown("strips"), buses: shown("buses") },
      status: { state: "online", text: "Connecté" },
      notice: "",
    };
  });
}

// Remplace l'état reçu, en attendant que le serveur confirme (ordre des voies, bouton
// macro enfoncé). Rend de quoi revenir en arrière si le serveur refuse.
export function patchServer(change: (server: MixerState) => Partial<MixerState>): () => void {
  const before = getState().server;
  if (!before) return () => {};
  const patched = { ...before, ...change(before) };
  setState({ server: patched });
  return () => {
    // Si le serveur a parlé entre-temps, c'est lui qui a raison.
    if (getState().server === patched) setState({ server: before });
  };
}

// ───────────── Affichage d'une voie ─────────────

function patchChannel(bank: Bank, index: number, change: (channel: Channel) => Channel) {
  setState(current => ({
    view: { ...current.view, [bank]: current.view[bank].map((channel, position) => (position === index ? change(channel) : channel)) },
  }));
}

// Recale une voie sur le dernier état du serveur.
function syncChannel(bank: Bank, index: number) {
  const channel = getState().server?.[bank][index];
  if (channel) patchChannel(bank, index, () => channel);
}

// Pendant un glissé, la voie n'écoute plus le serveur.
export function holdChannel(bank: Bank, index: number) {
  const key = keyOf(bank, index);
  clearTimeout(locks.get(key) ?? undefined);
  locks.set(key, null);
}

export function releaseChannel(bank: Bank, index: number) {
  const key = keyOf(bank, index);
  clearTimeout(locks.get(key) ?? undefined);
  locks.set(key, setTimeout(() => {
    locks.delete(key);
    syncChannel(bank, index);
  }, LOCK_MS));
}

function fail(bank: Bank, index: number, error: unknown) {
  const key = keyOf(bank, index);
  clearTimeout(locks.get(key) ?? undefined);
  locks.delete(key);
  syncChannel(bank, index);
  setState({ notice: error instanceof Error ? error.message : String(error) });
}

// ───────────── Mute, solo, envois ─────────────

// Applique un réglage à bascule : affichage immédiat, puis envoi.
function applySwitch(bank: Bank, index: number, change: (channel: Channel) => Channel, command: Record<string, unknown>) {
  patchChannel(bank, index, change);
  releaseChannel(bank, index);
  send(bank, index, command).catch(error => fail(bank, index, error));
}

export function toggle(bank: Bank, index: number, param: "mute" | "solo") {
  const wanted = !getState().view[bank][index][param];
  applySwitch(bank, index, channel => ({ ...channel, [param]: wanted }), { param, value: wanted ? 1 : 0 });
}

export function toggleRoute(index: number, routeIndex: number) {
  const { view, server } = getState();
  if (!server) return;
  const wanted = !view.strips[index].routes?.[routeIndex];
  applySwitch("strips", index,
    channel => ({ ...channel, routes: (channel.routes ?? []).map((enabled, position) => (position === routeIndex ? wanted : enabled)) }),
    { param: "route", route: server.routes[routeIndex], value: wanted ? 1 : 0 });
}

export const hasRoute = (stripIndex: number, routeIndex: number) => Boolean(getState().view.strips[stripIndex]?.routes?.[routeIndex]);

// ───────────── Effets ─────────────

// Un effet se règle de deux côtés : l'envoi d'une entrée, le retour sur une sortie.
export type EffectSide = "send" | "return";
const EFFECT_SIDES = { send: { bank: "strips", field: "sends" }, return: { bank: "buses", field: "returns" } } as const;
const latestQueue = new Map<string, { value: number; timer: Timer }>();

// Envoie un réglage de curseur sans inonder le PC : pendant un glissé les envois sont
// espacés, et la dernière valeur gagne.
function sendLatest(key: string, bank: Bank, index: number, value: number, command: (value: number) => Record<string, unknown>) {
  releaseChannel(bank, index);
  const queued = latestQueue.get(key);
  if (queued) {
    queued.value = value;
    return;
  }
  const timer = setTimeout(() => {
    const latest = latestQueue.get(key)?.value ?? value;
    latestQueue.delete(key);
    send(bank, index, command(latest)).catch(error => fail(bank, index, error));
  }, SEND_INTERVAL_MS);
  latestQueue.set(key, { value, timer });
}

export const effectLevel = (side: EffectSide, channelIndex: number, effectIndex: number) =>
  getState().view[EFFECT_SIDES[side].bank][channelIndex]?.[EFFECT_SIDES[side].field]?.[effectIndex] ?? 0;

// Règle un envoi ou un retour, de 0 (rien) à 10. L'affichage suit tout de suite.
export function setEffectLevel(side: EffectSide, channelIndex: number, effectIndex: number, level: number) {
  const { bank, field } = EFFECT_SIDES[side];
  const effect = getState().server?.effects[effectIndex];
  const rounded = Math.round(clamp(level, 0, EFFECT_LEVEL_MAX) * 10) / 10;
  if (!effect || rounded === effectLevel(side, channelIndex, effectIndex)) return;
  patchChannel(bank, channelIndex, channel => ({
    ...channel,
    [field]: (channel[field] ?? []).map((value, position) => (position === effectIndex ? rounded : value)),
  }));
  sendLatest(`${side}:${channelIndex}:${effectIndex}`, bank, channelIndex, rounded, value => ({ param: side, effect: effect.key, value }));
}

// Allume un effet interne arrêté (on vient de lui donner un envoi ou un retour).
export function switchEffectOn(effectIndex: number) {
  const effect = getState().server?.effects[effectIndex];
  if (effect?.switchable && !effect.on) toggleEffect(effectIndex);
}

// ───────────── Traitements d'une voie et niveau d'un lien ─────────────

// Règle un traitement (compresseur, égaliseur, limiteur…) d'une voie qui le possède, dans
// les bornes que le serveur lui donne.
export function setControl(bank: Bank, index: number, key: string, value: number) {
  const info = getState().server?.controls.find(known => known.target === TARGETS[bank] && known.key === key);
  const current = getState().view[bank][index]?.controls?.[key];
  if (!info || current === undefined) return;
  const precision = Math.round(1 / info.step);   // 1 pour un pas entier, 10 au dixième, 100 pour un pavé
  const rounded = Math.round(clamp(value, info.min, info.max) * precision) / precision;
  if (rounded === current) return;
  patchChannel(bank, index, channel => ({ ...channel, controls: { ...channel.controls, [key]: rounded } }));
  sendLatest(`control:${bank}:${index}:${key}`, bank, index, rounded, latest => ({ param: "control", control: key, value: latest }));
}

// Règle le niveau d'un lien : celui de l'entrée dans cette sortie-là seulement.
export function setRouteGain(stripIndex: number, routeIndex: number, gain: number) {
  const { server, view } = getState();
  const current = view.strips[stripIndex]?.routeGains?.[routeIndex];
  const rounded = roundGain(gain);
  if (!server || current === undefined || rounded === current) return;
  patchChannel("strips", stripIndex, channel => ({
    ...channel,
    routeGains: (channel.routeGains ?? []).map((value, position) => (position === routeIndex ? rounded : value)),
  }));
  sendLatest(`routeGain:${stripIndex}:${routeIndex}`, "strips", stripIndex, rounded, latest => ({ param: "routeGain", route: server.routes[routeIndex], value: latest }));
}

// Allume ou arrête un effet interne.
export function toggleEffect(effectIndex: number) {
  const effect = getState().server?.effects[effectIndex];
  if (!effect?.switchable) return;
  const on = !effect.on;
  const revert = patchServer(server => ({
    effects: server.effects.map((current, position) => (position === effectIndex ? { ...current, on } : current)),
  }));
  post("/api/set", { target: "effect", param: "on", effect: effect.key, value: on ? 1 : 0 }).catch(error => {
    revert();
    report(error);
  });
}

// ───────────── Gain ─────────────

export function flushGain(bank: Bank, index: number) {
  const key = keyOf(bank, index);
  const queued = gainQueue.get(key);
  if (!queued) return;
  clearTimeout(queued.timer);
  gainQueue.delete(key);
  send(bank, index, { param: "gain", value: queued.value }).catch(error => fail(bank, index, error));
}

// Change le gain affiché et programme l'envoi : la dernière valeur gagne.
export function setGain(bank: Bank, index: number, gain: number) {
  const rounded = roundGain(gain);
  if (rounded === getState().view[bank][index].gain) return;
  patchChannel(bank, index, channel => ({ ...channel, gain: rounded }));
  const key = keyOf(bank, index);
  const queued = gainQueue.get(key);
  if (queued) queued.value = rounded;
  else gainQueue.set(key, { value: rounded, timer: setTimeout(() => flushGain(bank, index), SEND_INTERVAL_MS) });
}

// Réglage ponctuel du gain (clavier, panneau de détail, double appui).
export function nudgeGain(bank: Bank, index: number, gain: number) {
  setGain(bank, index, gain);
  flushGain(bank, index);
  releaseChannel(bank, index);
}

// ───────────── Ordre et visibilité des voies ─────────────

export const orderOf = (server: MixerState, bank: Bank) => (bank === "strips" ? server.stripOrder : server.busOrder);
// Les voies visibles d'une banque, dans l'ordre d'affichage choisi.
export const visibleOrder = (server: MixerState, bank: Bank) => orderOf(server, bank).filter(index => !server[bank][index].hidden);

// Enregistre l'ordre des voies visibles ; les voies masquées gardent leur place à la suite.
export function saveOrder(bank: Bank, shown: number[]) {
  const server = getState().server;
  if (!server) return;
  const order = [...shown, ...orderOf(server, bank).filter(index => !shown.includes(index))];
  const revert = patchServer(() => (bank === "strips" ? { stripOrder: order } : { busOrder: order }));
  post("/api/order", { target: TARGETS[bank], order }).catch(error => {
    revert();
    report(error);
  });
}

export function setHidden(bank: Bank, index: number, hidden: boolean) {
  const server = getState().server;
  if (!server) return;
  const hiddenIndexes = (name: Bank) => server[name].flatMap((channel, position) =>
    ((name === bank && position === index ? hidden : channel.hidden) ? [position] : []));
  post("/api/visibility", { strips: hiddenIndexes("strips"), buses: hiddenIndexes("buses") }).catch(report);
}
