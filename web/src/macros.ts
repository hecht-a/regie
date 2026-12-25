import { post } from "./api";
import { displayName, formatGain } from "./lib/format";
import { patchServer } from "./mixer";
import { sameCell } from "./lib/macroGrid";
import { getState } from "./store";
import type { Macro, MacroCell, MacroMode, MacroShape, MediaKey } from "./types";
import { report } from "./ui";

// Déclenchement des boutons macro.

const MACRO_HOLD_RENEW_MS = 500;   // un bouton maintenu se redemande au PC, qui relâche seul au bout de 1,5 s de silence
export const MACRO_MODES: Record<MacroMode, string> = { pulse: "impulsion", toggle: "deux positions", hold: "maintenu" };
export const MEDIA_KEYS: Record<MediaKey, { caption: string; icon: string }> = {
  playPause: { caption: "Lecture / pause", icon: "⏯️" },
  next: { caption: "Piste suivante", icon: "⏭️" },
  previous: { caption: "Piste précédente", icon: "⏮️" },
  stop: { caption: "Arrêt", icon: "⏹️" },
};

const queues = new Map<number, Promise<void>>();   // envois en cours par bouton, pour qu'ils partent dans l'ordre
const held = new Map<number, { timer: ReturnType<typeof setInterval>; onRelease: () => void }>();

// Les demandes d'un même bouton partent l'une après l'autre : un relâchement ne peut pas
// doubler l'appui qui le précède.
function sendMacro(id: number, on: boolean): Promise<void> {
  const sent = (queues.get(id) ?? Promise.resolve()).then(() => post("/api/macros/trigger", { id, on }));
  queues.set(id, sent.catch(() => {}));   // la file continue ; l'erreur est signalée par l'appelant
  return sent;
}

// Impulsion : le serveur enfonce puis relâche le bouton lui-même.
export function pulseMacro(id: number) {
  post("/api/macros/trigger", { id, on: true }).catch(report);
}

// Bouton à deux positions : il change d'état à l'écran sans attendre le serveur.
export function switchMacro(macro: Macro) {
  const wanted = !macro.on;
  const revert = patchServer(server => ({
    macros: server.macros.map(other => (other.id === macro.id ? { ...other, on: wanted } : other)),
  }));
  post("/api/macros/trigger", { id: macro.id, on: wanted }).catch(error => {
    revert();
    report(error);
  });
}

// Bouton maintenu : la demande est renouvelée tant que le doigt reste posé. Si la tablette
// se tait (veille, Wi-Fi coupé), c'est le PC qui relâche.
export function holdMacro(id: number, onRelease: () => void) {
  if (held.has(id)) return;
  const renew = () => sendMacro(id, true).catch(error => {
    releaseMacro(id);
    report(error);
  });
  held.set(id, { timer: setInterval(renew, MACRO_HOLD_RENEW_MS), onRelease });
  renew();
}

export function releaseMacro(id: number) {
  const current = held.get(id);
  if (!current) return;
  clearInterval(current.timer);
  held.delete(id);
  current.onRelease();
  sendMacro(id, false).catch(report);
}

export function releaseHeldMacros() {
  for (const id of [...held.keys()]) releaseMacro(id);
}

// ───────────── Rangement du pavé ─────────────

// Range les boutons sur la grille du pavé. La liste remplace tout le rangement : un bouton
// absent retourne au placement automatique. L'affichage suit sans attendre le serveur.
export function arrangeMacros(cells: Array<MacroCell & { id: number }>) {
  const wanted = new Map(cells.map(({ id, ...cell }) => [id, cell]));
  const macros = getState().server?.macros ?? [];
  if (macros.every(macro => sameCell(macro.cell, wanted.get(macro.id)))) return;
  const revert = patchServer(server => ({
    macros: server.macros.map(macro => ({ ...macro, cell: wanted.get(macro.id) })),
  }));
  post("/api/macros/layout", { cells }).catch(error => {
    revert();
    report(error);
  });
}

// ───────────── Applications du PC ─────────────

export const appIconUrl = (id: string) => `/api/apps/icon?id=${encodeURIComponent(id)}`;
// « user:Jeux/Echecs.lnk » → « Echecs » : le nom du raccourci, sans dossier ni extension.
export const appName = (id: string) => (id.slice(id.indexOf(":") + 1).split("/").at(-1) ?? "").replace(/\.[^.]+$/, "");

// Ce que fait un bouton, en clair, pour la liste des réglages.
export function describeMacro(macro: MacroShape) {
  const count = macro.channels?.length ?? 0;
  const channels = `${count} voie${count > 1 ? "s" : ""}`;
  switch (macro.kind ?? "") {
    case "scene": return `Rappelle la scène « ${macro.scene} »`;
    case "mute":
      if (macro.mode !== "hold") return `Coupe ${channels}`;
      return `${macro.invert ? "Rétablit" : "Coupe"} ${channels} tant qu'on appuie`;
    case "route": {
      const strip = getState().view.strips[macro.channels?.[0]?.index ?? -1];
      return `Lien ${strip ? displayName(strip) : "?"} → ${macro.route}`;
    }
    case "media": return `Touche « ${macro.media ? MEDIA_KEYS[macro.media].caption : "?"} »`;
    case "gain": return `Met ${channels} à ${formatGain(macro.gain ?? 0)}`;
    case "app": return `Ouvre ${appName(macro.app ?? "")}`;
    default: return `N° ${macro.index} · ${MACRO_MODES[macro.mode]}`;
  }
}
