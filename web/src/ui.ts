import { errorMessage } from "./api";
import { folderItems } from "./lib/folders";
import type { PadShape, PadStyle } from "./lib/look";
import { placedShortcut, shortcutSlots } from "./lib/shortcuts";
import { STORAGE_KEYS, store, storeFlag } from "./lib/storage";
import { glide } from "./lib/transition";
import { getState, setState, SHORTCUT_COUNT_MAX, type RestExit, type ShortcutDrop, type AppState, type IconStroke, type MacroPreset, type PinnedChannel, type Screen, type SettingsTab, type Skin, type ShownTab, type Theme, type UiFont } from "./store";
import type { Bank, LinkSelection, MacroCell } from "./types";

// Actions sur l'interface elle-même : messages, vues, fenêtres, verrou.

const TOAST_MS = 2500;
const TOAST_STACK = 3;
let toastSerial = 0;
const toastTimers = new Map<number, ReturnType<typeof setTimeout>>();

// Retire un message bref : sa durée écoulée, ou chassé du doigt.
export function dismissToast(id: number) {
  clearTimeout(toastTimers.get(id));
  toastTimers.delete(id);
  setState(current => ({ toasts: current.toasts.filter(toast => toast.id !== id) }));
}

// Message bref en bas de l'écran. Les messages s'empilent, le plus récent en bas ; le même
// message redit reprend sa place au lieu de s'ajouter.
export function showToast(text: string, kind: "info" | "error" = "info") {
  toastSerial += 1;
  const id = toastSerial;
  setState(current => ({ toasts: [...current.toasts.filter(toast => toast.text !== text), { id, text, kind }].slice(-TOAST_STACK) }));
  toastTimers.set(id, setTimeout(() => dismissToast(id), TOAST_MS));
}

// Une action refusée ou échouée se signale par un message bref ; le bandeau du haut est
// réservé aux états durables.
export const report = (error: unknown) => showToast(errorMessage(error), "error");
export const notify = (text: string) => () => showToast(text);

// Trois vues se partagent l'écran : la console, le routage par liens et le pavé de
// boutons macro.
export function setScreen(screen: Screen) {
  storeFlag(STORAGE_KEYS.padView, screen === "pad");
  setState(current => ({
    screen,
    reordering: screen === "console" && current.reordering,
    arranging: screen === "pad" && current.arranging,
    sheet: screen === current.screen ? current.sheet : null,
    linkSheet: null,
  }));
}

export const selectTab = (tab: ShownTab) => setState({ tab });
export const setReordering = (reordering: boolean) => setState({ reordering });
export const setArranging = (arranging: boolean) => setState({ arranging });
export const setPadPage = (padPage: string) => setState({ padPage });

export const openSheet = (bank: Bank, index: number) => setState(current => ({ ...shownPage(current, null), macroEditor: null, sheet: { bank, index } }));
export const closeSheet = () => setState({ sheet: null });
export const openChannelMenu = (bank: Bank, index: number, x: number, y: number) => setState({ channelMenu: { bank, index, x, y } });
export const closeChannelMenu = () => setState({ channelMenu: null });
export const openLinkSheet = (selection: LinkSelection) => setState({ linkSheet: selection });
export const closeLinkSheet = () => setState({ linkSheet: null });

// Applications, Scènes et Réglages : des fenêtres sur téléphone, des pages sur tablette.
// Une seule est affichée à la fois, et le panneau d'un lien se referme sous elle.
function shownPage(current: AppState, page: "apps" | "scenes" | "settings" | null, tab?: SettingsTab): Partial<AppState> {
  return {
    apps: page === "apps",
    scenes: page === "scenes",
    settings: { open: page === "settings", tab: tab ?? current.settings.tab },
    sheet: page === null ? current.sheet : null,
    linkSheet: null,
  };
}

// Affiche une rubrique des réglages, et ouvre les réglages s'ils ne le sont pas déjà.
export function openSettings(tab?: SettingsTab) {
  setState(current => shownPage(current, "settings", tab));
}
export function openApps() {
  lastMix = "apps";
  setState(current => ({ ...shownPage(current, "apps"), macroEditor: null }));
}
export const closeApps = () => setState({ apps: false });
export const openScenes = () => setState(current => ({ ...shownPage(current, "scenes"), macroEditor: null }));
export const closeScenes = () => setState({ scenes: false });

