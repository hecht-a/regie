import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { errorMessage, getJSON, post, postForJSON } from "../../api";
import { displayName, GAIN_MAX, GAIN_MIN, searchKey } from "../../lib/format";
import { foldersOf } from "../../lib/folders";
import { iconCaption } from "../../lib/icons";
import { BUTTON_SHAPES, BUTTON_STYLES, paletteName } from "../../lib/look";
import { macroImageUrl, uploadMacroImage } from "../../lib/image";
import { pageOf } from "../../lib/macroGrid";
import { appName, describeMacro, kelvins, LIGHT_EFFECTS, MEDIA_KEYS, MIREK_MAX, MIREK_MIN } from "../../macros";
import { colorProps } from "../../lib/color";
import { getState, useStore, type MacroPreset } from "../../store";
import {
  type ButtonShape,
  type ButtonStyle,
  BANK_CAPTIONS, TARGETS,
  type AppSound, type Bank, type Channel, type ChannelRef, type LightMode, type LightShift, type LightsState, type LightTarget, type LiveValue, type Macro, type MacroCell, type MacroDisplay, type MacroKind, type MacroMode,
  type MacroShape, type MacroSize, type MediaKey, type PcApp, type ShowIf,
} from "../../types";
import { usePagePalette } from "../../hooks/usePagePalette";
import { useSecondTap } from "../../hooks/useSecondTap";
import { notify, report, showToast } from "../../ui";
import { Segmented, SwitchLine as Switch } from "../Controls";
import { ChannelName, Glyph } from "../Glyph";
import { IconPicker } from "../IconPicker";
import { AppIcon, MacroFace, MacroIcon } from "../MacroButton";
import { Swatches } from "../Swatches";

// Éditeur de bouton macro, en trois étapes : ce que fait le bouton, les réglages de cette
// action, puis son apparence. Le même formulaire sert à créer un bouton et à en modifier
// un ; un aperçu montre le bouton tel qu'il sera, éteint et allumé.

const DISPLAYS: Options<MacroDisplay> = [
  ["", "Icône et libellé"],
  ["icon", "Icône seule"],
  ["label", "Libellé seul"],
];
// Une coupure de voies peut aussi dire où elle en est.
const MUTE_DISPLAYS: Options<MacroDisplay> = [...DISPLAYS, ["live", "État en direct"]];
const MIXER_CHANNELS_MAX = 6;    // comme sur le serveur
const CHOICE_CHANNELS_MIN = 2;
const CHOICE_CHANNELS_MAX = 4;
// « Du pavé » : le bouton suit le style et la forme choisis pour tout le pavé.
const STYLES: Options<ButtonStyle> = [["", "Du pavé"], ...BUTTON_STYLES];
const SHAPES: Options<ButtonShape> = [["", "Du pavé"], ...BUTTON_SHAPES];
const SIZES: Options<MacroSize> = [
  ["small", "Petite"],
  ["", "Normale"],
  ["large", "Grande"],
  ["fit", "Ajustée"],
];
const APP_CHOICES_SHOWN = 60;   // au-delà, la recherche affine la liste des applications
const LABEL_MAX = 24;
const GROUP_MAX = 24;
const MACRO_INDEX_MAX = 79;     // MacroButtons compte 80 boutons, numérotés à partir de 0
const BANKS: Bank[] = ["strips", "buses"];

type Options<T extends string> = readonly (readonly [value: T, caption: string])[];


// Les actions possibles, par famille : chacune est une carte de la première étape.
interface ActionCard {
  kind: MacroKind;
  icon: string;     // icône de Régie
  title: string;
  detail: string;
}
const ACTION_FAMILIES: readonly { caption: string; actions: readonly ActionCard[] }[] = [
  {
    caption: "Sur les voies du mixeur",
    actions: [
      { kind: "mute", icon: "mic-off", title: "Couper ou rétablir des voies", detail: "Deux positions, tousser ou parler" },
      { kind: "gain", icon: "volume", title: "Mettre des voies à un niveau", detail: "Un niveau précis, en dB" },
      { kind: "step", icon: "fader", title: "Monter ou baisser d'un cran", detail: "Quelques dB à chaque appui" },
      { kind: "route", icon: "link", title: "Ouvrir ou fermer un lien", detail: "Une entrée vers une sortie" },
      { kind: "scene", icon: "sliders", title: "Rappeler une scène", detail: "Tous les réglages d'un coup" },
    ],
  },
  {
    caption: "Sur le PC",
    actions: [
      { kind: "app", icon: "monitor", title: "Ouvrir une application", detail: "Choisie dans le menu Démarrer" },
      { kind: "media", icon: "play-pause", title: "Touche multimédia", detail: "Lecture, suivant, précédent, arrêt" },
      { kind: "", icon: "keyboard", title: "Bouton de MacroButtons", detail: "Par son numéro, avec « Détecter »" },
    ],
  },
  {
    caption: "Sur les lumières",
    actions: [
      { kind: "light", icon: "bulb", title: "Allumer ou éteindre", detail: "Avec une couleur, un blanc, une luminosité, un fondu" },
      { kind: "glow", icon: "lamp", title: "Scène de lumières", detail: "Une scène de l'application Hue, animée ou non" },
      { kind: "dim", icon: "sun", title: "Un cran de lumière", detail: "Plus clair, plus sombre, plus chaud, plus froid" },
      { kind: "effect", icon: "flame", title: "Effet lumineux", detail: "Bougie, feu de cheminée, prisme… sur une lampe" },
      { kind: "flash", icon: "zap", title: "Faire clignoter", detail: "Un battement, ou un signal en couleur" },
    ],
  },
  {
    caption: "Sur le pavé lui-même",
    actions: [
      { kind: "value", icon: "meter", title: "Case en direct", detail: "Morceau, scène active, niveau ou charge du PC" },
      { kind: "mixer", icon: "sliders", title: "Tuile de mixage", detail: "Plusieurs voies : curseur, vumètre, coupure" },
      { kind: "choice", icon: "headphones", title: "Sélecteur d'écoute", detail: "Une seule voie ouverte parmi quelques-unes" },
      { kind: "strip", icon: "sliders", title: "Tuile de voie", detail: "Fader, vumètre et coupure d'une voie" },
      { kind: "fader", icon: "fader", title: "Curseur", detail: "Une voie, une application ou une lumière" },
      { kind: "label", icon: "title", title: "Titre de zone", detail: "Un intertitre, qui n'agit pas" },
      { kind: "folder", icon: "folder", title: "Dossier", detail: "Déplie un groupe de boutons" },
      { kind: "rest", icon: "moon", title: "Écran de repos", detail: "Assombrit l'écran, avec l'heure" },
    ],
  },
];
// La carte d'une action, avec sa famille.
function actionCard(kind: MacroKind): { family: string; card: ActionCard } {
  for (const { caption, actions } of ACTION_FAMILIES) {
    const card = actions.find(other => other.kind === kind);
    if (card) return { family: caption, card };
  }
  throw new Error(`action inconnue : ${kind}`);
}
const SHOW_IFS: Options<ShowIf> = [
  ["", "Toujours"],
  ["app", "Quand une application est ouverte sur le PC"],
  ["scene", "Quand une scène est active"],
];
const FOLDER_ITEMS_MAX = 16;   // le serveur n'en accepte pas davantage
const LIVE_VALUES: Options<LiveValue> = [
  ["playing", "Le morceau en cours, avec ses commandes"],
  ["level", "Le niveau d'une voie"],
  ["system", "La charge du PC (processeur et mémoire)"],
  ["scene", "La scène active, et de quoi rappeler les autres"],
];
// Façons de couper des voies : d'un appui sur deux, ou le temps de l'appui.
type MuteStyle = "toggle" | "cough" | "talk";
const MUTE_STYLES: Options<MuteStyle> = [
  ["toggle", "Deux positions"],
  ["cough", "Tousser"],
  ["talk", "Parler"],
];
type StepWay = "up" | "down";
const STEP_WAYS: Options<StepWay> = [
  ["up", "Monter"],
  ["down", "Baisser"],
];
const STEP_SIZES: Options<string> = [
  ["1", "1 dB"],
  ["2", "2 dB"],
  ["3", "3 dB"],
  ["6", "6 dB"],
];
const DEFAULT_STEP_SIZE = "3";

const MUTE_HINTS: Record<MuteStyle, string> = {
  toggle: "Un appui coupe toutes ces voies, le suivant les rétablit. Le bouton s'allume quand elles sont toutes coupées.",
  cough: "Les voies sont coupées tant que le doigt reste posé, puis reviennent comme elles étaient : une voie déjà coupée le reste.",
  talk: "Les voies sont rétablies tant que le doigt reste posé, puis coupées de nouveau : de quoi ne parler qu'en appuyant.",
};
const MEDIA_OPTIONS: Options<MediaKey> = [
  ["playPause", MEDIA_KEYS.playPause.caption],
  ["next", MEDIA_KEYS.next.caption],
  ["previous", MEDIA_KEYS.previous.caption],
  ["stop", MEDIA_KEYS.stop.caption],
];
const MODES: Options<MacroMode> = [
  ["pulse", "Impulsion"],
  ["toggle", "Deux positions"],
  ["hold", "Maintenu"],
];
const MODE_HINTS: Record<MacroMode, string> = {
  pulse: "Un appui bref : le bouton de MacroButtons est enfoncé puis relâché.",
  toggle: "Allumé ou éteint : le bouton suit l'état de celui de MacroButtons.",
  hold: "Actif tant que le doigt reste posé.",
};

// ───────────── Saisie en cours ─────────────

