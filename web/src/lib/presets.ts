import type { Bank, Channel, ChannelRef, MacroCell, MacroShape } from "../types";
import { displayName } from "./format";
import { iconName, iconValue } from "./icons";

// Boutons et tuiles préfaits du tiroir « Ajouter » : posés d'un appui, déjà réglés. Ceux qui
// agissent sur une voie la devinent d'après le mixeur (le micro, les sorties, les entrées
// à mélanger) ; le bouton se retouche ensuite comme un autre.

type View = Record<Bank, Channel[]>;

export interface Prefab {
  id: string;
  icon: string;
  title: string;
  size: Pick<MacroCell, "w" | "h">;
  // Le bouton à enregistrer, et le nom des voies qu'il a devinées, à dire à l'utilisateur.
  build: (view: View) => { macro: Partial<MacroShape> & Pick<MacroShape, "kind" | "label">; about?: string };
}

const MIXER_CHANNELS = 3;
const VOLUME_STEP_DB = 2;

const strip = (index: number): ChannelRef => ({ target: "strip", index });
const bus = (index: number): ChannelRef => ({ target: "bus", index });
const nameOf = (channel: Channel | undefined, fallback: string) => (channel ? displayName(channel) : fallback);
const quoted = (names: string[]) => names.map(name => `« ${name} »`).join(", ");

// Le micro : la première entrée qui en porte l'icône ou le nom, sinon la première entrée.
function micOf({ strips }: View): number {
  const found = strips.findIndex(channel => iconName(channel.icon).startsWith("mic") || /\bmic/i.test(`${channel.label} ${channel.name}`));
  return Math.max(0, found);
}

// Les entrées à mélanger : les dernières visibles, hors micro. Dans Voicemeeter, les entrées
// virtuelles (où arrivent le jeu, la voix, la musique) viennent après les entrées matérielles.
function mixOf(view: View): number[] {
  const mic = micOf(view);
  const others = view.strips.flatMap((channel, index) => (index === mic || channel.hidden ? [] : [index]));
  return others.slice(-MIXER_CHANNELS);
}

// Les sorties d'écoute : les deux premières visibles (A1 et A2, le plus souvent).
const outputsOf = ({ buses }: View) => buses.flatMap((channel, index) => (channel.hidden ? [] : [index])).slice(0, 2);

const micAbout = (view: View) => quoted([nameOf(view.strips[micOf(view)], "Entrée 1")]);
const outputAbout = (view: View) => quoted([nameOf(view.buses[outputsOf(view)[0] ?? 0], "Sortie 1")]);
const mainOutput = (view: View) => [bus(outputsOf(view)[0] ?? 0)];

// De grandes tuiles qui montrent l'état du mixeur en même temps qu'elles le règlent.
export const LIVING_TILES: Prefab[] = [
  {
    id: "tile-scene", icon: "layers", title: "Scène active", size: { w: 4, h: 4 },
    build: () => ({ macro: { kind: "value", value: "scene", label: "Scène active" } }),
  },
  {
    id: "tile-mic", icon: "mic", title: "Micro", size: { w: 4, h: 4 },
    build: view => ({
      macro: { kind: "mute", mode: "toggle", label: "Micro", channels: [strip(micOf(view))], display: "live", icon: iconValue("mic"), iconOn: iconValue("mic-off"), colorOn: "red" },
      about: micAbout(view),
    }),
  },
  {
    id: "tile-mixer", icon: "sliders", title: "Mixage", size: { w: 6, h: 4 },
    build: view => {
      const mixed = mixOf(view);
      return {
        macro: { kind: "mixer", label: "Mixage", channels: mixed.map(strip) },
        about: quoted(mixed.map(index => nameOf(view.strips[index], "?"))),
      };
    },
  },
  {
    id: "tile-choice", icon: "headphones", title: "Écoute", size: { w: 4, h: 2 },
    build: view => {
      const outputs = outputsOf(view);
      return {
        macro: { kind: "choice", label: "Écoute", channels: outputs.map(bus) },
        about: quoted(outputs.map(index => nameOf(view.buses[index], "?"))),
      };
    },
  },
  {
    id: "tile-cough", icon: "mic-off", title: "Tousser", size: { w: 4, h: 2 },
    build: view => ({
      macro: { kind: "mute", mode: "hold", label: "Tousser", channels: [strip(micOf(view))], display: "live", icon: iconValue("mic-off"), color: "orange" },
      about: micAbout(view),
    }),
  },
  {
    id: "tile-playing", icon: "music", title: "Morceau en grand", size: { w: 6, h: 6 },
    build: () => ({ macro: { kind: "value", value: "playing", label: "Morceau en cours" } }),
  },
];

// Les boutons qu'on pose le plus souvent, déjà réglés.
export const READY_BUTTONS: Prefab[] = [
  {
    id: "ready-mic", icon: "mic-off", title: "Couper le micro", size: { w: 2, h: 2 },
    build: view => ({
      macro: { kind: "mute", mode: "toggle", label: "Micro", channels: [strip(micOf(view))], icon: iconValue("mic"), iconOn: iconValue("mic-off"), colorOn: "red" },
      about: micAbout(view),
    }),
  },
  {
    id: "ready-talk", icon: "mic", title: "Appuyer pour parler", size: { w: 2, h: 2 },
    build: view => ({
      macro: { kind: "mute", mode: "hold", invert: true, label: "Parler", channels: [strip(micOf(view))], icon: iconValue("mic"), color: "green" },
      about: micAbout(view),
    }),
  },
  {
    id: "ready-silence", icon: "mute", title: "Couper le son", size: { w: 2, h: 2 },
    build: view => ({
      macro: { kind: "mute", mode: "toggle", label: "Silence", channels: mainOutput(view), icon: iconValue("volume"), iconOn: iconValue("mute"), colorOn: "red" },
      about: outputAbout(view),
    }),
  },
  {
    id: "ready-louder", icon: "plus", title: "Volume +", size: { w: 2, h: 2 },
    build: view => ({ macro: { kind: "step", step: VOLUME_STEP_DB, label: "Volume +", channels: mainOutput(view), icon: iconValue("volume") }, about: outputAbout(view) }),
  },
  {
    id: "ready-quieter", icon: "chevron-down", title: "Volume −", size: { w: 2, h: 2 },
    build: view => ({ macro: { kind: "step", step: -VOLUME_STEP_DB, label: "Volume −", channels: mainOutput(view), icon: iconValue("volume-low") }, about: outputAbout(view) }),
  },
  { id: "ready-play", icon: "play-pause", title: "Lecture / pause", size: { w: 2, h: 2 }, build: () => ({ macro: { kind: "media", media: "playPause", label: "Lecture" } }) },
  { id: "ready-previous", icon: "skip-back", title: "Piste précédente", size: { w: 2, h: 2 }, build: () => ({ macro: { kind: "media", media: "previous", label: "Précédent" } }) },
  { id: "ready-next", icon: "skip-forward", title: "Piste suivante", size: { w: 2, h: 2 }, build: () => ({ macro: { kind: "media", media: "next", label: "Suivant" } }) },
];