// Quitte la page affichée : la vue du dessous reparaît.
export const leavePages = () => setState(current => ({ ...shownPage(current, null), macroEditor: null }));

// Navigation par les onglets : une vue, sans page par-dessus.
export function showScreen(screen: Screen) {
  if (screen !== "pad") lastMix = screen;
  leavePages();
  setScreen(screen);
}

// Mixage réunit la console, les liens et le volume des applications : trois vues d'un même
// écran. L'onglet y ramène sur la dernière regardée (la console, la première fois).
let lastMix: "console" | "patch" | "apps" = "console";
export function openMix() {
  if (lastMix === "apps" && !isBlocked()) openApps();
  else showScreen(lastMix === "patch" ? "patch" : "console");
}

// Ouvre l'éditeur de bouton, dans les réglages. Depuis le pavé, les réglages se referment
// d'eux-mêmes une fois le bouton enregistré.
let macroEditorOpenings = 0;   // chaque ouverture a son numéro, même après une fermeture

// Depuis le pavé, le bouton touché grandit jusqu'à devenir son aperçu dans l'éditeur, et y
// retourne à la fermeture.
const padButton = (id: number) => () => document.querySelector<HTMLElement>(`#macro-list .macro-cell[data-id="${id}"]`);
const editorPreview = () => document.querySelector<HTMLElement>("#macro-preview > :first-child");

export function editMacro(id: number | null, from: "settings" | "pad", preset?: MacroPreset, cell?: MacroCell) {
  macroEditorOpenings += 1;
  const open = () => setState(current => ({ ...shownPage(current, "settings", "macros"), macroEditor: { id, from, preset, cell, opening: macroEditorOpenings } }));
  if (from === "pad") glide(open, id === null ? undefined : { from: padButton(id), to: editorPreview });
  else open();
}

// Referme l'éditeur de bouton, et les réglages avec lui s'il venait du pavé.
export function closeMacroEditor() {
  const editor = getState().macroEditor;
  const close = () => setState(current => {
    if (!current.macroEditor) return {};
    const backToPad = current.macroEditor.from === "pad";
    return { macroEditor: null, ...(backToPad && { settings: { ...current.settings, open: false } }) };
  });
  if (editor?.from === "pad") glide(close, editor.id === null ? undefined : { from: editorPreview, to: padButton(editor.id) });
  else close();
}

export function setIconStroke(iconStroke: IconStroke) {
  store(STORAGE_KEYS.iconStroke, iconStroke);
  setState({ iconStroke });
}

export function setPadStyle(padStyle: PadStyle) {
  store(STORAGE_KEYS.padStyle, padStyle);
  setState({ padStyle });
}

export function setPadShape(padShape: PadShape) {
  store(STORAGE_KEYS.padShape, padShape);
  setState({ padShape });
}

// Un dossier s'ouvre et se replie d'un appui. Plusieurs peuvent rester ouverts, et
// l'appareil s'en souvient : un pavé retrouve ses cadres tels qu'on les a laissés.
export function toggleFolder(id: number) {
  const { openFolders, server } = getState();
  const macros = server?.macros ?? [];
  // Un dossier supprimé depuis ne reste pas dans la liste.
  const others = openFolders.filter(other => other !== id && macros.some(macro => macro.id === other && macro.kind === "folder"));
  const target = macros.find(macro => macro.id === id);
  if (!openFolders.includes(id) && (!target || folderItems(target, macros).length === 0)) {
    showToast("Ce dossier n'a aucun bouton à montrer : ils se choisissent dans son éditeur");
    return;
  }
  const next = openFolders.includes(id) ? others : [...others, id];
  store(STORAGE_KEYS.openFolders, next.join(","));
  setState({ openFolders: next });
}

// Verrou de disposition : sur cet appareil, plus moyen d'entrer par erreur dans le rangement
// du pavé ni dans la réorganisation des voies. Les boutons et les réglages restent en service.
export function setLayoutLock(layoutLock: boolean) {
  storeFlag(STORAGE_KEYS.layoutLock, layoutLock);
  setState(current => ({ layoutLock, arranging: current.arranging && !layoutLock, reordering: current.reordering && !layoutLock }));
}