// Les champs du formulaire, tels que saisis : les nombres y restent du texte.
interface Fields {
  action: MacroKind;
  index: string;
  label: string;
  mode: MacroMode;
  scene: string;
  channels: ChannelRef[];   // voies visées par une action sur les voies
  muteStyle: MuteStyle;
  linkStrip: string;        // entrée d'où part le lien, par son numéro
  linkRoute: string;        // sortie où il arrive (A1, B2…)
  media: MediaKey;
  gain: string;
  stepWay: StepWay;         // sens d'un bouton « un cran »
  stepSize: string;         // sa taille, en dB
  app: string;              // identifiant de l'application à ouvrir
  icon: string;
  iconOn: string;           // icône du bouton allumé ; vide : la même, pleine
  color: string;
  colorOn: string;
  display: MacroDisplay;
  size: MacroSize;
  style: ButtonStyle;
  shape: ButtonShape;
  group: string;
  wide: boolean;
  confirm: boolean;
  page: string;
  longPress: string;        // identifiant du bouton déclenché par un appui long ; vide : aucun
  hidden: boolean;
  value: LiveValue;
  cellChannel: string;      // voie d'une case de niveau ou d'un curseur, écrite « strip:0 »
  sound: string;            // application d'un curseur ; vide : le curseur règle la voie
  light: string;            // lumière d'un bouton ou d'un curseur, telle que le pont la nomme
  glow: string;             // scène de lumières à rappeler
  lightMode: LightMode;     // ce que fait un appui sur un bouton de lumière
  lightLook: LightLook;     // ce que la lumière prend en s'allumant
  tint: string;             // couleur de la lumière, ou première couleur d'un clignotement
  tint2: string;            // seconde couleur d'un clignotement
  warmth: string;           // blanc de la lumière, en mireks
  level: string;            // luminosité donnée en allumant ; « 0 » : inchangée
  fade: string;             // fondu, en secondes ; « 0 » : celui du pont
  shift: LightShift;        // sens d'un cran de lumière
  dimSize: DimSize;         // sa taille
  effect: string;           // effet lumineux
  flashLast: string;        // secondes de clignotement ; « 0 » : un seul battement
  flashColors: FlashColors; // nombre de couleurs du clignotement
  lively: boolean;          // scène de lumières animée
  faderWhite: boolean;      // le curseur d'une lumière règle son blanc, pas sa luminosité
  image: string;            // empreinte de l'image envoyée ; vide : pas d'image
  items: number[];          // boutons rangés dans un dossier, dans l'ordre où on les coche
  showIf: ShowIf;           // condition d'affichage ; vide : toujours visible
  showApp: string;
  showScene: string;
}

type SetField = <K extends keyof Fields>(name: K, value: Fields[K]) => void;

interface FieldsProps {
  fields: Fields;
  set: SetField;
}

// Ce qui entoure le bouton à l'ouverture de l'éditeur : de quoi remplir ses listes.
interface Surroundings {
  scenes: string[];
  groups: string[];
  view: Record<Bank, Channel[]>;
  routes: string[];   // sorties de ce Voicemeeter, dans l'ordre des voies de sortie
  pages: string[];    // pages du pavé
  padPage: string;    // celle qui est ouverte : un nouveau bouton y va
  others: Macro[];    // les autres boutons qu'un appui long peut déclencher
  foldable: Macro[];  // ceux qu'un dossier peut contenir
}

interface MacroDraft extends MacroShape {
  id: number;   // 0 : création ; sinon l'identifiant du bouton modifié
}

function readSurroundings(macro: Macro | null): Surroundings {
  const { server, view, padPage } = getState();
  const folders = foldersOf(server?.macros ?? []);
  return {
    // Ni lui-même, ni un dossier, ni un titre, ni un bouton déjà rangé dans un autre dossier.
    foldable: (server?.macros ?? []).filter(other => other.id !== macro?.id && other.kind !== "folder" && other.kind !== "label"
      && (!folders.has(other.id) || folders.get(other.id)?.id === macro?.id)),
    pages: server?.macroPages ?? [],
    padPage,
    // Ni lui-même, ni un bouton maintenu, ni un titre : un appui long déclenche d'un coup.
    others: (server?.macros ?? []).filter(other => other.id !== macro?.id && other.mode !== "hold" && other.kind !== "label"),
    // La scène d'un bouton reste proposée même si elle a été supprimée depuis.
    scenes: [...new Set([...(server?.scenes ?? []), ...(macro?.scene ? [macro.scene] : [])])],
    groups: [...new Set((server?.macros ?? []).flatMap(other => (other.group ? [other.group] : [])))],
    view,
    routes: server?.routes ?? [],
  };
}

function muteStyleOf(macro: Macro | null): MuteStyle {
  if (macro?.kind !== "mute" || macro.mode !== "hold") return "toggle";
  return macro.invert ? "talk" : "cough";
}

function initialFields(macro: Macro | null, { scenes, routes, pages, padPage }: Surroundings): Fields {
  const action = macro?.kind ?? "";
  const linked = action === "route";
  const ownsButton = action === "";   // seul un bouton de MacroButtons a un numéro et un type
  return {
    action,
    index: ownsButton && macro?.index !== undefined ? String(macro.index) : "",
    label: macro?.label ?? "",
    mode: ownsButton ? macro?.mode ?? "pulse" : "pulse",
    scene: macro?.scene || scenes[0] || "",
    // Les voies d'un bouton de lien sont son entrée : elles ne se cochent pas.
    channels: linked ? [] : (macro?.channels ?? []).map(({ target, index }) => ({ target, index })),
    muteStyle: muteStyleOf(macro),
    linkStrip: String((linked && macro?.channels?.[0]?.index) || 0),
    linkRoute: (linked && macro?.route) || routes[0] || "",
    media: macro?.media ?? "playPause",
    gain: String(macro?.gain ?? 0),
    stepWay: (macro?.step ?? 0) < 0 ? "down" : "up",
    stepSize: STEP_SIZES.some(([size]) => Number(size) === Math.abs(macro?.step ?? 0)) ? String(Math.abs(macro?.step ?? 0)) : DEFAULT_STEP_SIZE,
    app: macro?.app ?? "",
    icon: macro?.icon ?? "",
    iconOn: macro?.iconOn ?? "",
    color: macro?.color ?? "",
    colorOn: macro?.colorOn ?? "",
    display: macro?.display ?? "",
    size: macro?.size ?? "",
    style: macro?.style ?? "",
    shape: macro?.shape ?? "",
    group: macro?.group ?? "",
    wide: Boolean(macro?.wide),
    confirm: Boolean(macro?.confirm),
    // Un nouveau bouton va sur la page ouverte du pavé.
    page: macro ? pageOf(macro, pages) : pages.includes(padPage) ? padPage : pages[0] ?? "",
    longPress: macro?.longPress ? String(macro.longPress) : "",
    hidden: Boolean(macro?.hidden),
    value: macro?.value && macro.value !== "warmth" ? macro.value : "playing",
    cellChannel: action === "value" || action === "fader" || action === "strip" ? channelKey(macro?.channels?.[0]) : "strip:0",
    sound: macro?.sound ?? "",
    light: macro?.light ?? "",
    glow: macro?.glow ?? "",
    lightMode: macro?.lightMode ?? "",
    lightLook: action !== "light" ? "keep" : macro?.tint ? "color" : macro?.warmth ? "white" : "keep",
    tint: macro?.tint || DEFAULT_TINT,
    tint2: macro?.tint2 || DEFAULT_TINT2,
    warmth: macro?.warmth ? String(macro.warmth) : DEFAULT_WARMTH,
    level: action === "light" || action === "glow" ? String(macro?.level ?? 0) : "0",
    fade: LIGHT_FADES.some(([fade]) => Number(fade) === (macro?.fade ?? 0)) ? String(macro?.fade ?? 0) : "0",
    shift: macro?.shift ?? "brighter",
    dimSize: dimSizeOf(macro),
    effect: macro?.effect ?? "",
    flashLast: FLASH_LASTS.some(([last]) => Number(last) === (macro?.last ?? 0)) ? String(macro?.last ?? 0) : "0",
    flashColors: action !== "flash" ? "0" : macro?.tint2 ? "2" : macro?.tint ? "1" : "0",
    lively: Boolean(macro?.lively),
    faderWhite: action === "fader" && macro?.value === "warmth",
    image: macro?.image ?? "",
    items: action === "folder" ? [...(macro?.items ?? [])] : [],
    showIf: macro?.showIf ?? "",
    showApp: macro?.showApp ?? "",
    showScene: macro?.showScene || scenes[0] || "",
  };
}

// Le bouton tel qu'il sera enregistré : seuls les réglages de l'action choisie en font partie.
function toDraft(id: number, fields: Fields): MacroDraft {
  const kind = fields.action;
  // Une action de Régie impose son mode ; le serveur fait de même de son côté.
  const held = kind === "mute" && fields.muteStyle !== "toggle";
  // Un titre, une case en direct, un curseur ou une tuile de voie ne se pressent pas comme un bouton.
  const passive = kind === "label" || kind === "value" || kind === "fader" || kind === "strip" || kind === "mixer" || kind === "choice";
  // Un dossier ou un écran de repos a l'allure d'un bouton, mais n'agit que sur la tablette.
  const inert = passive || kind === "folder" || kind === "rest";
  const twoWay = kind === "mute" || kind === "route" || kind === "effect" || (kind === "light" && fields.lightMode === "");
  const mode: MacroMode = kind === "" ? fields.mode : held ? "hold" : twoWay ? "toggle" : "pulse";
  const level = Number(fields.level);
  const fade = Number(fields.fade);
  const lit = kind === "light" && fields.lightMode !== "off";   // le bouton allume : il peut donner couleur, blanc et luminosité
  const flashes = kind === "flash" && fields.flashLast !== "0" ? Number(fields.flashColors) : 0;
  return {
    id,
    kind,
    ...(kind === "" && { index: Number(fields.index) }),
    ...(kind === "scene" && { scene: fields.scene }),
    ...((kind === "mute" || kind === "gain" || kind === "step" || kind === "mixer" || kind === "choice") && { channels: fields.channels }),
    ...(kind === "gain" && { gain: Number(fields.gain) }),
    ...(kind === "step" && { step: (fields.stepWay === "down" ? -1 : 1) * Number(fields.stepSize) }),
    ...(kind === "app" && { app: fields.app }),
    ...(held && { invert: fields.muteStyle === "talk" }),
    ...(kind === "route" && { channels: [{ target: "strip" as const, index: Number(fields.linkStrip) }], route: fields.linkRoute }),
    ...(kind === "media" && { media: fields.media }),
    label: fields.label.trim(),
    mode,
    color: fields.color,
    colorOn: mode === "pulse" || passive ? "" : fields.colorOn,
    // Seule une coupure de voies a un état à écrire.
    display: fields.display === "live" && kind !== "mute" ? "" : fields.display,
    size: fields.size,
    // Un titre et une case en direct n'ont pas l'allure d'un bouton.
    style: passive ? "" : fields.style,
    shape: passive ? "" : fields.shape,
    icon: fields.icon.trim(),
    // Seul un bouton à deux positions ou maintenu s'allume.
    iconOn: mode === "pulse" ? "" : fields.iconOn.trim(),
    wide: fields.wide,
    group: fields.group.trim(),
    // Un bouton maintenu agit dès que le doigt se pose : il n'y a rien à confirmer.
    confirm: fields.confirm && mode !== "hold" && !inert,
    page: fields.page,
    ...(fields.longPress && mode !== "hold" && !inert && { longPress: Number(fields.longPress) }),
    hidden: fields.hidden && !inert,
    ...(kind === "folder" && { items: fields.items }),
    ...(fields.showIf === "app" && { showIf: fields.showIf, showApp: fields.showApp }),
    ...(fields.showIf === "scene" && { showIf: fields.showIf, showScene: fields.showScene }),
    ...(kind === "value" && { value: fields.value }),
    ...(kind === "value" && fields.value === "level" && { channels: [channelOf(fields.cellChannel)] }),
    ...(kind === "strip" && { channels: [channelOf(fields.cellChannel)] }),
    ...(kind === "fader" && (fields.light ? { light: fields.light, ...(fields.faderWhite && { value: "warmth" as const }) } : fields.sound ? { sound: fields.sound } : { channels: [channelOf(fields.cellChannel)] })),
    ...((kind === "light" || kind === "dim" || kind === "effect" || kind === "flash") && { light: fields.light }),
    ...(kind === "light" && { lightMode: fields.lightMode }),
    ...(lit && fields.lightLook === "color" && { tint: fields.tint }),
    ...(lit && fields.lightLook === "white" && { warmth: Number(fields.warmth) }),
    ...((lit || kind === "glow") && level > 0 && { level }),
    ...((kind === "light" || kind === "glow") && fade > 0 && { fade }),
    ...(kind === "glow" && { glow: fields.glow, lively: fields.lively }),
    ...(kind === "dim" && { shift: fields.shift, level: DIM_STEPS[fields.dimSize][isWhiteShift(fields.shift) ? "mirek" : "level"] }),
    ...(kind === "effect" && { effect: fields.effect }),
    ...(kind === "flash" && fields.flashLast !== "0" && { last: Number(fields.flashLast) }),
    ...(flashes >= 1 && { tint: fields.tint }),
    ...(flashes === 2 && { tint2: fields.tint2 }),
    ...(fields.image && { image: fields.image }),
  };
}

