import type { Channel, Effect, Target } from "../types";
import { formatGain, formatLevel, formatNumber } from "./format";

// Catalogue des traitements d'une voie, tels que l'interface les présente. Le serveur
// décide de ce qui existe (clés, bornes, voies concernées : voir controls.go) ; ici, on
// regroupe ses réglages en effets nommés. Un effet appartient à une entrée (il vaut pour
// tous ses liens) ou à une sortie (il vaut pour tout ce qui y arrive), jamais à un lien.

export type ControlKind = "level" | "range" | "choice";

export interface InsertControl {
  key: string;            // clé du réglage côté serveur
  label: string;
  kind: ControlKind;
  unit?: string;          // pour "range"
  choices?: string[];     // pour "choice", dans l'ordre des valeurs
}

// Un pavé d'Intellipan : deux réglages menés d'un seul doigt, avec ce qu'on trouve sur
// ses bords. Au repos, le point est en bas au milieu.
export interface InsertPad {
  x: string;
  y: string;
  left: string;
  right: string;
  top: string;
}

export interface Insert {
  key: string;
  target: Target;
  name: string;
  short: string;                 // texte de la brique
  main: string;                  // réglage qui dit si l'effet agit
  idle: number;                  // valeur du réglage principal quand l'effet n'agit pas
  start?: number;                // valeur donnée en l'ajoutant ; absente : rien ne change
  controls: InsertControl[];     // ce qui se règle dans le panneau
  pad?: InsertPad;               // à la place de curseurs : un pavé à deux axes
  note?: string;
}

const level = (key: string): InsertControl => ({ key, label: "Force", kind: "level" });
const MEMORY: InsertControl = { key: "eqMemory", label: "Mémoire", kind: "choice", choices: ["A", "B"] };
const semitones = (key: string, label: string): InsertControl => ({ key, label, kind: "range", unit: "demi-tons" });
const decibels = (key: string, label: string): InsertControl => ({ key, label, kind: "range", unit: "dB" });

export const INSERTS: Insert[] = [
  { key: "gate", target: "strip", name: "Porte de bruit", short: "Porte", main: "gate", idle: 0, start: 3, controls: [level("gate")] },
  { key: "comp", target: "strip", name: "Compresseur", short: "Comp.", main: "comp", idle: 0, start: 4, controls: [level("comp")] },
  { key: "denoiser", target: "strip", name: "Débruiteur", short: "Débruit.", main: "denoiser", idle: 0, start: 3, controls: [level("denoiser")] },
  {
    key: "eq", target: "strip", name: "Égaliseur 6 bandes", short: "Égal.", main: "eq", idle: 0, start: 1, controls: [MEMORY],
    note: "Les bandes se règlent dans Voicemeeter ; ici, on l'allume et on choisit sa mémoire.",
  },
  {
    key: "pitch", target: "strip", name: "Voix modifiée", short: "Voix", main: "pitch", idle: 0, start: 1,
    controls: [
      semitones("pitchShift", "Hauteur"),
      { key: "pitchMix", label: "Dosage", kind: "range", unit: "%" },
      semitones("pitchLow", "Formant grave"), semitones("pitchMid", "Formant médium"), semitones("pitchHigh", "Formant aigu"),
    ],
  },
  {
    key: "eq3", target: "strip", name: "Égaliseur 3 bandes", short: "Égal. 3 b.", main: "eqLow", idle: 0,
    controls: [decibels("eqLow", "Graves"), decibels("eqMid", "Médiums"), decibels("eqHigh", "Aigus")],
  },
  {
    key: "karaoke", target: "strip", name: "Karaoké", short: "Karaoké", main: "karaoke", idle: 0, start: 1,
    controls: [{ key: "karaoke", label: "Mode", kind: "choice", choices: ["Arrêté", "Karaoké 1", "Karaoké 2", "Karaoké 3", "Karaoké 4"] }],
  },
  { key: "limit", target: "strip", name: "Limiteur", short: "Limiteur", main: "limit", idle: 12, start: 0, controls: [decibels("limit", "Seuil")] },
  { key: "mono", target: "strip", name: "Mono", short: "Mono", main: "mono", idle: 0, start: 1, controls: [] },
  {
    key: "color", target: "strip", name: "Couleur de voix", short: "Couleur", main: "colorX", idle: 0, controls: [],
    pad: { x: "colorX", y: "colorY", left: "Grave", right: "Aigu", top: "Ambiance" },
    note: "Vers la gauche la voix s'épaissit, vers la droite elle s'éclaircit ; la moitié haute ajoute une légère réverbération.",
  },
  {
    key: "modulation", target: "strip", name: "Modulation", short: "Modul.", main: "fxX", idle: 0, controls: [],
    pad: { x: "fxX", y: "fxY", left: "Réinjection", right: "Simple", top: "Modulation" },
    note: "Chorus et phaser en bas, modulations en haut. À essayer au doigt : c'est fait pour.",
  },
  {
    key: "position", target: "strip", name: "Position dans l'espace", short: "Position", main: "panX", idle: 0, controls: [],
    pad: { x: "panX", y: "panY", left: "Gauche", right: "Droite", top: "Profondeur" },
    note: "Place la voie à gauche ou à droite, avec un effet de pièce vers le haut. S'entend en stéréo.",
  },

  {
    key: "eq", target: "bus", name: "Égaliseur", short: "Égal.", main: "eq", idle: 0, start: 1, controls: [MEMORY],
    note: "Les bandes se règlent dans Voicemeeter ; ici, on l'allume et on choisit sa mémoire.",
  },
  { key: "limit", target: "bus", name: "Limiteur", short: "Limiteur", main: "limit", idle: 0, start: -3, controls: [decibels("limit", "Seuil")] },
  {
    key: "mono", target: "bus", name: "Mono / inversion", short: "Mono", main: "mono", idle: 0, start: 1,
    controls: [{ key: "mono", label: "Sortie", kind: "choice", choices: ["Stéréo", "Mono", "Stéréo inversée"] }],
  },
  {
    key: "mode", target: "bus", name: "Mode de sortie", short: "Mode", main: "mode", idle: 0, start: 1,
    controls: [{
      key: "mode", label: "Mode", kind: "choice",
      choices: [
        "Normal", "Mix down A", "Mix down B", "Répétition stéréo", "Composite", "TV mix", "Upmix 2.1", "Upmix 4.1", "Upmix 6.1",
        "Centre seul", "Caisson seul", "Arrière seul", "Gauche seule", "Droite seule",
      ],
    }],
  },
  { key: "delay", target: "bus", name: "Retard", short: "Retard", main: "delay", idle: 0, start: 20, controls: [{ key: "delay", label: "Retard", kind: "range", unit: "ms" }] },
];

