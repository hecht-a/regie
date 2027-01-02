import type { LibraryView, SettingsTab } from "../store";
import { BANK_CAPTIONS, type Bank, type Channel, type Macro, type MixerState } from "../types";
import { foldersOf } from "./folders";
import { displayName, formatNumber, originalName } from "./format";
import { iconName } from "./icons";

// Recherche de la tablette : un index bâti sur ce que Régie sait déjà (boutons, voies, scènes,
// effets préfaits, périphériques, pages et réglages). Un résultat mène à l'endroit voulu ; il ne déclenche rien.

export type SearchGroup = "macros" | "channels" | "scenes" | "presets" | "devices" | "pages" | "settings";
export type SearchPage = "pad" | "console" | "patch" | "apps" | "scenes";

export type SearchTarget =
  | { kind: "macro"; id: number }
  | { kind: "channel"; bank: Bank; index: number }
  | { kind: "scene"; name: string }
  | { kind: "preset"; bank: Bank; name: string }
  | { kind: "device"; bank: Bank; index: number }
  | { kind: "page"; page: SearchPage; padPage?: string; library?: LibraryView }
  | { kind: "setting"; tab: SettingsTab; anchor?: string };

export interface SearchResult {
  key: string;
  group: SearchGroup;
  icon: string;
  label: string;
  hint: string;
  target: SearchTarget;
}

interface Entry extends SearchResult {
  words: string;   // ce qui se cherche en plus du libellé : nom d'origine, mots voisins
}

export const GROUP_CAPTIONS: Record<SearchGroup, string> = {
  macros: "Boutons",
  channels: "Voies",
  scenes: "Scènes",
  presets: "Effets préfaits",
  devices: "Périphériques",
  pages: "Pages",
  settings: "Réglages",
};
const GROUP_ORDER: SearchGroup[] = ["macros", "channels", "scenes", "presets", "devices", "pages", "settings"];
const GROUP_MAX = 4;   // au-delà, la liste ne tient plus au-dessus du clavier

// Sans accent ni majuscule : « scene » trouve « Scène ».
export const fold = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

const PAGES: Entry[] = [
  { key: "page-pad", group: "pages", icon: "grid", label: "Pavé", hint: "Les boutons", words: "macros boutons", target: { kind: "page", page: "pad" } },
  { key: "page-console", group: "pages", icon: "sliders", label: "Faders", hint: "Mixage", words: "console mixage voies volume", target: { kind: "page", page: "console" } },
  { key: "page-patch", group: "pages", icon: "link", label: "Câblage", hint: "Mixage", words: "liens routage sorties effets envois", target: { kind: "page", page: "patch" } },
  { key: "page-apps", group: "pages", icon: "volume", label: "Applis", hint: "Mixage", words: "applications volume par application", target: { kind: "page", page: "apps" } },
  { key: "page-scenes", group: "pages", icon: "layers", label: "Scènes", hint: "Bibliothèque", words: "enregistrer rappeler", target: { kind: "page", page: "scenes", library: "scenes" } },
  { key: "page-presets", group: "pages", icon: "sliders", label: "Effets préfaits", hint: "Bibliothèque", words: "egaliseur compresseur porte traitements", target: { kind: "page", page: "scenes", library: "presets" } },
  { key: "page-devices", group: "pages", icon: "link", label: "Périphériques", hint: "Bibliothèque", words: "micro casque carte son brancher", target: { kind: "page", page: "scenes", library: "devices" } },
];

const setting = (tab: SettingsTab, where: string, icon: string) => (label: string, anchor: string, words = ""): Entry => ({
  key: `setting-${anchor}`, group: "settings", icon, label, hint: where, words, target: { kind: "setting", tab, anchor },
});
const look = setting("interface", "Apparence", "brush");
const shown = setting("channels", "Voies affichées", "fader");
const about = setting("app", "Régie", "settings");
const lights = setting("lights", "Lumières", "bulb");

const SETTINGS: Entry[] = [
  look("Habillage", "skins", "verre glass liquid translucide apparence"),
  look("Thème", "themes", "sombre clair nuit jour couleurs apparence"),
  look("Police", "fonts", "caracteres ecriture texte"),
  look("Épaisseur du trait des icônes", "icon-strokes", "fin normal appuye"),
  look("Style des boutons du pavé", "pad-styles", "plein contour discret teinte"),
  look("Forme des boutons du pavé", "pad-shapes", "coins angles gelule arrondi"),
  look("Animations", "animations", "mouvement etincelles effets"),
  look("Morceau en cours dans le bandeau", "strip-player", "lecteur musique bandeau"),
  look("Raccourcis du bandeau", "shortcut-counts", "boutons bandeau nombre"),
  look("Boutons en raccourci", "shortcut-choices", "bandeau choisir"),
  look("Colonne de boutons dans la console", "console-macros", "macros a droite des voies"),
  look("Verrouiller la disposition", "layout-lock", "organiser reorganiser verrou"),
  look("Garder l'écran allumé", "keep-awake", "veille sommeil eteindre verrouillage automatique"),
  look("Écran de repos : délai", "rest-delays", "veille minutes"),
  look("Écran de repos : en sortir", "rest-exits", "veille quitter"),
  look("Fond animé de l'écran de repos", "rest-aurora", "veille aurore"),
  shown("Voies affichées", "settings-title", "masquer montrer voies"),
  shown("Réorganiser les voies", "reorder-start", "ordre deplacer"),
  about("Mise à jour", "update-check", "version verifier"),
  about("Connexion sécurisée (HTTPS)", "https-title", "certificat securite ssl tls"),
  lights("Pont Philips Hue", "lights-title", "lampe ampoule eclairage lumiere relier"),
  lights("Lampe témoin du micro", "witness-title", "hue lumiere couleur coupe muet"),
  about("Lancer Régie au démarrage", "autostart", "windows ouverture de session"),
  about("Redémarrer le moteur audio", "engine-restart", "voicemeeter peripherique decroche"),
  about("Diagnostic", "diagnostic-run", "essai test panne"),
  about("Journal", "log-show", "log erreurs"),
  { key: "setting-help", group: "settings", icon: "help", label: "Aide", hint: "Régie", words: "gestes prise en main mode d'emploi", target: { kind: "setting", tab: "help" } },
];

