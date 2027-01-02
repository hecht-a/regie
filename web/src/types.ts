// Formes des données échangées avec le serveur (voir mixer.go et config.go).

export type Bank = "strips" | "buses";
export type Target = "strip" | "bus";

export interface Channel {
  name: string;
  label: string;
  group: string;
  gain: number;
  mute: boolean;
  solo: boolean;
  hidden: boolean;
  color: string;
  icon?: string;        // icône de Régie (« icon:mic ») ou émoji, affichée devant le nom
  device?: string;      // périphérique d'une voie matérielle ; absent : aucun
  routes?: boolean[];   // envois vers les sorties, pour une entrée
  routeGains?: number[];   // niveau de chaque lien d'une entrée, en dB (Potato seulement)
  sends?: number[];     // niveaux d'envoi vers les effets, pour une entrée matérielle
  returns?: number[];   // niveaux de retour des effets, pour une sortie
  controls?: Record<string, number>;   // traitements que la voie possède, par clé
}

// Ce que montre le panneau de la vue des liens : un lien (entrée et sortie), ou une voie seule.
export interface LinkSelection {
  strip: number | null;
  bus: number | null;
}

// Un traitement que ce Voicemeeter connaît, pour les entrées ou pour les sorties.
export interface ControlInfo {
  target: Target;
  key: string;
  min: number;
  max: number;
  step: number;
}

// Un effet de Voicemeeter Potato. Les entrées y envoient une part de leur signal, les
// sorties en reprennent le résultat : il tourne à côté du son direct, sans s'intercaler.
export interface Effect {
  key: string;
  on: boolean;          // n'a de sens que si l'effet a un interrupteur
  switchable: boolean;  // effet interne (réverbération, délai) ; FX 1 et FX 2 sont externes
}

export type MacroMode = "pulse" | "toggle" | "hold";
// Ce qu'un bouton montre, et à quelle taille ; une valeur vide est le réglage d'origine.
// « live » : un bouton de coupure écrit son état en toutes lettres et montre le niveau de sa voie.
export type MacroDisplay = "" | "icon" | "label" | "live";
export type MacroSize = "" | "small" | "large" | "fit";
export type MacroKind = "" | "scene" | "mute" | "gain" | "step" | "app" | "route" | "media" | "label" | "value" | "fader" | "strip" | "folder" | "rest" | "mixer" | "choice" | "light" | "glow" | "dim" | "effect" | "flash";
// Ce que fait un appui sur un bouton de lumière : allumer puis éteindre (vide), seulement
// allumer, ou seulement éteindre.
export type LightMode = "" | "on" | "off";
export type LightShift = "brighter" | "darker" | "warmer" | "cooler";
// Condition d'affichage d'un bouton ; vide : toujours visible.
export type ShowIf = "" | "app" | "scene";
// Ce que montre une case en direct.
export type LiveValue = "playing" | "level" | "system" | "scene";
// Touches multimédia qu'un bouton peut presser sur le PC : la liste est fermée, côté PC aussi.
export type MediaKey = "playPause" | "next" | "previous" | "stop";

export interface ChannelRef {
  target: Target;
  index: number;
}

// Style et forme d'un bouton ; vide : ceux choisis pour tout le pavé sur l'appareil.
export type ButtonStyle = "" | "solid" | "outline" | "subtle" | "tinted";
export type ButtonShape = "" | "rounded" | "square" | "pill";
// Palette d'une page du pavé ; vide : les couleurs d'origine.
export type PadPalette = "" | "pastel" | "mist" | "ocean" | "ember" | "slate";

