import { applyLevels } from "./meters";
import { applyState } from "./mixer";
import { getState, setState } from "./store";
import type { Levels, MixerState, SystemUsage, Track, LightsState } from "./types";

// Connexion au serveur : l'état et les niveaux arrivent par Server-Sent Events.

const STALE_AFTER_MS = 2000;       // sans nouvelle du serveur, l'affichage est tenu pour périmé
const WATCHDOG_MS = 1000;
const RECONNECT_PAUSE_MS = 3000;   // entre deux reconnexions forcées

const connection = {
  source: null as EventSource | null,
  lastEventAt: 0,
  lastConnectAt: 0,
  voicemeeter: false,
  version: "",
};

// L'écran d'attente est dans la page elle-même, hors de React.
function hideLoading() {
  document.getElementById("loading")?.setAttribute("hidden", "");
}

function setStale(stale: boolean) {
  if (stale === getState().stale) return;
  // Posé tout de suite, sans attendre le prochain rendu : la feuille de style le lit sur <body>.
  document.body.dataset.stale = String(stale);
  setState(stale ? { stale, status: { state: "pending", text: "Reconnexion…" } } : { stale });
}

function connect() {
  connection.source?.close();
  connection.lastConnectAt = performance.now();
  const source = new EventSource("/api/events");
  connection.source = source;
  source.addEventListener("state", event => {
    connection.lastEventAt = performance.now();
    const state = JSON.parse(event.data) as MixerState;
    // Régie vient d'être mis à jour sur le PC : la page, restée ouverte ou installée sur
    // l'écran d'accueil, se recharge pour prendre les nouveaux fichiers.
    if (connection.version && state.version !== connection.version) {
      location.reload();
      return;
    }
    connection.version = state.version;
    connection.voicemeeter = state.connected;
    hideLoading();
    setStale(false);
    applyState(state);
  });
  source.addEventListener("levels", event => {
    connection.lastEventAt = performance.now();
    applyLevels(JSON.parse(event.data) as Levels);
  });
  source.addEventListener("system", event => {
    setState({ system: JSON.parse(event.data) as SystemUsage });
  });
  source.addEventListener("lights", event => {
    setState({ lights: JSON.parse(event.data) as LightsState });
  });
  source.addEventListener("playing", event => {
    setState({ playing: JSON.parse(event.data) as Track, playingAt: performance.now() });
  });
  source.addEventListener("error", () => {
    hideLoading();   // le message d'erreur doit se voir
    if (source.readyState === EventSource.CLOSED) {
      setState({
        status: { state: "offline", text: "Accès refusé" },
        notice: "Accès refusé : ouvre le lien complet affiché sur le PC (celui qui se termine par ?k=…).",
      });
      return;
    }
    setStale(true);
    setState({
      status: { state: "offline", text: "PC injoignable" },
      notice: "Le PC ne répond pas. Nouvelle tentative en cours…",
    });
  });
}

export function setupConnection() {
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