// Une voie dans une liste déroulante : « strip:0 ».
const channelKey = (channel: ChannelRef | undefined) => (channel ? `${channel.target}:${channel.index}` : "strip:0");
function channelOf(key: string): ChannelRef {
  const [target, index] = key.split(":");
  return { target: target === "bus" ? "bus" : "strip", index: Number(index) };
}

// Le nom d'une voie, tel qu'un libellé de bouton peut le porter.
function channelLabel(view: Record<Bank, Channel[]>, key: string) {
  const { target, index } = channelOf(key);
  const channel = view[target === "bus" ? "buses" : "strips"][index];
  return channel ? displayName(channel).slice(0, LABEL_MAX) : "";
}

const sameChannel = (one: ChannelRef, other: ChannelRef) => one.target === other.target && one.index === other.index;

function toggleChannel(chosen: ChannelRef[], channel: ChannelRef): ChannelRef[] {
  const others = chosen.filter(other => !sameChannel(other, channel));
  return others.length < chosen.length ? others : [...chosen, channel];
}

// ───────────── Briques du formulaire ─────────────

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}

interface SelectProps<T extends string> {
  id: string;
  value: T;
  options: Options<T>;
  onChange: (value: T) => void;
}

function Select<T extends string>({ id, value, options, onChange }: SelectProps<T>) {
  return (
    <select
      id={id}
      value={value}
      onChange={event => {
        const picked = options.find(([key]) => key === event.target.value);
        if (picked) onChange(picked[0]);
      }}
    >
      {options.map(([key, caption]) => <option key={key} value={key}>{caption}</option>)}
    </select>
  );
}

// Un réglage qui n'est pas un champ de saisie : son intitulé ne doit pas être un <label>,
// qui presserait le premier bouton du groupe.
function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="field">
      <span>{label}</span>
      {children}
    </div>
  );
}

// Champs propres à une ou plusieurs actions : ils ne s'affichent que pour elles. Un groupe
// masqué est aussi désactivé, pour que ses champs obligatoires ne bloquent pas
// l'enregistrement.
function ActionFields({ kinds, action, children }: { kinds: string; action: MacroKind; children: ReactNode }) {
  const shown = kinds.split(" ").includes(action);
  return <fieldset data-action-fields={kinds} hidden={!shown} disabled={!shown}>{children}</fieldset>;
}

// ───────────── Ouvrir une application du PC ─────────────

interface AppList {
  apps: PcApp[] | null;   // null tant que le PC n'a pas répondu
  notice: string;         // où en est la lecture, quand il n'y a pas de liste à montrer
}

// Applications du menu Démarrer du PC, demandées quand l'action les réclame. L'éditeur
// repart de zéro à chaque ouverture, la liste aussi : le menu Démarrer a pu changer.
function useApps(wanted: boolean): AppList {
  const [list, setList] = useState<AppList>({ apps: null, notice: "" });
  const requested = useRef(false);
  useEffect(() => {
    if (!wanted || requested.current) return;
    requested.current = true;
    setList({ apps: null, notice: "Lecture du menu Démarrer du PC…" });
    getJSON<{ apps: PcApp[] | null }>("/api/apps")
      .then(({ apps }) => setList({ apps: apps ?? [], notice: "" }))
      .catch((error: unknown) => {
        requested.current = false;   // nouvel essai quand l'action sera choisie de nouveau
        setList({ apps: null, notice: `Liste des applications indisponible : ${errorMessage(error)}` });
      });
  }, [wanted]);
  return list;
}

// Les applications à proposer pour une recherche, et ce qu'il faut en dire.
function listApps(apps: PcApp[], search: string, chosenId: string): { shown: PcApp[]; status: string } {
  const wanted = searchKey(search.trim());
  const matches = apps.filter(app => searchKey(app.name).includes(wanted));
  // L'application choisie reste en tête, même quand la recherche ne la retient pas.
  const chosen = apps.find(app => app.id === chosenId);
  const shown = [...(chosen ? [chosen] : []), ...matches.filter(app => app !== chosen)].slice(0, APP_CHOICES_SHOWN);
  const left = matches.length - shown.length;
  if (chosenId && !chosen) return { shown, status: `« ${appName(chosenId)} » n'est plus dans le menu Démarrer du PC.` };
  if (apps.length === 0) return { shown, status: "Aucune application trouvée dans le menu Démarrer du PC." };
  if (matches.length === 0) return { shown, status: "Aucune application ne correspond." };
  return { shown, status: left > 0 ? `${left} autres applications : précise la recherche.` : "" };
}

interface AppFieldsProps {
  action: MacroKind;
  chosen: string;
  onChoose: (app: PcApp) => void;
}

function AppFields({ action, chosen, onChoose }: AppFieldsProps) {
  // La recherche ne change pas le bouton : elle reste ici, et l'aperçu tel quel.
  const [search, setSearch] = useState("");
  const { apps, notice } = useApps(action === "app");
  const { shown, status } = apps ? listApps(apps, search, chosen) : { shown: [], status: notice };
  return (
    <ActionFields kinds="app" action={action}>
      <Field label="Application à ouvrir">
        <input
          id="macro-app-search"
          type="search"
          placeholder="Chercher dans le menu Démarrer"
          autoComplete="off"
          enterKeyHint="search"
          value={search}
          onChange={event => setSearch(event.target.value)}
          // La touche « Rechercher » du clavier referme le clavier : elle ne doit pas
          // enregistrer le bouton, qui n'a pas encore d'application.
          onKeyDown={event => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            event.currentTarget.blur();
          }}
        />
      </Field>
      <div id="macro-apps" className="app-choices" role="listbox" aria-label="Applications du menu Démarrer">
        {shown.map(app => (
          <button key={app.id} type="button" className="app-choice" role="option" aria-selected={app.id === chosen} onClick={() => onChoose(app)}>
            <AppIcon id={app.id} />
            <span>{app.name}</span>
          </button>
        ))}
      </div>
      <p id="macro-apps-status" className="settings-hint" role="status">{status}</p>
      <p className="settings-hint">La liste est celle du menu Démarrer du PC, applications du Microsoft Store comprises. Pour une application absente, crée-lui un raccourci dans le menu Démarrer. Son icône s'affiche sur le bouton, sauf si tu lui en choisis une autre à l'étape suivante.</p>
    </ActionFields>
  );
}

// ───────────── Ranger des boutons dans un dossier ─────────────

function FolderFields({ fields, set, choices }: FieldsProps & { choices: Macro[] }) {
  const full = fields.items.length >= FOLDER_ITEMS_MAX;
  const toggle = (id: number) => set("items", fields.items.includes(id) ? fields.items.filter(other => other !== id) : [...fields.items, id]);
  return (
    <ActionFields kinds="folder" action={fields.action}>
      <div className="field">
        <span>Boutons rangés dans le dossier</span>
        <div id="macro-folder-items" className="folder-choices">
          {choices.map(choice => {
            const chosen = fields.items.includes(choice.id);
            return (
              <button key={choice.id} type="button" className="toggle visibility" data-id={choice.id} aria-pressed={chosen} disabled={full && !chosen} onClick={() => toggle(choice.id)}>
                <span>{choice.label}</span>
                <small>{describeMacro(choice)}</small>
              </button>
            );
          })}
        </div>
      </div>
      <p className="settings-hint">
        {choices.length === 0
          ? "Crée d'abord les boutons à ranger. Un dossier ne contient ni dossier ni titre de zone, et un bouton ne va que dans un seul dossier."
          : `Un bouton rangé quitte le pavé : il ne se montre plus que dans son dossier, dans l'ordre où tu le coches. ${FOLDER_ITEMS_MAX} boutons au plus.`}
      </p>
    </ActionFields>
  );
}

// ───────────── N'afficher le bouton que sous condition ─────────────