// Ce que fait et à quoi ressemble un bouton macro, sans son identité ni son état.
export interface MacroShape {
  index?: number;        // numéro du bouton dans MacroButtons
  label: string;
  mode: MacroMode;
  kind?: MacroKind;
  scene?: string;
  channels?: ChannelRef[];
  gain?: number;
  step?: number;         // cran d'un bouton « un cran », en dB : positif pour monter
  app?: string;          // identifiant d'un raccourci du menu Démarrer du PC
  route?: string;        // sortie du lien qu'ouvre et ferme le bouton (A1, B2…)
  media?: MediaKey;      // touche multimédia à presser
  invert?: boolean;      // coupure maintenue à l'envers : voies rétablies tant qu'on appuie
  color?: string;
  icon?: string;         // icône de Régie (« icon:mic ») ou émoji
  iconOn?: string;       // icône du bouton allumé ; absente : la même, pleine
  wide?: boolean;
  group?: string;
  confirm?: boolean;
  display?: MacroDisplay;
  size?: MacroSize;
  style?: ButtonStyle;
  shape?: ButtonShape;
  colorOn?: string;      // couleur du bouton quand il est allumé ; absente : la même
  page?: string;         // page du pavé où il se trouve ; absente : la première
  longPress?: number;    // identifiant d'un autre bouton, déclenché par un appui long
  hidden?: boolean;      // pas affiché : il ne sert qu'à l'appui long d'un autre
  value?: LiveValue | "warmth";   // ce que montre une case en direct ; « warmth » : un curseur de lumière règle son blanc
  sound?: string;        // application dont un curseur règle le volume
  light?: string;        // lumière qu'un bouton allume, ou dont un curseur règle la luminosité
  glow?: string;         // scène de lumières à rappeler
  lightMode?: LightMode;
  level?: number;        // luminosité donnée en allumant, de 1 à 100 ; pour un cran, sa taille
  tint?: string;         // couleur donnée en allumant, #rrggbb ; première couleur d'un clignotement
  tint2?: string;        // seconde couleur d'un clignotement
  warmth?: number;       // blanc donné en allumant, en mireks
  fade?: number;         // durée du fondu, en secondes
  shift?: LightShift;    // sens d'un cran
  effect?: string;       // effet à jouer
  lively?: boolean;      // scène de lumières animée
  last?: number;         // secondes de clignotement ; absent : un seul battement
  image?: string;        // empreinte d'une image envoyée, à la place de l'icône
  items?: number[];      // boutons rangés dans un dossier, par identifiant, dans l'ordre
  showIf?: ShowIf;       // n'apparaît que si une application est ouverte, ou une scène active
  showApp?: string;      // l'application de la condition, par son identifiant du menu Démarrer
  showScene?: string;    // la scène de la condition
}

// Place d'un bouton sur la grille du pavé, en cases.
export interface MacroCell { x: number; y: number; w: number; h: number }

export interface Macro extends MacroShape {
  id: number;
  on: boolean;
  cell?: MacroCell;      // absente tant que le bouton n'a pas été rangé à la main
  dormant?: boolean;     // sa condition d'affichage n'est pas remplie : il n'est pas montré
}

// Un périphérique audio du PC, tel que Voicemeeter le propose, avec son pilote.
export interface Device {
  driver: string;        // wdm, mme, ks ou asio
  name: string;
}

// Une application du mélangeur de volume de Windows, détectée par le PC.
export interface AppSound {
  id: string;            // identifiant donné par le PC
  name: string;
  volume: number;        // de 0 à 1
  mute: boolean;
  active: boolean;       // elle joue du son en ce moment
  peak: number;          // niveau instantané, de 0 à 1
}

// Où en est le lancement de Régie à l'ouverture de session Windows.
export type AutostartState = "on" | "off" | "disabled" | "elsewhere" | "unknown";

// Résultat d'un essai du diagnostic.
export interface Check {
  group: string;
  name: string;
  status: "ok" | "warn" | "fail";
  detail?: string;
}

// Le morceau en lecture sur le PC.
export interface Track {
  found: boolean;        // un lecteur s'annonce à Windows
  playing: boolean;
  title: string;
  artist: string;
  picture?: string;      // empreinte de la vignette ; absente sans vignette
  position: number;      // où en est la lecture à la réception, en millisecondes
  duration: number;      // durée du morceau, en millisecondes ; 0 si le lecteur ne la dit pas
  seekable?: boolean;    // le lecteur accepte qu'on le place ailleurs dans le morceau
  player?: string;       // le lecteur que ce morceau décrit, parmi `players`
  players?: MediaPlayer[];
}

