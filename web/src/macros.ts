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
// Chaque touche a son icône de Régie, que le bouton porte faute d'en avoir choisi une.
export const MEDIA_KEYS: Record<MediaKey, { caption: string; icon: string }> = {
  playPause: { caption: "Lecture / pause", icon: "play-pause" },
  next: { caption: "Piste suivante", icon: "skip-forward" },
  previous: { caption: "Piste précédente", icon: "skip-back" },
  stop: { caption: "Arrêt", icon: "stop" },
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
// Le nom d'une lumière, tel que le pont Hue le donne.
// Effets lumineux du pont Hue, par leur nom dans son API.
export const LIGHT_EFFECTS: Record<string, string> = {
  candle: "Bougie", fire: "Feu de cheminée", prism: "Prisme", sparkle: "Étincelles", opal: "Opale",
  glisten: "Scintillement", underwater: "Sous l'eau", cosmos: "Cosmos", sunbeam: "Rayon de soleil", enchant: "Enchantement",
};
// La température d'un blanc se compte en mireks ; on la lit mieux en kelvins.
export const MIREK_MIN = 153;
export const MIREK_MAX = 500;
export const kelvins = (mirek: number) => `${Math.round(1e6 / mirek / 100) * 100} K`;
export const formatSeconds = (seconds: number) => (seconds >= 60 ? `${seconds / 60} min` : `${String(seconds).replace(".", ",")} s`);

export const lightName = (ref: string) => getState().lights.targets.find(target => target.ref === ref)?.name ?? "une lumière";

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

// Range les boutons d'une page du pavé (`members`) sur sa grille. La liste remplace le
// rangement de cette page : un de ses boutons absent retourne au placement automatique.
// Les autres pages ne bougent pas. L'affichage suit sans attendre le serveur.
export function arrangeMacros(page: string, members: number[], cells: Array<MacroCell & { id: number }>) {
  const wanted = new Map(cells.map(({ id, ...cell }) => [id, cell]));
  const onPage = new Set(members);
  const macros = getState().server?.macros ?? [];
  if (macros.every(macro => !onPage.has(macro.id) || sameCell(macro.cell, wanted.get(macro.id)))) return;
  const revert = patchServer(server => ({
    macros: server.macros.map(macro => (onPage.has(macro.id) ? { ...macro, cell: wanted.get(macro.id) } : macro)),
  }));
  post("/api/macros/layout", { page, cells }).catch(error => {
    revert();
    report(error);
  });
}

// ───────────── Applications du PC ─────────────

export const appIconUrl = (id: string) => `/api/apps/icon?id=${encodeURIComponent(id)}`;
// « user:Jeux/Echecs.lnk » → « Echecs » : le nom du raccourci, sans dossier ni extension.
export const appName = (id: string) => (id.slice(id.indexOf(":") + 1).split("/").at(-1) ?? "").replace(/\.[^.]+$/, "");

// Enregistre un bouton existant tel qu'il est, avec ce qu'on y a changé. Son état allumé
// ou éteint n'en fait pas partie.
export function saveMacro({ on: _on, ...macro }: Macro) {
  return post("/api/macros/save", macro);
}

// Appui long : déclenche l'autre bouton que celui-ci désigne. Rend son libellé, ou une
// chaîne vide s'il n'existe plus.
export function triggerLongPress(macro: Macro) {
  const target = getState().server?.macros.find(other => other.id === macro.longPress);
  if (!target) return "";
  if (target.mode === "toggle") switchMacro(target);
  else pulseMacro(target.id);
  return target.label;
}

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
    case "label": return "Titre de zone";
    case "rest": return "Affiche l'écran de repos";
    case "folder": {
      const items = macro.items?.length ?? 0;
      return `Dossier · ${items} bouton${items > 1 ? "s" : ""}`;
    }
    case "value": return { playing: "Affiche le morceau en cours", level: "Affiche le niveau d'une voie", system: "Affiche la charge du PC", scene: "Affiche la scène active, et rappelle les autres" }[macro.value && macro.value !== "warmth" ? macro.value : "system"];
    case "mixer": return `Tuile de mixage · ${channels}`;
    case "choice": return `Sélecteur : une seule de ses ${channels} reste ouverte`;
    case "strip": return "Tuile de voie : fader, vumètre et coupure";
    case "fader":
      if (macro.light) return `Curseur ${macro.value === "warmth" ? "du blanc" : "de la luminosité"} de ${lightName(macro.light)}`;
      return macro.sound ? `Curseur du volume de ${appName(macro.sound)}` : "Curseur du niveau d'une voie";
    case "light": {
      const name = lightName(macro.light ?? "");
      if (macro.lightMode === "off") return `Éteint ${name}${macro.fade ? `, en ${formatSeconds(macro.fade)}` : ""}`;
      const look = [macro.tint && "en couleur", macro.warmth && `en blanc ${kelvins(macro.warmth)}`, macro.level && `à ${macro.level} %`, macro.fade && `en ${formatSeconds(macro.fade)}`].filter(Boolean).join(", ");
      return `${macro.lightMode === "on" ? "Allume" : "Allume ou éteint"} ${name}${look ? ` (${look})` : ""}`;
    }
    case "dim": {
      const white = macro.shift === "warmer" || macro.shift === "cooler";
      const verb = { brighter: "Éclaircit", darker: "Assombrit", warmer: "Réchauffe", cooler: "Refroidit" }[macro.shift ?? "brighter"];
      return `${verb} ${lightName(macro.light ?? "")} d'un cran${white ? "" : ` de ${macro.level ?? 0} %`}`;
    }
    case "effect": return `Effet « ${LIGHT_EFFECTS[macro.effect ?? ""] ?? "?"} » sur ${lightName(macro.light ?? "")}`;
    case "flash": return `Fait clignoter ${lightName(macro.light ?? "")}${macro.last ? ` pendant ${formatSeconds(macro.last)}` : " une fois"}`;
    case "glow": {
      const scene = getState().lights.scenes.find(other => other.id === macro.glow);
      return scene ? `Scène de lumières « ${scene.name} »${scene.group ? ` (${scene.group})` : ""}` : "Scène de lumières";
    }
    case "gain": return `Met ${channels} à ${formatGain(macro.gain ?? 0)}`;
    case "step": return `${(macro.step ?? 0) < 0 ? "Baisse" : "Monte"} ${channels} de ${String(Math.abs(macro.step ?? 0)).replace(".", ",")} dB par appui`;
    case "app": return `Ouvre ${appName(macro.app ?? "")}`;
    default: return `N° ${macro.index} · ${MACRO_MODES[macro.mode]}`;
  }
}