function macroEntries(macros: readonly Macro[], pages: readonly string[]): Entry[] {
  const folders = foldersOf(macros);
  return macros.filter(macro => macro.label.trim() !== "").map(macro => {
    const folder = folders.get(macro.id);
    const page = (folder ?? macro).page;
    const hint = [
      macro.kind === "folder" ? "dossier" : "",
      folder ? `dans le dossier ${folder.label}` : "",
      pages.length > 1 && page && pages.includes(page) ? `page ${page}` : "",
      macro.hidden ? "masqué" : "",
      macro.dormant ? "en sommeil" : "",
    ].filter(Boolean).join(" · ");
    return {
      key: `macro-${macro.id}`, group: "macros", icon: iconName(macro.icon) || (macro.kind === "folder" ? "folder" : "grid"),
      label: macro.label, hint: hint || "sur le pavé", words: macro.group ?? "", target: { kind: "macro", id: macro.id },
    };
  });
}

function channelEntries(bank: Bank, channels: readonly Channel[]): Entry[] {
  return channels.flatMap((channel, index) => {
    const name = displayName(channel);
    const state = [originalName(channel) || BANK_CAPTIONS[bank], `${formatNumber(channel.gain)} dB`, channel.mute ? "coupée" : "", channel.hidden ? "masquée" : ""].filter(Boolean).join(" · ");
    const target: SearchTarget = { kind: "channel", bank, index };
    const entries: Entry[] = [{ key: `${bank}-${index}`, group: "channels", icon: iconName(channel.icon) || "fader", label: name, hint: state, words: `${channel.name} ${channel.group}`, target }];
    if (channel.device) entries.push({ key: `device-${bank}-${index}`, group: "devices", icon: "link", label: channel.device, hint: `branché sur ${name}`, words: "", target: { kind: "device", bank, index } });
    return entries;
  });
}

function entriesOf(server: MixerState): Entry[] {
  const padPages: Entry[] = server.macroPages.map(page => ({
    key: `pad-page-${page}`, group: "pages", icon: "grid", label: page, hint: "Page du pavé", words: "pave", target: { kind: "page", page: "pad", padPage: page },
  }));
  const scenes: Entry[] = server.scenes.map(name => ({
    key: `scene-${name}`, group: "scenes", icon: "layers", label: name, hint: name === server.activeScene ? "scène active" : "dans la bibliothèque", words: "scene", target: { kind: "scene", name },
  }));
  const presets: Entry[] = server.presets.map(preset => {
    const bank: Bank = preset.target === "strip" ? "strips" : "buses";
    return {
      key: `preset-${bank}-${preset.name}`, group: "presets", icon: "sliders", label: preset.name, hint: bank === "strips" ? "pour les entrées" : "pour les sorties",
      words: "effet prefait", target: { kind: "preset", bank, name: preset.name },
    };
  });
  return [...macroEntries(server.macros, server.macroPages), ...channelEntries("strips", server.strips), ...channelEntries("buses", server.buses), ...scenes, ...presets, ...padPages, ...PAGES, ...SETTINGS];
}

const AROUND_MIN = 3;   // en dessous, un mot ne se cherche que dans le libellé : « a » trouverait tout

// Plus le mot cherché est en tête du libellé, mieux le résultat est classé ; un mot trouvé
// seulement dans les mots voisins vient en dernier. -1 : un des mots manque.
function rank(entry: Entry, tokens: readonly string[]): number {
  const label = fold(entry.label);
  const around = `${fold(entry.words)} ${fold(entry.hint)}`;
  if (!tokens.every(token => label.includes(token) || (token.length >= AROUND_MIN && around.includes(token)))) return -1;
  const [first] = tokens;
  if (label.startsWith(first)) return 0;
  if (label.split(/[^a-z0-9]+/).some(word => word.startsWith(first))) return 1;
  return label.includes(first) ? 2 : 3;
}

export interface SearchSection {
  group: SearchGroup;
  caption: string;
  results: SearchResult[];
}

export function search(server: MixerState | null, query: string): SearchSection[] {
  const tokens = fold(query).split(/\s+/).filter(Boolean);
  if (!server || tokens.length === 0) return [];
  const ranked = entriesOf(server).flatMap(entry => {
    const score = rank(entry, tokens);
    return score < 0 ? [] : [{ entry, score }];
  });
  return GROUP_ORDER.flatMap(group => {
    const results = ranked.filter(({ entry }) => entry.group === group).sort((a, b) => a.score - b.score).slice(0, GROUP_MAX).map(({ entry }) => entry);
    return results.length > 0 ? [{ group, caption: GROUP_CAPTIONS[group], results }] : [];
  });
}