// Une application du PC qui annonce une lecture à Windows.
export interface MediaPlayer {
  id: string;
  name: string;
  playing: boolean;
}

// Charge du PC, en pourcentages.
export interface SystemUsage {
  cpu: number;
  memory: number;
}

// Un effet préfait : un jeu de traitements appliqué d'un coup à une voie. `keys` dit
// lesquels il règle, pour ne le proposer qu'aux voies qui en possèdent au moins un.
export interface PresetInfo {
  name: string;
  target: Target;
  keys: string[];
  builtIn: boolean;      // fourni avec Régie : il ne se supprime pas
}

// Ce qu'un bouton peut commander chez Philips Hue : une lampe, une pièce, une zone ou la maison.
export interface LightTarget {
  ref: string;           // « light/… » ou « grouped_light/… », tel que le pont le nomme
  name: string;
  kind: "home" | "room" | "zone" | "light";
  on: boolean;
  dimmable: boolean;
  brightness: number;    // de 1 à 100
  color: boolean;        // sait changer de couleur
  white: boolean;        // sait changer de température de blanc
  mirek?: number;        // son blanc du moment, en mireks ; absent : inconnu
  effects?: string[];    // effets qu'elle sait jouer
  effect?: string;       // celui qu'elle joue en ce moment
}

export interface LightScene {
  id: string;
  name: string;
  group: string;         // pièce ou zone à laquelle elle appartient
}

export interface LightsState {
  paired: boolean;
  bridge?: string;       // adresse du pont relié
  problem?: string;      // pourquoi le pont ne répond pas
  targets: LightTarget[];
  scenes: LightScene[];
}

// Lampe témoin du micro ; sans lampe, pas de témoin.
export interface MicLight {
  strip: number;
  light: string;
  muted: string;         // couleur quand le micro est coupé, #rrggbb ; vide : lampe éteinte
  open: string;
}

export interface MixerState {
  connected: boolean;
  micLight: MicLight;
  title: string;
  version: string;
  stripOrder: number[];
  busOrder: number[];
  routes: string[];      // noms des sorties, dans l'ordre des envois (A1, A2… B1…)
  effects: Effect[];     // dans l'ordre de Channel.sends et Channel.returns ; vide hors Potato
  controls: ControlInfo[];
  scenes: string[];
  presets: PresetInfo[];
  macros: Macro[];
  macroPages: string[];  // pages du pavé ; vide : une seule grille
  macroPalettes: Record<string, string>;   // palette des pages qui en ont une ; la première a un nom vide
  activeScene: string;   // dernière scène rappelée ou enregistrée ; vide : aucune
  strips: Channel[];
  buses: Channel[];
}

// Niveaux des VU-mètres, en dixièmes de dB.
export interface Levels {
  s: number[];
  b: number[];
}

export interface PcApp {
  id: string;
  name: string;
}

export interface UpdateStatus {
  current: string;
  latest: string;
  enabled: boolean;
  available: boolean;
  reason: string;
  error: string;
}

export interface PairingLink {
  url: string;
  qr?: string[];         // lignes de '0' et de '1'
}

export const TARGETS: Record<Bank, Target> = { strips: "strip", buses: "bus" };
export const BANK_CAPTIONS: Record<Bank, string> = { strips: "Entrées", buses: "Sorties" };

export const EFFECT_LEVEL_MAX = 10;   // course des boutons d'envoi et de retour de Voicemeeter
const EFFECT_NAMES: Record<string, string> = { reverb: "Réverbération", delay: "Délai", fx1: "FX 1", fx2: "FX 2" };
export const effectName = (effect: Effect) => EFFECT_NAMES[effect.key] ?? effect.key;