const value = (channel: Channel, key: string) => channel.controls?.[key];

// Les effets que cette voie possède : ceux dont le serveur lui donne le réglage principal.
export const insertsOf = (target: Target, channel: Channel) =>
  INSERTS.filter(insert => insert.target === target && value(channel, insert.main) !== undefined);

// Les effets que ce Voicemeeter connaît pour ce genre de voie, mais que celle-ci n'a pas
// (réservés aux entrées matérielles, ou aux virtuelles).
export const insertsMissing = (target: Target, channel: Channel, known: (key: string) => boolean) =>
  INSERTS.filter(insert => insert.target === target && value(channel, insert.main) === undefined && known(insert.main));

// Un effet agit quand son réglage principal a quitté sa valeur de repos ; l'égaliseur
// 3 bandes, qui n'a pas d'interrupteur, dès qu'une de ses bandes n'est plus à zéro.
export function insertActive(insert: Insert, channel: Channel) {
  if (insert.pad) return (value(channel, insert.pad.x) ?? 0) !== 0 || (value(channel, insert.pad.y) ?? 0) !== 0;
  if (insert.start === undefined) return insert.controls.some(control => (value(channel, control.key) ?? 0) !== 0);
  return (value(channel, insert.main) ?? insert.idle) !== insert.idle;
}

export function formatControl(control: InsertControl, amount: number) {
  if (control.kind === "level") return formatLevel(amount);
  if (control.kind === "choice") return control.choices?.[amount] ?? String(amount);
  if (control.unit === "dB") return formatGain(amount);
  if (control.unit === "demi-tons") return formatNumber(amount);
  return `${Math.round(amount)} ${control.unit ?? ""}`.trim();
}

// Texte de la brique d'un effet : son nom court, suivi de sa valeur quand il y a la place.
export function insertBrick(insert: Insert, channel: Channel, compact: boolean) {
  const main = insert.controls.find(control => control.key === insert.main);
  const amount = value(channel, insert.main);
  if (compact || !main || amount === undefined || insert.start === undefined) return insert.short;
  if (main.kind === "choice") return main.choices?.[amount] ?? insert.short;
  return `${insert.short} ${formatControl(main, amount)}`;
}

// ───────────── Effets partagés ─────────────

const EFFECT_SHORT: Record<string, string> = { reverb: "Rév", delay: "Délai", fx1: "FX 1", fx2: "FX 2" };
export const effectShort = (effect: Effect) => EFFECT_SHORT[effect.key] ?? effect.key;

// Un effet partagé s'entend d'une entrée dans une sortie quand l'entrée lui envoie du
// signal et que la sortie en reprend : rang, dans la liste des effets, de ceux qui passent.
export function sharedEffects(strip: Channel | undefined, bus: Channel | undefined) {
  return (strip?.sends ?? []).flatMap((sent, effect) => (sent > 0 && (bus?.returns?.[effect] ?? 0) > 0 ? [effect] : []));
}
