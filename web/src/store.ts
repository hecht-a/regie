import { useSyncExternalStore } from "react";
import { BUTTON_SHAPES, BUTTON_STYLES, DEFAULT_PAD_SHAPE, DEFAULT_PAD_STYLE, TABLET_PAD_STYLE, type PadShape, type PadStyle } from "./lib/look";
import { CONSOLE_LAYOUT } from "./hooks/useMediaQuery";
import { readFlag, readFlagOn, readStored, STORAGE_KEYS } from "./lib/storage";
import type { Bank, Channel, LinkSelection, LiveValue, MacroCell, MacroKind, MixerState, SystemUsage, Track, LightsState } from "./types";

// État de l'interface, partagé par tous les composants. Il se modifie par setState,
// toujours en remplaçant les objets (jamais en les modifiant sur place) : un composant
// ne se redessine que si la partie qu'il lit a changé.

export type Screen = "console" | "patch" | "pad";
// Ce qui est à l'écran : une des trois vues, ou une page posée par-dessus (Applications,
// Scènes, Réglages). Sur téléphone, ces trois-là sont des fenêtres.
export interface ToastMessage { id: number; text: string; kind: "info" | "error" }

export type Page = Screen | "apps" | "scenes" | "settings";

// Sur tablette, ces rubriques des réglages s'ouvrent à côté de la page, sans la remplacer :
// les boutons près du pavé, les voies près de la console, l'apparence partout.
export const SIDE_TABS: readonly SettingsTab[] = ["macros", "channels", "interface"];
export const isSideTab = (tab: SettingsTab) => SIDE_TABS.includes(tab);
export type ShownTab = Bank | "macros";
export type LibraryView = "scenes" | "presets" | "devices";
export type SettingsTab = "channels" | "scenes" | "macros" | "interface" | "lights" | "help" | "app";
// Épaisseur du trait des icônes de Régie.
export type IconStroke = "thin" | "normal" | "bold";
const ICON_STROKES: readonly IconStroke[] = ["thin", "normal", "bold"];
const storedIconStroke = () => ICON_STROKES.find(stroke => stroke === readStored(STORAGE_KEYS.iconStroke)) ?? "normal";
const storedPadStyle = () => BUTTON_STYLES.find(([style]) => style === readStored(STORAGE_KEYS.padStyle))?.[0]
  ?? (window.matchMedia(CONSOLE_LAYOUT).matches ? TABLET_PAD_STYLE : DEFAULT_PAD_STYLE);
const storedPadShape = () => BUTTON_SHAPES.find(([shape]) => shape === readStored(STORAGE_KEYS.padShape))?.[0] ?? DEFAULT_PAD_SHAPE;

// Thème : celui de l'appareil, ou un choix fait ici.
export type Theme = "auto" | "dark" | "light";
export const THEMES: readonly Theme[] = ["auto", "dark", "light"];
const storedTheme = () => THEMES.find(theme => theme === readStored(STORAGE_KEYS.theme)) ?? "auto";

// Habillage : celui de Régie, ou le verre (panneaux translucides sur un fond coloré).
export type Skin = "regie" | "glass";
export const SKINS: readonly Skin[] = ["regie", "glass"];
const storedSkin = () => SKINS.find(skin => skin === readStored(STORAGE_KEYS.skin)) ?? "regie";

// Police de l'interface : celle de Régie, ou celle du système.
export type UiFont = "regie" | "system";
export const UI_FONTS: readonly UiFont[] = ["regie", "system"];
const storedFont = () => UI_FONTS.find(font => font === readStored(STORAGE_KEYS.font)) ?? "regie";

// Raccourcis du bandeau, sur cet appareil : leurs numéros, dans l'ordre des emplacements ;
// nul tant que rien n'a été choisi. Le bandeau en montre de trois à cinq.
export const SHORTCUT_COUNTS = [3, 4, 5] as const;
export const SHORTCUT_COUNT_MAX = 5;
// Une liste d'identifiants de boutons retenue par l'appareil ; nul si rien n'a été retenu.
function storedIds(key: typeof STORAGE_KEYS.shortcuts | typeof STORAGE_KEYS.openFolders): number[] | null {
  const stored = readStored(key);
  if (stored === null) return null;
  return stored.split(",").map(Number).filter(id => Number.isInteger(id) && id > 0);
}
const storedShortcuts = () => storedIds(STORAGE_KEYS.shortcuts)?.slice(0, SHORTCUT_COUNT_MAX) ?? null;
function storedShortcutCount(): number {
  const count = Number(readStored(STORAGE_KEYS.shortcutCount));
  return SHORTCUT_COUNTS.find(choice => choice === count) ?? SHORTCUT_COUNTS[0];
}