// Les effets animés, et le fond de l'écran de repos : au choix de chaque appareil.
export function setAnimations(animations: boolean) {
  storeFlag(STORAGE_KEYS.animations, animations);
  setState({ animations });
}

export function setRestAurora(restAurora: boolean) {
  storeFlag(STORAGE_KEYS.restAurora, restAurora);
  setState({ restAurora });
}

// Voie épinglée : elle sort de sa banque et reste au bord gauche de la console pendant que
// les autres défilent. Une seule à la fois, retenue sur cet appareil.
export function setPinned(pinned: PinnedChannel | null) {
  store(STORAGE_KEYS.pinned, pinned ? `${pinned.bank}:${pinned.index}` : "");
  setState({ pinned });
}

// Écran de repos : affiché à la demande, ou après un moment sans appui sur cet appareil.
export function setRestDelay(restDelay: number) {
  store(STORAGE_KEYS.restDelay, String(restDelay));
  setState({ restDelay });
}
export const setResting = (resting: boolean) => setState({ resting });
export function setRestExit(restExit: RestExit) {
  store(STORAGE_KEYS.restExit, restExit);
  setState({ restExit });
}

export function setTheme(theme: Theme) {
  store(STORAGE_KEYS.theme, theme);
  setState({ theme });
}

export function setSkin(skin: Skin) {
  store(STORAGE_KEYS.skin, skin);
  setState({ skin });
}

export function setFont(font: UiFont) {
  store(STORAGE_KEYS.font, font);
  setState({ font });
}

// Raccourcis du bandeau, dans l'ordre de leurs emplacements.
export function setShortcuts(shortcuts: number[]) {
  const kept = shortcuts.slice(0, SHORTCUT_COUNT_MAX);
  store(STORAGE_KEYS.shortcuts, kept.join(","));
  setState({ shortcuts: kept });
}

const shortcutIds = () => {
  const { server, shortcuts, shortcutCount } = getState();
  return shortcutSlots(server?.macros ?? [], shortcuts, shortcutCount).map(macro => macro.id);
};
// Un bouton déposé sur un emplacement du bandeau, ou un raccourci glissé hors du bandeau.
export const placeShortcut = (id: number, slot: number) => setShortcuts(placedShortcut(shortcutIds(), id, slot));
export const removeShortcut = (id: number) => setShortcuts(shortcutIds().filter(other => other !== id));

// L'emplacement visé pendant un glissé ; rien ne change tant que le doigt reste sur le même.
export function setShortcutDrop(shortcutDrop: ShortcutDrop | null) {
  const current = getState().shortcutDrop;
  if (current?.slot === shortcutDrop?.slot && current?.fits === shortcutDrop?.fits) return;
  setState({ shortcutDrop });
}

// Bandeau au choix : le nombre de raccourcis, et le morceau en cours ou non.
export function setShortcutCount(shortcutCount: number) {
  store(STORAGE_KEYS.shortcutCount, String(shortcutCount));
  setState({ shortcutCount });
}
export function setStripPlayer(stripPlayer: boolean) {
  storeFlag(STORAGE_KEYS.stripPlayer, stripPlayer);
  setState({ stripPlayer });
}

// Colonne de boutons à droite de la console : en plus du bandeau, pour qui la préfère.
export function setConsoleMacros(consoleMacros: boolean) {
  storeFlag(STORAGE_KEYS.consoleMacros, consoleMacros);
  setState({ consoleMacros });
}

// Les réglages se rouvrent toujours sur une liste, jamais sur un éditeur laissé ouvert.
export const closeSettings = () => setState(current => ({ settings: { ...current.settings, open: false }, macroEditor: null }));

export function startReordering() {
  closeSettings();
  setScreen("console");
  setReordering(true);
}

export function setLocked(locked: boolean) {
  storeFlag(STORAGE_KEYS.locked, locked);
  // Un écran verrouillé ne garde aucune fenêtre ouverte.
  setState(current => (locked
    ? { locked, arranging: false, sheet: null, linkSheet: null, apps: false, scenes: false, macroEditor: null, settings: { ...current.settings, open: false } }
    : { locked }));
}

// Les réglages sont bloqués quand l'affichage est périmé ou l'écran verrouillé.
export const isBlocked = () => getState().stale || getState().locked;