function ShowFields({ fields, set, scenes }: FieldsProps & { scenes: string[] }) {
  const { apps, notice } = useApps(fields.showIf === "app");
  // L'application choisie reste proposée même si le PC ne la liste plus.
  const kept = fields.showApp && !apps?.some(app => app.id === fields.showApp);
  return (
    <>
      <Field label="Afficher ce bouton">
        <select id="macro-show-if" value={fields.showIf} onChange={event => set("showIf", SHOW_IFS.find(([id]) => id === event.target.value)?.[0] ?? "")}>
          {SHOW_IFS.map(([id, caption]) => <option key={id} value={id}>{caption}</option>)}
        </select>
      </Field>
      {fields.showIf === "app" && (
        <>
          <Field label="Application">
            <select id="macro-show-app" value={fields.showApp} onChange={event => set("showApp", event.target.value)}>
              <option value="">{apps ? "Choisir dans le menu Démarrer" : notice || "Lecture du menu Démarrer du PC…"}</option>
              {kept && <option value={fields.showApp}>{appName(fields.showApp)}</option>}
              {apps?.map(app => <option key={app.id} value={app.id}>{app.name}</option>)}
            </select>
          </Field>
          <small className="editor-hint">Le bouton se montre tant que l'application a une fenêtre ouverte, même réduite. Quand le PC ne sait pas le dire (application du Microsoft Store, raccourci internet), il reste affiché.</small>
        </>
      )}
      {fields.showIf === "scene" && (
        <>
          <Field label="Scène">
            <select id="macro-show-scene" value={fields.showScene} onChange={event => set("showScene", event.target.value)}>
              {scenes.map(scene => <option key={scene}>{scene}</option>)}
            </select>
          </Field>
          <small className="editor-hint">La scène active est la dernière rappelée ou enregistrée ; elle est entourée dans la barre du haut.</small>
        </>
      )}
    </>
  );
}

// ───────────── Actionner un bouton de MacroButtons ─────────────

function LearnButton({ onDetect }: { onDetect: (index: number) => void }) {
  const [listening, setListening] = useState(false);
  const learn = async () => {
    // Le PC répond dès qu'un bouton bouge dans MacroButtons, ou au bout de dix secondes.
    setListening(true);
    try {
      const { index } = await postForJSON<{ index: number }>("/api/macros/learn");
      if (index < 0) {
        showToast("Aucun appui détecté. MacroButtons est-il lancé ?", "error");
      } else {
        onDetect(index);
        showToast(`Bouton n° ${index} détecté`);
      }
    } catch (error) {
      report(error);
    } finally {
      setListening(false);
    }
  };
  return (
    <button type="button" id="macro-learn" disabled={listening} onClick={learn}>
      {listening ? "Appuie dans MacroButtons…" : "Détecter"}
    </button>
  );
}

function ButtonFields({ fields, set }: FieldsProps) {
  const indexInput = useRef<HTMLInputElement>(null);
  const test = () => {
    const input = indexInput.current;
    if (!input || input.value === "" || !input.checkValidity()) {
      showToast(`Indique d'abord un numéro de 0 à ${MACRO_INDEX_MAX}`, "error");
      return;
    }
    const index = Number(input.value);
    post("/api/macros/test", { index }).then(notify(`Appui envoyé au bouton n° ${index}`)).catch(report);
  };
  return (
    <ActionFields kinds="" action={fields.action}>
      <div className="field-row">
        <Field label="N° dans MacroButtons">
          <input
            ref={indexInput}
            id="macro-index"
            type="number"
            min={0}
            max={MACRO_INDEX_MAX}
            step={1}
            inputMode="numeric"
            required
            value={fields.index}
            onChange={event => set("index", event.target.value)}
          />
        </Field>
        <LearnButton onDetect={index => set("index", String(index))} />
        <button type="button" id="macro-test" onClick={test}>Tester</button>
      </div>
      <p className="settings-hint">Le numéro part de 0 : le premier bouton en haut à gauche, puis ligne par ligne. « Détecter » le trouve pour toi : appuie ensuite sur le bouton dans MacroButtons, en le tenant un instant. « Tester » envoie un appui bref à ce numéro.</p>
      <Group label="Type">
        <Segmented id="macro-kind" label="Type du bouton" value={fields.mode} options={MODES} onChange={mode => set("mode", mode)} />
      </Group>
      <p className="settings-hint">{MODE_HINTS[fields.mode]}</p>
    </ActionFields>
  );
}

// ───────────── Agir sur le mixeur ─────────────

function SceneFields({ fields, set, scenes }: FieldsProps & { scenes: string[] }) {
  return (
    <ActionFields kinds="scene" action={fields.action}>
      <Field label="Scène à rappeler">
        <select id="macro-scene" required value={fields.scene} onChange={event => set("scene", event.target.value)}>
          {scenes.map(scene => <option key={scene}>{scene}</option>)}
        </select>
      </Field>
      <p id="macro-scene-empty" className="settings-hint" hidden={scenes.length > 0}>Aucune scène n'est enregistrée : crées-en une dans la rubrique Scènes.</p>
    </ActionFields>
  );
}