// Emplacement du bandeau que vise un bouton tenu au-dessus, pendant le rangement du pavé.
// `fits` : ce bouton peut devenir un raccourci.
export interface ShortcutDrop {
  slot: number;
  fits: boolean;
}

// Menu d'une voie, ouvert par un appui long sur son nom : la voie, et le point où il s'ancre.
export interface ChannelMenuState {
  bank: Bank;
  index: number;
  x: number;
  y: number;
}

// Façon de quitter l'écran de repos : un glissé vers le haut, ou un simple appui.
export type RestExit = "swipe" | "tap";
export const REST_EXITS: readonly RestExit[] = ["swipe", "tap"];
const storedRestExit = () => REST_EXITS.find(exit => exit === readStored(STORAGE_KEYS.restExit)) ?? "swipe";

// Voie épinglée au bord gauche de la console, sur cet appareil.
export interface PinnedChannel {
  bank: Bank;
  index: number;
}

function storedPinned(): PinnedChannel | null {
  const [, bank, index] = /^(strips|buses):(\d{1,2})$/.exec(readStored(STORAGE_KEYS.pinned) ?? "") ?? [];
  return bank ? { bank: bank as Bank, index: Number(index) } : null;
}

// Délai avant l'écran de repos, en minutes ; 0 : jamais.
export const REST_DELAY_MAX = 60;
function storedRestDelay(): number {
  const minutes = Number(readStored(STORAGE_KEYS.restDelay));
  return Number.isFinite(minutes) && minutes > 0 && minutes <= REST_DELAY_MAX ? minutes : 0;
}

export interface AppState {
  server: MixerState | null;          // dernier état reçu de Voicemeeter
  view: Record<Bank, Channel[]>;      // ce qui est affiché : un réglage s'y voit avant la réponse du serveur
  status: { state: "pending" | "online" | "offline"; text: string };
  system: SystemUsage | null;         // charge du PC, quand il la mesure
  lights: LightsState;                // lumières Philips Hue, telles que le pont les décrit
  playing: Track | null;              // morceau en lecture sur le PC
  playingAt: number;                  // quand il a été reçu, à l'horloge de la page : sa position date de là
  notice: string;                     // bandeau des états durables (Voicemeeter arrêté, PC injoignable)
  // Messages brefs en cours, du plus ancien au plus récent.
  toasts: ToastMessage[];
  stale: boolean;                     // l'affichage n'est plus à jour : les réglages sont bloqués
  locked: boolean;
  screen: Screen;                     // console, routage par liens ou pavé de boutons macro
  tab: ShownTab;                      // sur téléphone, la banque affichée
  reordering: boolean;
  arranging: boolean;                 // rangement des boutons du pavé en cours
  sheet: { bank: Bank; index: number } | null;   // voie dont le panneau est ouvert
  channelMenu: ChannelMenuState | null;          // voie dont le menu d'appui long est ouvert
  linkSheet: LinkSelection | null;               // lien ou voie dont le panneau est ouvert (vue des liens)
  settings: { open: boolean; tab: SettingsTab };
  apps: boolean;                      // volume des applications du PC : fenêtre, ou page sur tablette
  scenes: boolean;                    // page des scènes, sur tablette
  library: LibraryView;               // volet de la bibliothèque affiché, sur tablette
  macroEditor: MacroEditorRequest | null;   // bouton en cours de création ou de modification
  padPage: string;                    // page du pavé affichée ; vide : la première
  iconStroke: IconStroke;             // retenue sur cet appareil
  padStyle: PadStyle;                 // style et forme des boutons du pavé, sur cet appareil
  padShape: PadShape;
  layoutLock: boolean;                // sur cet appareil, ni rangement du pavé ni réorganisation des voies
  animations: boolean;                // sur cet appareil, les effets animés : étincelles, lumières, textes, réglages élastiques
  restAurora: boolean;                // sur cet appareil, le fond animé de l'écran de repos
  awake: boolean;                     // sur cet appareil, l'écran reste allumé tant que Régie est affichée
  openFolders: number[];              // dossiers ouverts sur cet appareil : chacun montre ses boutons dans un cadre
  pinned: PinnedChannel | null;       // voie qui reste au bord gauche de la console, sur cet appareil
  restDelay: number;                  // minutes sans appui avant l'écran de repos, sur cet appareil ; 0 : jamais
  resting: boolean;                   // l'écran de repos est affiché
  theme: Theme;                       // sur cet appareil
  skin: Skin;                         // sur cet appareil
  font: UiFont;                       // sur cet appareil
  shortcuts: number[] | null;         // raccourcis du bandeau, sur cet appareil ; nul : les premiers
  shortcutCount: number;              // emplacements de raccourci du bandeau, sur cet appareil
  shortcutDrop: ShortcutDrop | null;  // emplacement visé par un bouton tenu au-dessus du bandeau
  stripPlayer: boolean;               // sur cet appareil, le bandeau montre le morceau en cours
  restExit: RestExit;                 // sur cet appareil, le geste qui quitte l'écran de repos
  consoleMacros: boolean;             // sur cet appareil, la colonne de boutons à droite de la console
}