function ChannelFields({ fields, set, view }: FieldsProps & { view: Record<Bank, Channel[]> }) {
  const chip = (bank: Bank, channel: Channel, index: number) => {
    const wanted: ChannelRef = { target: TARGETS[bank], index };
    return (
      <button
        key={index}
        type="button"
        className="toggle visibility"
        aria-pressed={fields.channels.some(other => sameChannel(other, wanted))}
        onClick={() => set("channels", toggleChannel(fields.channels, wanted))}
      >
        <ChannelName channel={channel} />
      </button>
    );
  };
  return (
    <ActionFields kinds="mute gain step mixer choice" action={fields.action}>
      <div className="field">
        <span>{fields.action === "mixer" ? "Voies de la tuile" : fields.action === "choice" ? "Voies entre lesquelles choisir" : "Voies concernées"}</span>
        <div id="macro-channels" className="settings-channels">
          {BANKS.map(bank => (
            <div key={bank} className="settings-group">
              <span className="settings-group-caption">{BANK_CAPTIONS[bank]}</span>
              {view[bank].map((channel, index) => chip(bank, channel, index))}
            </div>
          ))}
        </div>
      </div>
      {fields.action === "mixer" && <p className="settings-hint" data-action-hint="mixer">Chaque voie cochée a sa ligne dans la tuile, dans l'ordre où tu les coches : un curseur à glisser, où bouge son vumètre, son niveau et sa coupure. {MIXER_CHANNELS_MAX} voies au plus.</p>}
      {fields.action === "choice" && <p className="settings-hint" data-action-hint="choice">Toucher une voie de la tuile l'ouvre et coupe les autres : le casque ou les enceintes, par exemple. De {CHOICE_CHANNELS_MIN} à {CHOICE_CHANNELS_MAX} voies.</p>}
    </ActionFields>
  );
}

function MuteFields({ fields, set }: FieldsProps) {
  return (
    <ActionFields kinds="mute" action={fields.action}>
      <Group label="Façon de couper">
        <Segmented id="macro-mute-style" label="Façon de couper" value={fields.muteStyle} options={MUTE_STYLES} onChange={style => set("muteStyle", style)} />
      </Group>
      <p className="settings-hint" data-action-hint="mute">{MUTE_HINTS[fields.muteStyle]}</p>
    </ActionFields>
  );
}

function LinkFields({ fields, set, view, routes }: FieldsProps & { view: Record<Bank, Channel[]>; routes: string[] }) {
  return (
    <ActionFields kinds="route" action={fields.action}>
      <div className="field-pair">
        <Field label="Entrée">
          <select id="macro-link-strip" value={fields.linkStrip} onChange={event => set("linkStrip", event.target.value)}>
            {view.strips.map((channel, index) => <option key={index} value={index}>{displayName(channel)}</option>)}
          </select>
        </Field>
        <Field label="Sortie">
          <select id="macro-link-route" required value={fields.linkRoute} onChange={event => set("linkRoute", event.target.value)}>
            {routes.map((route, index) => {
              const bus = view.buses[index];
              return <option key={route} value={route}>{bus?.label ? `${route} · ${displayName(bus)}` : route}</option>;
            })}
          </select>
        </Field>
      </div>
      <p className="settings-hint">Un appui ouvre le lien, le suivant le ferme ; le bouton s'allume quand le lien est ouvert. Pour t'entendre dans le casque d'un appui : ton micro vers la sortie du casque.</p>
    </ActionFields>
  );
}

function MediaFields({ fields, set }: FieldsProps) {
  return (
    <ActionFields kinds="media" action={fields.action}>
      <Field label="Touche">
        <Select id="macro-media" value={fields.media} options={MEDIA_OPTIONS} onChange={media => set("media", media)} />
      </Field>
      <p className="settings-hint">Comme la touche du clavier du PC : c'est le lecteur en cours (Spotify, Apple Music, une vidéo dans le navigateur) qui y répond.</p>
    </ActionFields>
  );
}

function GainFields({ fields, set }: FieldsProps) {
  return (
    <ActionFields kinds="gain" action={fields.action}>
      <Field label="Niveau, en dB (de −60 à +12)">
        <input
          id="macro-gain"
          type="number"
          min={GAIN_MIN}
          max={GAIN_MAX}
          step={0.5}
          inputMode="decimal"
          required
          value={fields.gain}
          onChange={event => set("gain", event.target.value)}
        />
      </Field>
    </ActionFields>
  );
}

function StepFields({ fields, set }: FieldsProps) {
  return (
    <ActionFields kinds="step" action={fields.action}>
      <Group label="Sens">
        <Segmented id="macro-step-way" label="Sens" value={fields.stepWay} options={STEP_WAYS} onChange={way => set("stepWay", way)} />
      </Group>
      <Group label="Cran">
        <Segmented id="macro-step-size" label="Cran" value={fields.stepSize} options={STEP_SIZES} onChange={size => set("stepSize", size)} />
      </Group>
      <p className="settings-hint">Chaque appui {fields.stepWay === "down" ? "baisse" : "monte"} les voies choisies de {fields.stepSize} dB, sans dépasser le haut ni le bas du fader. Pose-en deux côte à côte, un pour monter et un pour baisser.</p>
    </ActionFields>
  );
}

// ───────────── Apparence du bouton ─────────────

// Liste déroulante d'une voie, entrées puis sorties.
function ChannelSelect({ id, value, view, onChange }: { id: string; value: string; view: Record<Bank, Channel[]>; onChange: (value: string) => void }) {
  return (
    <select id={id} value={value} onChange={event => onChange(event.target.value)}>
      {BANKS.map(bank => (
        <optgroup key={bank} label={BANK_CAPTIONS[bank]}>
          {view[bank].map((channel, index) => <option key={index} value={`${TARGETS[bank]}:${index}`}>{displayName(channel)}</option>)}
        </optgroup>
      ))}
    </select>
  );
}

// Case en direct : ce qu'elle montre.
function ValueFields({ fields, set, view }: FieldsProps & { view: Record<Bank, Channel[]> }) {
  return (
    <ActionFields kinds="value" action={fields.action}>
      <Field label="Valeur affichée">
        <Select id="macro-value" value={fields.value} options={LIVE_VALUES} onChange={value => set("value", value)} />
      </Field>
      {fields.value === "level" && (
        <Field label="Voie">
          <ChannelSelect id="macro-value-channel" value={fields.cellChannel} view={view} onChange={value => set("cellChannel", value)} />
        </Field>
      )}
      <p className="settings-hint">
        {fields.value === "playing" && "Le titre, l'artiste et la pochette de ce qui joue sur le PC, avec précédent, lecture ou pause, et suivant. Il faut un lecteur qui s'annonce à Windows : Spotify, Apple Music, un navigateur."}
        {fields.value === "level" && "Le vumètre de la voie et son niveau ; toucher la case ouvre son panneau."}
        {fields.value === "system" && "La charge du processeur et la mémoire occupée du PC."}
        {fields.value === "scene" && "Le nom de la scène active en grand, et un bouton par scène enregistrée pour en rappeler une autre. Agrandis la case sur le pavé pour les voir toutes."}
      </p>
    </ActionFields>
  );
}

// ───────────── Lumières (Philips Hue) ─────────────

const LIGHT_GROUPS: readonly (readonly [caption: string, kinds: readonly string[]])[] = [
  ["Pièces et zones", ["home", "room", "zone"]],
  ["Lampes", ["light"]],
];
const LIGHT_MODES: Options<LightMode> = [
  ["", "Deux positions"],
  ["on", "Allumer"],
  ["off", "Éteindre"],
];
type LightLook = "keep" | "color" | "white";
const LIGHT_LOOKS: Options<LightLook> = [
  ["keep", "Comme elle est"],
  ["color", "Couleur"],
  ["white", "Blanc"],
];
// Couleurs proposées pour une lumière : celles d'un écran, que le pont traduit pour la lampe.
const LAMP_COLORS: Options<string> = [
  ["#ff0000", "Rouge"],
  ["#ff8000", "Orange"],
  ["#ffd000", "Jaune"],
  ["#00ff00", "Vert"],
  ["#00d0c0", "Turquoise"],
  ["#0050ff", "Bleu"],
  ["#a000ff", "Violet"],
  ["#ff40a0", "Rose"],
];
const DEFAULT_TINT = "#ff8000";
const DEFAULT_TINT2 = "#0050ff";
const DEFAULT_WARMTH = "370";   // 2700 K, le blanc chaud d'une ampoule
const LIGHT_FADES: Options<string> = [
  ["0", "Celui du pont, presque immédiat"],
  ["1", "1 seconde"],
  ["2", "2 secondes"],
  ["5", "5 secondes"],
  ["10", "10 secondes"],
  ["30", "30 secondes"],
  ["60", "1 minute"],
  ["300", "5 minutes"],
  ["600", "10 minutes"],
];
const LIGHT_SHIFTS: Options<LightShift> = [
  ["brighter", "Plus clair"],
  ["darker", "Plus sombre"],
  ["warmer", "Plus chaud"],
  ["cooler", "Plus froid"],
];
type DimSize = "small" | "medium" | "large";
const DIM_SIZES: Options<DimSize> = [
  ["small", "Petit"],
  ["medium", "Moyen"],
  ["large", "Grand"],
];
// Taille d'un cran : en points de luminosité, ou en mireks pour un blanc.
const DIM_STEPS: Record<DimSize, { level: number; mirek: number }> = {
  small: { level: 5, mirek: 25 },
  medium: { level: 10, mirek: 50 },
  large: { level: 25, mirek: 100 },
};
const isWhiteShift = (shift: LightShift) => shift === "warmer" || shift === "cooler";
function dimSizeOf(macro: Macro | null): DimSize {
  if (macro?.kind !== "dim") return "medium";
  const white = isWhiteShift(macro.shift ?? "brighter");
  return DIM_SIZES.map(([size]) => size).find(size => DIM_STEPS[size][white ? "mirek" : "level"] === macro.level) ?? "medium";
}
const FLASH_LASTS: Options<string> = [
  ["0", "Un seul battement"],
  ["5", "5 secondes"],
  ["10", "10 secondes"],
  ["30", "30 secondes"],
  ["60", "1 minute"],
];
type FlashColors = "0" | "1" | "2";
const FLASH_COLORS: Options<FlashColors> = [
  ["0", "Sa couleur"],
  ["1", "Une couleur"],
  ["2", "Deux couleurs"],
];

// Ce qu'il manque pour choisir une lumière : un pont relié, et qui réponde.
function LightsNotice({ lights }: { lights: LightsState }) {
  if (lights.paired && !lights.problem) return null;
  return (
    <p className="settings-hint" data-lights-notice>
      {lights.paired ? `Le pont Hue ne répond pas : ${lights.problem}` : "Relie d'abord le pont Hue : dans les réglages (la roue), « Pont Philips Hue »."}
    </p>
  );
}

// Liste des lumières, pièces et zones d'abord. `only` ne garde que celles qui conviennent à l'action.
function LightSelect({ id, label, fields, set, only }: FieldsProps & { id: string; label: string; only?: (target: LightTarget) => boolean }) {
  const lights = useStore(state => state.lights);
  const targets = only ? lights.targets.filter(only) : lights.targets;
  const known = targets.some(target => target.ref === fields.light);
  const choose = (ref: string) => {
    set("light", ref);
    // Le bouton prend le nom de sa lumière, tant qu'on ne lui en a pas donné un.
    const name = lights.targets.find(target => target.ref === ref)?.name;
    if (name && !fields.label) set("label", name);
  };
  return (
    <>
      <Field label={label}>
        <select id={id} value={fields.light} onChange={event => choose(event.target.value)}>
          <option value="">Choisir…</option>
          {fields.light && !known && <option value={fields.light}>La lumière déjà choisie</option>}
          {LIGHT_GROUPS.map(([caption, kinds]) => {
            const listed = targets.filter(target => kinds.includes(target.kind));
            return listed.length > 0 && (
              <optgroup key={caption} label={caption}>
                {listed.map(target => <option key={target.ref} value={target.ref}>{target.name}</option>)}
              </optgroup>
            );
          })}
        </select>
      </Field>
      <LightsNotice lights={lights} />
    </>
  );
}

// Pastilles de couleur pour une lumière, et une couleur libre par le sélecteur de l'appareil.
function LampColors({ id, label, value, onPick }: { id: string; label: string; value: string; onPick: (color: string) => void }) {
  const listed = LAMP_COLORS.some(([color]) => color === value);
  return (
    <div id={id} className="swatches" role="group" aria-label={label}>
      {LAMP_COLORS.map(([color, caption]) => (
        <button key={color} type="button" className="swatch" data-value={color} aria-label={caption} aria-pressed={value === color} {...colorProps(color)} onClick={() => onPick(color)} />
      ))}
      <label className="swatch swatch-custom" data-selected={!listed} {...colorProps(listed ? "" : value)}>
        <input type="color" aria-label="Autre couleur" value={value} onChange={event => onPick(event.target.value.toLowerCase())} />
      </label>
    </div>
  );
}

function FadeField({ id, fields, set }: FieldsProps & { id: string }) {
  return (
    <Field label="Fondu">
      <Select id={id} value={fields.fade} options={LIGHT_FADES} onChange={fade => set("fade", fade)} />
    </Field>
  );
}

// Luminosité donnée en allumant : tout à gauche, on ne la change pas.
function LevelField({ id, fields, set, unchanged }: FieldsProps & { id: string; unchanged: string }) {
  const level = Number(fields.level);
  return (
    <Group label={`Luminosité : ${level > 0 ? `${level} %` : unchanged}`}>
      <input id={id} type="range" min={0} max={100} step={5} aria-label="Luminosité" value={level} onChange={event => set("level", event.target.value)} />
    </Group>
  );
}

function LightFields({ fields, set }: FieldsProps) {
  const target = useStore(state => state.lights.targets.find(other => other.ref === fields.light));
  const lights = fields.lightMode !== "off";
  return (
    <ActionFields kinds="light" action={fields.action}>
      <LightSelect id="macro-light" label="Lumière" fields={fields} set={set} />
      <Group label="Ce que fait un appui">
        <Segmented id="macro-light-mode" label="Ce que fait un appui" value={fields.lightMode} options={LIGHT_MODES} onChange={mode => set("lightMode", mode)} />
      </Group>
      {lights && (
        <>
          <Group label="En s'allumant, elle prend">
            <Segmented id="macro-light-look" label="Couleur en s'allumant" value={fields.lightLook} options={LIGHT_LOOKS} onChange={look => set("lightLook", look)} />
          </Group>
          {fields.lightLook === "color" && (
            <Group label="Couleur de la lumière">
              <LampColors id="macro-light-tint" label="Couleur de la lumière" value={fields.tint} onPick={tint => set("tint", tint)} />
              {target && !target.color && <small className="editor-hint">Cette lampe ne sait pas changer de couleur : elle s'allumera telle qu'elle est.</small>}
            </Group>
          )}
          {fields.lightLook === "white" && (
            <Group label={`Blanc : ${kelvins(Number(fields.warmth))}, du plus froid au plus chaud`}>
              <input id="macro-light-warmth" type="range" min={MIREK_MIN} max={MIREK_MAX} step={1} aria-label="Température du blanc, du plus froid au plus chaud" value={fields.warmth} onChange={event => set("warmth", event.target.value)} />
            </Group>
          )}
          <LevelField id="macro-light-level" fields={fields} set={set} unchanged="comme elle est" />
        </>
      )}
      <FadeField id="macro-light-fade" fields={fields} set={set} />
      <p className="settings-hint">
        {fields.lightMode === "" && "Un appui allume, le suivant éteint. Le bouton s'allume quand la lumière l'est, même si elle a été commandée ailleurs (interrupteur, application Hue)."}
        {fields.lightMode === "on" && "Chaque appui allume la lumière avec ces réglages : pose plusieurs boutons pour passer d'une ambiance à l'autre."}
        {fields.lightMode === "off" && "Chaque appui éteint la lumière ; avec un fondu long, elle s'éteint doucement."}
      </p>
    </ActionFields>
  );
}

function GlowFields({ fields, set }: FieldsProps) {
  const lights = useStore(state => state.lights);
  const known = lights.scenes.some(scene => scene.id === fields.glow);
  const choose = (id: string) => {
    set("glow", id);
    const name = lights.scenes.find(scene => scene.id === id)?.name;
    if (name && !fields.label) set("label", name);
  };
  return (
    <ActionFields kinds="glow" action={fields.action}>
      <Field label="Scène à rappeler">
        <select id="macro-glow" value={fields.glow} onChange={event => choose(event.target.value)}>
          <option value="">Choisir…</option>
          {fields.glow && !known && <option value={fields.glow}>La scène déjà choisie</option>}
          {lights.scenes.map(scene => <option key={scene.id} value={scene.id}>{scene.group ? `${scene.group} · ${scene.name}` : scene.name}</option>)}
        </select>
      </Field>
      <LightsNotice lights={lights} />
      <LevelField id="macro-glow-level" fields={fields} set={set} unchanged="celle de la scène" />
      <FadeField id="macro-glow-fade" fields={fields} set={set} />
      <Switch id="macro-glow-lively" title="Scène animée" detail="Ses couleurs circulent lentement d'une lampe à l'autre" checked={fields.lively} onChange={lively => set("lively", lively)} />
      <p className="settings-hint">Les scènes sont celles de l'application Hue : c'est là qu'on les crée et qu'on les modifie.</p>
    </ActionFields>
  );
}

// Un cran de luminosité ou de blanc à chaque appui.
function DimFields({ fields, set }: FieldsProps) {
  const white = isWhiteShift(fields.shift);
  return (
    <ActionFields kinds="dim" action={fields.action}>
      <LightSelect id="macro-dim-light" label="Lumière" fields={fields} set={set} only={target => (white ? target.white : target.dimmable)} />
      <Group label="Sens">
        <Segmented id="macro-dim-shift" label="Sens du cran" value={fields.shift} options={LIGHT_SHIFTS} onChange={shift => set("shift", shift)} />
      </Group>
      <Group label="Cran">
        <Segmented id="macro-dim-size" label="Taille du cran" value={fields.dimSize} options={DIM_SIZES} onChange={size => set("dimSize", size)} />
      </Group>
      <p className="settings-hint">
        {white
          ? `Chaque appui rend le blanc un peu plus ${fields.shift === "warmer" ? "chaud" : "froid"}, dans les limites de la lampe.`
          : `Chaque appui ${fields.shift === "darker" ? "baisse" : "monte"} la luminosité de ${DIM_STEPS[fields.dimSize].level} points, sans éteindre ni dépasser le maximum.`}
        {" "}Pose-en deux côte à côte, un pour chaque sens.
      </p>
    </ActionFields>
  );
}

// Un effet se joue sur une lampe qui le connaît : ni une pièce, ni une lampe blanche.
function EffectFields({ fields, set }: FieldsProps) {
  const target = useStore(state => state.lights.targets.find(other => other.ref === fields.light));
  const effects = target?.effects ?? [];
  const known = effects.includes(fields.effect);
  return (
    <ActionFields kinds="effect" action={fields.action}>
      <LightSelect id="macro-effect-light" label="Lampe" fields={fields} set={set} only={other => (other.effects?.length ?? 0) > 0} />
      <Field label="Effet">
        <select id="macro-effect" value={fields.effect} onChange={event => set("effect", event.target.value)}>
          <option value="">Choisir…</option>
          {fields.effect && !known && <option value={fields.effect}>{LIGHT_EFFECTS[fields.effect] ?? fields.effect}</option>}
          {effects.map(effect => <option key={effect} value={effect}>{LIGHT_EFFECTS[effect] ?? effect}</option>)}
        </select>
      </Field>
      <p className="settings-hint">Un appui lance l'effet, le suivant l'arrête ; le bouton s'allume tant que la lampe le joue. Seules les lampes qui connaissent des effets sont proposées, chacune avec les siens.</p>
    </ActionFields>
  );
}

// Un signal lumineux : un battement, ou un clignotement de quelques secondes.
function FlashFields({ fields, set }: FieldsProps) {
  const once = fields.flashLast === "0";
  return (
    <ActionFields kinds="flash" action={fields.action}>
      <LightSelect id="macro-flash-light" label="Lumière" fields={fields} set={set} />
      <Field label="Durée">
        <Select id="macro-flash-last" value={fields.flashLast} options={FLASH_LASTS} onChange={last => set("flashLast", last)} />
      </Field>
      {!once && (
        <Group label="Clignote dans">
          <Segmented id="macro-flash-colors" label="Couleurs du clignotement" value={fields.flashColors} options={FLASH_COLORS} onChange={colors => set("flashColors", colors)} />
        </Group>
      )}
      {!once && fields.flashColors !== "0" && (
        <Group label={fields.flashColors === "2" ? "Première couleur" : "Couleur"}>
          <LampColors id="macro-flash-tint" label="Couleur du clignotement" value={fields.tint} onPick={tint => set("tint", tint)} />
        </Group>
      )}
      {!once && fields.flashColors === "2" && (
        <Group label="Seconde couleur">
          <LampColors id="macro-flash-tint2" label="Seconde couleur du clignotement" value={fields.tint2} onPick={tint => set("tint2", tint)} />
        </Group>
      )}
      <p className="settings-hint">{once ? "La lumière s'éclaire puis revient, une fois : de quoi la repérer, ou se faire signe." : "La lumière clignote, puis reprend l'état qu'elle avait. Toutes les lampes ne savent pas clignoter en couleur."}</p>
    </ActionFields>
  );
}

// Curseur : le niveau d'une voie, le volume d'une application du PC, la luminosité d'une lumière ou son blanc.
function FaderFields({ fields, set, view }: FieldsProps & { view: Record<Bank, Channel[]> }) {
  const [apps, setApps] = useState<AppSound[]>([]);
  const wanted = fields.action === "fader";
  useEffect(() => {
    if (!wanted) return;
    getJSON<{ apps: AppSound[] }>("/api/appvolumes").then(({ apps: found }) => setApps(found)).catch(() => setApps([]));
  }, [wanted]);
  // L'application déjà choisie reste proposée même si elle ne joue pas en ce moment.
  const listed = apps.some(app => app.id === fields.sound) || !fields.sound ? apps : [...apps, { id: fields.sound, name: appName(fields.sound), volume: 1, mute: false, active: false, peak: 0 }];
  const targets = useStore(state => state.lights.targets);
  const known = targets.some(target => target.ref === fields.light);
  const choose = (value: string) => {
    const light = value.startsWith("light:") || value.startsWith("white:");
    set("sound", value.startsWith("app:") ? value.slice(4) : "");
    set("light", light ? value.slice(6) : "");
    set("faderWhite", value.startsWith("white:"));
  };
  const chosen = fields.light ? `${fields.faderWhite ? "white" : "light"}:${fields.light}` : fields.sound ? `app:${fields.sound}` : "channel";
  return (
    <ActionFields kinds="fader" action={fields.action}>
      <Field label="Ce que règle le curseur">
        <select id="macro-fader-target" value={chosen} onChange={event => choose(event.target.value)}>
          <option value="channel">Le niveau d'une voie</option>
          {listed.map(app => <option key={app.id} value={`app:${app.id}`}>Le volume de {app.name}</option>)}
          {fields.light && !known && <option value={chosen}>{fields.faderWhite ? "Le blanc" : "La luminosité"} de la lumière déjà choisie</option>}
          {targets.filter(target => target.dimmable).map(target => <option key={target.ref} value={`light:${target.ref}`}>La luminosité de {target.name}</option>)}
          {targets.filter(target => target.white).map(target => <option key={target.ref} value={`white:${target.ref}`}>Le blanc de {target.name}</option>)}
        </select>
      </Field>
      {!fields.sound && !fields.light && (
        <Field label="Voie">
          <ChannelSelect id="macro-fader-channel" value={fields.cellChannel} view={view} onChange={value => set("cellChannel", value)} />
        </Field>
      )}
      <p className="settings-hint">Les applications proposées sont celles qui jouent du son sur le PC en ce moment. Agrandis la case sur le pavé pour un curseur plus long.</p>
    </ActionFields>
  );
}

// Tuile de voie : la voie qu'elle montre.
function StripFields({ fields, set, view }: FieldsProps & { view: Record<Bank, Channel[]> }) {
  return (
    <ActionFields kinds="strip" action={fields.action}>
      <Field label="Voie">
        <ChannelSelect id="macro-strip-channel" value={fields.cellChannel} view={view} onChange={value => set("cellChannel", value)} />
      </Field>
      <p className="settings-hint">La tranche de la voie sur le pavé : son fader, son vumètre et son bouton Mute. Sans libellé, la tuile porte le nom de la voie. Sur le pavé, donne-lui de la hauteur pour un fader plus long.</p>
    </ActionFields>
  );
}

// Image du bouton, envoyée depuis l'appareil : elle remplace l'icône, allumé comme éteint.
function ImageField({ fields, set }: FieldsProps) {
  const [sending, setSending] = useState(false);
  const pick = (file: File | undefined) => {
    if (!file) return;
    setSending(true);
    uploadMacroImage(file).then(id => set("image", id)).catch(report).finally(() => setSending(false));
  };
  return (
    <div className="field">
      <span>Image, à la place de l'icône</span>
      <div className="image-field">
        {fields.image && <img className="image-preview" alt="" src={macroImageUrl(fields.image)} />}
        <label className="sheet-action image-pick">
          {sending ? "Envoi…" : fields.image ? "Changer d'image" : "Choisir une image"}
          <input id="macro-image" type="file" accept="image/*" disabled={sending} onChange={event => { pick(event.target.files?.[0]); event.target.value = ""; }} />
        </label>
        {fields.image && <button type="button" id="macro-image-remove" className="sheet-action" onClick={() => set("image", "")}>Retirer l'image</button>}
      </div>
    </div>
  );
}

// Le bouton tel qu'il sera : éteint, puis allumé s'il s'allume.
function Preview({ id, draft }: { id?: string; draft: MacroDraft }) {
  const shown = { ...draft, label: draft.label || "Libellé" };
  const lights = draft.mode !== "pulse";
  return (
    <div id={id} className="macro-list macro-preview" aria-hidden="true" inert>
      <MacroFace macro={shown} aria-pressed={lights ? false : undefined} />
      {lights && <MacroFace macro={shown} active aria-pressed />}
    </div>
  );
}

// Ce que dit la ligne « Icône » du choix en cours.
function iconSummary(fields: Fields, lights: boolean) {
  if (fields.image) return "Une image";
  const fallback = fields.action === "app" ? "Celle de l'application" : fields.action === "media" ? "Celle de la touche" : "Aucune";
  const rest = fields.icon.trim() ? iconCaption(fields.icon.trim()) : fallback;
  return lights && fields.iconOn.trim() ? `${rest} · allumé : ${iconCaption(fields.iconOn.trim())}` : rest;
}

// Icône du bouton : une ligne qui résume le choix, et le sélecteur qu'elle ouvre.
function IconField({ fields, set, draft }: FieldsProps & { draft: MacroDraft }) {
  const [picking, setPicking] = useState(false);
  const lights = draft.mode !== "pulse";
  return (
    <div className="field">
      <span>Icône</span>
      <button type="button" id="macro-icon-open" className="icon-row" onClick={() => setPicking(true)}>
        <span className="icon-row-marks" aria-hidden="true">
          <span className="macro-chip"><MacroIcon macro={draft} /></span>
          {lights && <span className="macro-chip"><MacroIcon macro={draft} active /></span>}
        </span>
        <span id="macro-icon-summary" className="icon-row-text">{iconSummary(fields, lights)}</span>
        <span className="icon-row-action">Choisir</span>
      </button>
      {picking && (
        <IconPicker
          title="Icône du bouton"
          hint={lights ? "Touche un emplacement, puis une icône. Toucher l'icône choisie la retire." : "Toucher l'icône choisie la retire."}
          icon={fields.icon}
          onIcon={icon => set("icon", icon)}
          iconOn={fields.iconOn}
          onIconOn={lights ? iconOn => set("iconOn", iconOn) : undefined}
          preview={<Preview draft={draft} />}
          image={<ImageField fields={fields} set={set} />}
          onClose={() => setPicking(false)}
        />
      )}
    </div>
  );
}

// ───────────── Les trois étapes ─────────────

type Step = "action" | "settings" | "look";
const STEPS: readonly (readonly [id: Step, caption: string])[] = [
  ["action", "Action"],
  ["settings", "Réglages"],
  ["look", "Apparence"],
];

// Ce qu'est le bouton d'après son action et son mode : seuls les réglages qui ont un effet
// sur lui sont proposés.
function traitsOf(draft: MacroDraft) {
  const live = draft.kind === "value" || draft.kind === "fader" || draft.kind === "strip" || draft.kind === "mixer" || draft.kind === "choice";   // case en direct, curseur, tuile
  const title = draft.kind === "label";
  const acts = !live && !title && draft.kind !== "folder" && draft.kind !== "rest";   // se presse et agit sur le PC
  return { live, title, acts, lights: acts && draft.mode !== "pulse", holds: draft.mode === "hold" };
}

// Étape 1 : ce que fait le bouton, à choisir parmi des cartes rangées par famille.
function ActionStep({ action, onChoose }: { action: MacroKind; onChoose: (action: MacroKind) => void }) {
  return (
    <>
      <p className="editor-question">Que fait ce bouton ?</p>
      <div id="macro-actions" className="action-families" role="radiogroup" aria-label="Action du bouton">
        {ACTION_FAMILIES.map(({ caption, actions }) => (
          <div key={caption} className="action-cards">
            <span className="editor-caption">{caption}</span>
            {actions.map(card => (
              <button key={card.kind} type="button" role="radio" className="action-card" data-kind={card.kind} aria-checked={card.kind === action} onClick={() => onChoose(card.kind)}>
                <span className="macro-chip"><Glyph name={card.icon} /></span>
                <span className="editor-line-text"><b>{card.title}</b><small>{card.detail}</small></span>
              </button>
            ))}
          </div>
        ))}
      </div>
    </>
  );
}

interface StepProps extends FieldsProps {
  around: Surroundings;
  draft: MacroDraft;
}

// Étape 2 : les réglages de l'action choisie, puis ce qui vaut pour tout bouton qui se presse.
function SettingsStep({ fields, set, around, draft, onChooseApp, onChangeAction }: StepProps & { onChooseApp: (app: PcApp) => void; onChangeAction: () => void }) {
  const { family, card } = actionCard(fields.action);
  const { title, acts, holds } = traitsOf(draft);
  return (
    <>
      <div id="macro-action-line" className="editor-line">
        <span className="macro-chip"><Glyph name={card.icon} /></span>
        <span className="editor-line-text"><b>{card.title}</b><small>{family}</small></span>
        <button type="button" id="macro-action-change" className="editor-line-action" onClick={onChangeAction}>Changer</button>
      </div>
      <AppFields action={fields.action} chosen={fields.app} onChoose={onChooseApp} />
      <ButtonFields fields={fields} set={set} />
      <SceneFields fields={fields} set={set} scenes={around.scenes} />
      <ChannelFields fields={fields} set={set} view={around.view} />
      <MuteFields fields={fields} set={set} />
      <LinkFields fields={fields} set={set} view={around.view} routes={around.routes} />
      <MediaFields fields={fields} set={set} />
      <ValueFields fields={fields} set={set} view={around.view} />
      <FaderFields fields={fields} set={set} view={around.view} />
      <LightFields fields={fields} set={set} />
      <GlowFields fields={fields} set={set} />
      <DimFields fields={fields} set={set} />
      <EffectFields fields={fields} set={set} />
      <FlashFields fields={fields} set={set} />
      <StripFields fields={fields} set={set} view={around.view} />
      <FolderFields fields={fields} set={set} choices={around.foldable} />
      <ActionFields kinds="rest" action={fields.action}>
        <p id="macro-rest-hint" className="settings-hint">Ce bouton assombrit l'écran de l'appareil où on le touche, avec l'heure et le morceau en cours. Un appui n'importe où le referme. Rien à régler ici.</p>
      </ActionFields>
      <GainFields fields={fields} set={set} />
      <StepFields fields={fields} set={set} />
      {title && <p className="settings-hint">Un titre de zone n'a rien à régler : il sépare les boutons du pavé. Son texte se saisit à l'étape suivante.</p>}
      {/* Un bouton maintenu agit dès que le doigt se pose : ni appui long, ni confirmation. */}
      {acts && !holds && (
        <>
          <span className="editor-caption">Et aussi</span>
          <Field label="Appui long">
            <select id="macro-long-press" value={fields.longPress} onChange={event => set("longPress", event.target.value)}>
              <option value="">Aucune seconde action</option>
              {around.others.map(other => <option key={other.id} value={other.id}>Comme le bouton « {other.label} »</option>)}
            </select>
          </Field>
          <Switch id="macro-confirm" title="Demander un second appui avant d'agir" detail="Pour un bouton à ne pas presser par erreur" checked={fields.confirm} onChange={confirm => set("confirm", confirm)} />
        </>
      )}
    </>
  );
}

// Étape 3 : le bouton tel qu'il sera, son libellé, son icône et sa couleur ; le reste de
// l'apparence et sa place sur le pavé se déplient à la demande.
function LookStep({ fields, set, around, draft }: StepProps) {
  const { live, title, acts, lights } = traitsOf(draft);
  // Un bouton qui porte déjà un de ces réglages les montre d'emblée.
  const [more, setMore] = useState(() => Boolean(fields.colorOn || fields.display || fields.size || fields.style || fields.shape || fields.wide || fields.group || fields.hidden || fields.showIf));
  const palette = usePagePalette(fields.page);
  const shows = !live && !title;   // une icône et un libellé, que l'affichage peut masquer
  const paged = around.pages.length > 0;
  const longTarget = around.others.find(other => other.id === draft.longPress);
  const extras = [lights && "couleur allumée", shows && "style", shows && "forme", shows && "affichage", "taille", !live && "double largeur", paged && "page", "groupe", "condition", acts && "masquer"]
    .filter((name): name is string => Boolean(name));
  return (
    <>
      <div id="macro-recap" className="editor-recap">
        <Preview id="macro-preview" draft={draft} />
        <div className="editor-line-text">
          <b id="macro-recap-title">{draft.kind === "" && fields.index === "" ? "Bouton de MacroButtons" : describeMacro(draft)}</b>
          {longTarget && <small>Appui long : comme « {longTarget.label} »</small>}
          {paged && <small>Page {fields.page}</small>}
        </div>
      </div>
      <Field label="Libellé">
        <input id="macro-label" type="text" maxLength={LABEL_MAX} autoComplete="off" required={draft.kind !== "strip"} placeholder={draft.kind === "strip" ? draft.label : undefined} value={fields.label} onChange={event => set("label", event.target.value)} />
      </Field>
      {!live && <IconField fields={fields} set={set} draft={draft} />}
      <Group label={palette ? `Couleur · palette ${paletteName(palette)} de la page` : "Couleur"}>
        <Swatches id="macro-swatches" label="Couleur du bouton" value={fields.color} palette={palette} onPick={color => set("color", color)} />
      </Group>
      <button type="button" id="macro-more-toggle" className="editor-line" aria-expanded={more} aria-controls="macro-more" onClick={() => setMore(open => !open)}>
        <span className="macro-chip"><Glyph name="plus" /></span>
        <span className="editor-line-text"><b>Plus d'options</b><small>{extras.join(" · ")}</small></span>
        <Glyph name="chevron-down" />
      </button>
      {more && (
        <div id="macro-more" className="editor-more">
          {lights && (
            <Group label="Couleur une fois allumé">
              <Swatches id="macro-swatches-on" label="Couleur du bouton allumé" value={fields.colorOn} palette={palette} onPick={color => set("colorOn", color)} />
            </Group>
          )}
          {shows && (
            <>
              <Group label="Style">
                <Segmented id="macro-style" label="Style" value={fields.style} options={STYLES} onChange={style => set("style", style)} />
              </Group>
              <Group label="Forme">
                <Segmented id="macro-shape" label="Forme" value={fields.shape} options={SHAPES} onChange={shape => set("shape", shape)} />
                <small className="editor-hint">« Du pavé » : le style et la forme choisis pour tous les boutons, dans Réglages › Interface.</small>
              </Group>
            </>
          )}
          {shows && (
            <Group label="Affichage">
              <Segmented id="macro-display" label="Affichage" value={draft.display ?? ""} options={draft.kind === "mute" ? MUTE_DISPLAYS : DISPLAYS} onChange={display => set("display", display)} />
              {draft.display === "live" && <small className="editor-hint">Le bouton écrit « Ouvert » ou « Coupé », et montre le vumètre et le niveau de sa première voie. Agrandis-le sur le pavé pour le lire de loin.</small>}
            </Group>
          )}
          <Group label={shows ? "Taille de l'icône et du texte" : "Taille du texte"}>
            <Segmented id="macro-size" label="Taille" value={fields.size} options={SIZES} onChange={size => set("size", size)} />
          </Group>
          {!live && <Switch id="macro-wide" title="Double largeur" detail="Le bouton prend deux cases du pavé" checked={fields.wide} onChange={wide => set("wide", wide)} />}
          {paged && (
            <Field label="Page du pavé">
              <select id="macro-page" value={fields.page} onChange={event => set("page", event.target.value)}>
                {around.pages.map(page => <option key={page}>{page}</option>)}
              </select>
            </Field>
          )}
          <Field label="Groupe">
            <input
              id="macro-group"
              type="text"
              maxLength={GROUP_MAX}
              autoComplete="off"
              list="macro-groups"
              placeholder="Intertitre sous lequel le rangement automatique le place"
              value={fields.group}
              onChange={event => set("group", event.target.value)}
            />
            <datalist id="macro-groups">
              {around.groups.map(group => <option key={group}>{group}</option>)}
            </datalist>
          </Field>
          <ShowFields fields={fields} set={set} scenes={around.scenes} />
          {acts && <Switch id="macro-hidden" title="Ne pas afficher ce bouton" detail="Réservé à l'appui long d'un autre bouton" checked={fields.hidden} onChange={hidden => set("hidden", hidden)} />}
        </div>
      )}
    </>
  );
}

// ───────────── Éditeur ─────────────

interface Problem {
  step: Step;       // l'étape où le corriger
  message: string;
}

const inRange = (text: string, min: number, max: number) => text.trim() !== "" && Number(text) >= min && Number(text) <= max;

// Ce qui manque au bouton pour être enregistré. Les étapes se parcourent librement : la
// vérification ne peut pas reposer sur les seuls champs à l'écran.
function problemOf(draft: MacroDraft, fields: Fields): Problem | null {
  const settings = (message: string): Problem => ({ step: "settings", message });
  if (draft.kind === "" && !(inRange(fields.index, 0, MACRO_INDEX_MAX) && Number.isInteger(Number(fields.index)))) return settings(`Indique un numéro de 0 à ${MACRO_INDEX_MAX}`);
  if (draft.kind === "scene" && !draft.scene) return settings("Enregistre d'abord une scène, dans la rubrique Scènes");
  if (draft.channels?.length === 0) return settings("Choisis au moins une voie");
  const channelCount = draft.channels?.length ?? 0;
  if (draft.kind === "mixer" && channelCount > MIXER_CHANNELS_MAX) return settings(`Une tuile de mixage réunit ${MIXER_CHANNELS_MAX} voies au plus`);
  if (draft.kind === "choice" && (channelCount < CHOICE_CHANNELS_MIN || channelCount > CHOICE_CHANNELS_MAX)) return settings(`Un sélecteur choisit entre ${CHOICE_CHANNELS_MIN} à ${CHOICE_CHANNELS_MAX} voies`);
  if (draft.kind === "gain" && !inRange(fields.gain, GAIN_MIN, GAIN_MAX)) return settings(`Indique un niveau de ${GAIN_MIN} à +${GAIN_MAX} dB`);
  if (draft.kind === "route" && !draft.route) return settings("Choisis une sortie");
  if (draft.kind === "app" && !draft.app) return settings("Choisis une application");
  if ((draft.kind === "light" || draft.kind === "dim" || draft.kind === "flash") && !draft.light) return settings("Choisis une lumière");
  if (draft.kind === "effect" && !draft.light) return settings("Choisis une lampe");
  if (draft.kind === "effect" && !draft.effect) return settings("Choisis un effet");
  if (draft.kind === "glow" && !draft.glow) return settings("Choisis une scène de lumières");
  if (draft.kind === "folder" && !draft.items?.length) return settings("Choisis au moins un bouton à ranger dans le dossier");
  if (fields.showIf === "app" && !fields.showApp) return { step: "look", message: "Choisis l'application qui fait apparaître le bouton" };
  if (fields.showIf === "scene" && !fields.showScene) return { step: "look", message: "Enregistre d'abord une scène, dans la rubrique Scènes" };
  if (!draft.label) return { step: "look", message: "Donne un libellé au bouton" };
  return null;
}

interface Props {
  macro: Macro | null;   // le bouton à modifier, ou null pour en créer un
  preset?: MacroPreset;  // pour un nouveau bouton : l'action déjà choisie
  cell?: MacroCell;      // pour un nouveau bouton : la place choisie sur la grille du pavé
  hidden: boolean;
  onClose: () => void;
}

// Une étape du formulaire. Les trois restent montées, pour garder ce qu'on y a commencé
// (une recherche, une liste lue auprès du PC) ; celle qui n'est pas à l'écran est aussi
// désactivée, pour que ses champs obligatoires ne retiennent pas « Suivant ».
function StepPane({ step, current, children }: { step: Step; current: Step; children: ReactNode }) {
  const shown = step === current;
  return <fieldset className="editor-step" data-step-pane={step} hidden={!shown} disabled={!shown}>{children}</fieldset>;
}

// L'éditeur lit son bouton et ce qui l'entoure une fois, à sa création : l'appelant en
// crée un nouveau (par `key`) à chaque ouverture.
export function MacroEditor({ macro, preset, cell, hidden, onClose }: Props) {
  const [around] = useState(() => readSurroundings(macro));
  const [fields, setFields] = useState<Fields>(() => ({ ...initialFields(macro, around), ...preset }));
  // Un nouveau bouton se construit dans l'ordre ; un bouton existant s'ouvre sur son
  // apparence, où se trouve aussi le résumé de ce qu'il fait.
  // Venu du tiroir du pavé, l'action est déjà choisie : il reste à la régler.
  const [step, setStep] = useState<Step>(macro ? "look" : preset ? "settings" : "action");
  const form = useRef<HTMLFormElement>(null);
  const set = useCallback<SetField>((name, value) => setFields(current => ({ ...current, [name]: value })), []);
  const typed = toDraft(macro?.id ?? 0, fields);
  // Une tuile de voie sans libellé porte le nom de sa voie.
  const draft = typed.kind === "strip" && !typed.label ? { ...typed, label: channelLabel(around.view, fields.cellChannel) } : typed;
  const position = STEPS.findIndex(([id]) => id === step);

  // L'éditeur et chacune de ses étapes s'ouvrent sur leur début, où que la page ait été laissée.
  useLayoutEffect(() => {
    const body = form.current?.closest(".settings-body");
    if (body && !hidden) body.scrollTop = 0;
  }, [hidden, step]);

  const chooseApp = (app: PcApp) => setFields(current => ({
    ...current,
    app: app.id,
    // Sans libellé saisi, le bouton prend le nom de l'application.
    label: current.label.trim() ? current.label : app.name.slice(0, LABEL_MAX),
  }));

  // « Suivant » ne quitte une étape que si ce qu'elle demande est rempli.
  const next = () => {
    if (!form.current?.reportValidity()) return;
    const problem = problemOf(draft, fields);
    if (problem?.step === step) {
      showToast(problem.message, "error");
      return;
    }
    setStep(STEPS[position + 1]?.[0] ?? step);
  };
  // Enregistre un bouton ; s'il lui manque quelque chose, ramène à l'étape où le corriger.
  const send = (wanted: MacroDraft, done: string) => {
    const problem = problemOf(draft, fields);
    if (problem) {
      setStep(problem.step);
      showToast(problem.message, "error");
      return;
    }
    // Glissé du tiroir sur la grille, un nouveau bouton naît à la place choisie.
    post("/api/macros/save", wanted.id === 0 && cell ? { ...wanted, cell } : wanted).then(() => {
      onClose();
      showToast(done);
    }).catch(report);
  };
  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // La touche Entrée d'un nouveau bouton fait avancer, tant que l'apparence n'est pas atteinte.
    if (!macro && step !== "look") next();
    else send(draft, `Bouton « ${draft.label} » ${draft.id ? "modifié" : "ajouté"}`);
  };
  // Dupliquer enregistre les réglages affichés comme un nouveau bouton ; l'original ne change pas.
  const duplicate = () => {
    const copy = { ...draft, id: 0, label: `${draft.label} (copie)`.slice(0, LABEL_MAX) };
    send(copy, `Bouton « ${copy.label} » ajouté`);
  };
  const [removeArmed, pressRemove] = useSecondTap();
  const remove = () => {
    if (!macro || !pressRemove()) return;
    post("/api/macros/delete", { id: macro.id }).then(() => {
      onClose();
      showToast(`Bouton « ${macro.label} » retiré`);
    }).catch(report);
  };

  return (
    <form ref={form} id="macro-form" className="macro-editor" hidden={hidden} onSubmit={save}>
      <div className="editor-head">
        <h3 id="macro-editor-title">{macro ? `Modifier « ${macro.label} »` : "Nouveau bouton"}</h3>
        {macro && <button type="button" id="macro-duplicate" onClick={duplicate}><Glyph name="copy" />Dupliquer</button>}
        {macro && <button type="button" id="macro-delete" data-armed={removeArmed} onClick={remove}><Glyph name="trash" />{removeArmed ? "Supprimer ?" : "Supprimer"}</button>}
      </div>
      <ol id="macro-steps" className="stepper">
        {STEPS.map(([id, caption], index) => (
          <li key={id}>
            <button type="button" data-step={id} data-done={index < position || undefined} aria-current={id === step ? "step" : undefined} onClick={() => setStep(id)}>
              <i aria-hidden="true">{index < position ? <Glyph name="check" /> : index + 1}</i>
              {caption}
            </button>
          </li>
        ))}
      </ol>
      <StepPane step="action" current={step}>
        <ActionStep action={fields.action} onChoose={action => set("action", action)} />
      </StepPane>
      <StepPane step="settings" current={step}>
        <SettingsStep fields={fields} set={set} around={around} draft={draft} onChooseApp={chooseApp} onChangeAction={() => setStep("action")} />
      </StepPane>
      <StepPane step="look" current={step}>
        <LookStep fields={fields} set={set} around={around} draft={draft} />
      </StepPane>
      <div className="editor-actions">
        <button type="button" id="macro-cancel" onClick={onClose}>Annuler</button>
        <span className="editor-actions-gap" />
        {position > 0 && <button type="button" id="macro-back" onClick={() => setStep(STEPS[position - 1]?.[0] ?? step)}><Glyph name="chevron-left" />Retour</button>}
        {/* Sur un nouveau bouton, « Suivant » est le geste attendu jusqu'à la dernière étape. */}
        {position < STEPS.length - 1 && <button type="button" id="macro-next" data-primary={!macro || undefined} onClick={next}>Suivant</button>}
        {(macro || position === STEPS.length - 1) && <button type="submit" id="macro-submit">{macro ? "Enregistrer" : "Ajouter"}</button>}
      </div>
    </form>
  );
}