// Ce que le tiroir « Ajouter » du pavé choisit d'avance pour un nouveau bouton : l'éditeur
// s'ouvre alors sur les réglages de cette action.
export interface MacroPreset {
  action: MacroKind;
  value?: LiveValue;
  muteStyle?: "toggle" | "cough" | "talk";
  stepWay?: "up" | "down";
}

// Demande d'ouverture de l'éditeur de bouton. `id` nul : un nouveau bouton. `from` dit où
// revenir une fois le bouton enregistré : la liste des réglages, ou le pavé.
export interface MacroEditorRequest {
  id: number | null;
  from: "settings" | "pad";
  preset?: MacroPreset;
  cell?: MacroCell;   // place choisie sur la grille pour un nouveau bouton, glissé du tiroir
  opening: number;   // change à chaque ouverture : l'éditeur repart alors de zéro
}

let state: AppState = {
  server: null,
  view: { strips: [], buses: [] },
  status: { state: "pending", text: "Connexion…" },
  system: null,
  lights: { paired: false, targets: [], scenes: [] },
  playing: null,
  playingAt: 0,
  notice: "",
  toasts: [],
  stale: false,
  locked: readFlag(STORAGE_KEYS.locked),
  // Le pavé est retenu d'une ouverture à l'autre, pour une tablette qui ne sert qu'à cela.
  screen: readFlag(STORAGE_KEYS.padView) ? "pad" : "console",
  tab: "strips",
  reordering: false,
  arranging: false,
  sheet: null,
  channelMenu: null,
  linkSheet: null,
  settings: { open: false, tab: "channels" },
  apps: false,
  scenes: false,
  library: "scenes",
  macroEditor: null,
  padPage: "",
  iconStroke: storedIconStroke(),
  padStyle: storedPadStyle(),
  padShape: storedPadShape(),
  layoutLock: readFlag(STORAGE_KEYS.layoutLock),
  animations: readFlagOn(STORAGE_KEYS.animations),
  restAurora: readFlagOn(STORAGE_KEYS.restAurora),
  awake: readFlag(STORAGE_KEYS.awake),
  openFolders: storedIds(STORAGE_KEYS.openFolders) ?? [],
  pinned: storedPinned(),
  restDelay: storedRestDelay(),
  resting: false,
  theme: storedTheme(),
  skin: storedSkin(),
  font: storedFont(),
  shortcuts: storedShortcuts(),
  shortcutCount: storedShortcutCount(),
  shortcutDrop: null,
  stripPlayer: readStored(STORAGE_KEYS.stripPlayer) !== "0",
  restExit: storedRestExit(),
  consoleMacros: readFlag(STORAGE_KEYS.consoleMacros),
};

// La page affichée : celle qui est posée sur la vue, sinon la vue elle-même.
export function currentPage(current: AppState): Page {
  if (current.settings.open && !isSideTab(current.settings.tab)) return "settings";
  if (current.scenes) return "scenes";
  if (current.apps) return "apps";
  return current.screen;
}

const listeners = new Set<() => void>();

export const getState = () => state;

export function setState(change: Partial<AppState> | ((current: AppState) => Partial<AppState>)) {
  state = { ...state, ...(typeof change === "function" ? change(state) : change) };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

// Lit une partie de l'état. Le sélecteur doit rendre une valeur de l'état telle quelle
// (pas un objet construit à chaque appel), pour que la comparaison d'identité suffise.
export function useStore<T>(selector: (current: AppState) => T): T {
  return useSyncExternalStore(subscribe, () => selector(state));
}
