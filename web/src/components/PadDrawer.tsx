import { useEffect, useRef, useState, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { getJSON, post } from "../api";
import { newCellSize } from "../lib/macroGrid";
import { LIVING_TILES, READY_BUTTONS, type Prefab } from "../lib/presets";
import { getState, useStore, type MacroPreset } from "../store";
import type { AppSound, LiveValue, MacroCell, MacroKind } from "../types";
import { editMacro, notify, report, showToast } from "../ui";
import { Segmented } from "./Controls";
import { Glyph } from "./Glyph";

// Tiroir « Ajouter » du pavé, pendant le rangement : ce qu'on peut y poser, rangé par
// famille, sous deux onglets : ce qui est prêt à poser, et ce qui se règle d'abord. Une tuile se touche, et va à la première place libre de la page ouverte, ou se
// glisse sur la grille, à la place voulue. Ce qui n'a rien à régler (une scène, la charge
// du PC) est posé tel quel, comme les tuiles vivantes et les boutons préfaits, qui devinent
// leurs voies ; le reste ouvre l'éditeur sur ses réglages, l'action déjà choisie.

const LABEL_MAX = 24;         // comme dans l'éditeur de bouton
const DRAG_THRESHOLD_PX = 8;  // en deçà, c'est un appui

// Une case posée telle quelle : le serveur complète le reste.
interface Ready {
  kind: MacroKind;
  label: string;
  value?: LiveValue;
  scene?: string;
  sound?: string;
}

interface Entry {
  id: string;
  icon: string;
  title: string;
  preset?: MacroPreset;   // à régler dans l'éditeur
  ready?: Ready;          // à poser d'un appui
  prefab?: Prefab;        // à poser d'un appui, à sa taille, déjà réglé d'après le mixeur
}

// Où tomberait une tuile glissée sur la grille : la case visée, et si elle est libre.
export interface DropSpot {
  cell: MacroCell;
  free: boolean;
}
export type Size = Pick<MacroCell, "w" | "h">;

const CHANNEL_ENTRIES: Entry[] = [
  { id: "strip", icon: "fader", title: "Fader", preset: { action: "strip" } },
  { id: "fader", icon: "sliders", title: "Curseur", preset: { action: "fader" } },
  { id: "mute", icon: "mic-off", title: "Couper", preset: { action: "mute" } },
  { id: "gain", icon: "volume", title: "Niveau fixe", preset: { action: "gain" } },
  { id: "step-up", icon: "plus", title: "Un cran de plus", preset: { action: "step", stepWay: "up" } },
  { id: "step-down", icon: "chevron-down", title: "Un cran de moins", preset: { action: "step", stepWay: "down" } },
];
const LIVE_ENTRIES: Entry[] = [
  { id: "playing", icon: "music", title: "Morceau en cours", ready: { kind: "value", value: "playing", label: "Morceau en cours" } },
  { id: "level", icon: "meter", title: "Niveau d'une voie", preset: { action: "value", value: "level" } },
  { id: "system", icon: "monitor", title: "Charge du PC", ready: { kind: "value", value: "system", label: "Charge du PC" } },
];
const BUTTON_ENTRIES: Entry[] = [
  { id: "cough", icon: "mic-off", title: "Tousser", preset: { action: "mute", muteStyle: "cough" } },
  { id: "media", icon: "play-pause", title: "Touche multimédia", preset: { action: "media" } },
  { id: "app", icon: "laptop", title: "Application du PC", preset: { action: "app" } },
  { id: "route", icon: "link", title: "Ouvrir un lien", preset: { action: "route" } },
  { id: "light", icon: "bulb", title: "Lumière", preset: { action: "light" } },
  { id: "glow", icon: "lamp", title: "Scène de lumières", preset: { action: "glow" } },
  { id: "macrobuttons", icon: "keyboard", title: "MacroButtons", preset: { action: "" } },
  { id: "rest", icon: "moon", title: "Écran de repos", ready: { kind: "rest", label: "Écran de repos" } },
  { id: "folder", icon: "folder", title: "Dossier", preset: { action: "folder" } },
  { id: "label", icon: "title", title: "Titre de zone", preset: { action: "label" } },
];

const NO_SCENES: string[] = [];

type Tab = "ready" | "custom";
const TABS: readonly (readonly [id: Tab, caption: string, hint: string])[] = [
  ["ready", "Prêts à poser", "Déjà réglés : touche pour poser à la première place libre, ou glisse sur la grille."],
  ["custom", "À régler", "Touche ou glisse sur la grille : la plupart ouvrent l'éditeur sur leurs réglages."],
];
const TAB_OPTIONS = TABS.map(([id, caption]) => [id, caption] as const);
let lastTab: Tab = "ready";   // le tiroir se rouvre sur l'onglet où on l'a laissé

const prefabEntry = (prefab: Prefab): Entry => ({ id: prefab.id, icon: prefab.icon, title: prefab.title, prefab });
const TILE_ENTRIES = LIVING_TILES.map(prefabEntry);
const READY_ENTRIES = READY_BUTTONS.map(prefabEntry);

const sizeOf = ({ preset, ready, prefab }: Entry) => prefab?.size ?? newCellSize(preset?.action ?? ready?.kind ?? "");

interface RowsProps {
  page: string;
  onClose: () => void;
  // Ce que la grille dit d'un point de l'écran, pour une tuile de cette taille ; null hors de la grille.
  spotAt: (x: number, y: number, size: Size) => DropSpot | null;
  // La première place libre de la page pour une tuile de cette taille ; null si la grille est pleine.
  freeSpot: (size: Size) => MacroCell | null;
  // La case que la grille doit montrer pendant le glissé ; null quand il n'y en a pas.
  onSpot: (spot: DropSpot | null) => void;
}

// Une tuile du tiroir. Le glissé suit le doigt avec sa propre étiquette ; la tuile reste à sa place.
function Chip({ entry, page, onClose, spotAt, freeSpot, onSpot }: RowsProps & { entry: Entry }) {
  const start = useRef<{ x: number; y: number } | null>(null);
  const dragged = useRef(false);   // le doigt vient de glisser : l'appui qui suit n'en est pas un
  const [ghost, setGhost] = useState<{ x: number; y: number; spot: DropSpot | null } | null>(null);

  // `cell` : la place choisie en glissant ; sans elle, la première place libre.
  const add = (cell?: MacroCell) => {
    const { preset, ready, prefab } = entry;
    if (prefab) {
      // Un préfait naît à sa taille : sans place choisie, à la première où il tient.
      const { macro, about } = prefab.build(getState().view);
      const place = cell ?? freeSpot(prefab.size);
      const told = about ? `« ${macro.label} » posé, réglé sur ${about}. Touche-le pour changer.` : `« ${macro.label} » posé sur le pavé`;
      post("/api/macros/save", { ...macro, page, ...(place && { cell: place }) }).then(notify(told)).catch(report);
    } else if (preset) {
      // L'éditeur prend la suite, le tiroir se referme.
      onClose();
      editMacro(null, "pad", preset, cell);
    } else if (ready) {
      post("/api/macros/save", { ...ready, page, ...(cell && { cell }) }).then(notify(`« ${ready.label} » posé sur le pavé`)).catch(report);
    }
  };
  const stop = () => {
    start.current = null;
    setGhost(null);
    onSpot(null);
  };
  const move = (event: PointerEvent<HTMLButtonElement>) => {
    const from = start.current;
    if (!from) return;
    if (!ghost && Math.hypot(event.clientX - from.x, event.clientY - from.y) < DRAG_THRESHOLD_PX) return;
    dragged.current = true;
    const spot = spotAt(event.clientX, event.clientY, sizeOf(entry));
    setGhost({ x: event.clientX, y: event.clientY, spot });
    onSpot(spot);
  };
  const release = () => {
    const spot = ghost?.spot;
    const dropping = ghost !== null;
    stop();
    if (!dropping) return;
    if (spot?.free) add(spot.cell);
    else if (spot) showToast("Cette place est déjà prise", "error");
  };
  return (
    <button
      type="button"
      className="pad-drawer-chip"
      data-add={entry.id}
      data-dragging={ghost !== null || undefined}
      onPointerDown={event => {
        dragged.current = false;
        start.current = { x: event.clientX, y: event.clientY };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={move}
      onPointerUp={release}
      onPointerCancel={stop}
      onClick={() => { if (!dragged.current) add(); }}
    >
      <Glyph name={entry.icon} />
      {entry.title}
      {/* L'étiquette qui suit le doigt vit hors du tiroir : elle passe au-dessus de la grille. */}
      {ghost && createPortal(
        <span className="pad-drawer-ghost" data-free={ghost.spot ? ghost.spot.free : undefined} style={{ left: ghost.x, top: ghost.y }} aria-hidden="true">
          <Glyph name={entry.icon} />
          {entry.title}
        </span>,
        document.body,
      )}
    </button>
  );
}

function Row({ caption, entries, ...rest }: RowsProps & { caption: string; entries: Entry[] }) {
  if (entries.length === 0) return null;
  return (
    <>
      <h4>{caption}</h4>
      <div className="pad-drawer-row">
        {entries.map(entry => <Chip key={entry.id} entry={entry} {...rest} />)}
      </div>
    </>
  );
}

export function PadDrawer(props: RowsProps) {
  const { onClose } = props;
  const scenes = useStore(state => state.server?.scenes) ?? NO_SCENES;
  // Les applications qui jouent du son sur le PC en ce moment : chacune peut avoir son curseur de volume.
  const [apps, setApps] = useState<AppSound[]>([]);
  const [tab, setTab] = useState<Tab>(lastTab);
  const chooseTab = (chosen: Tab) => {
    lastTab = chosen;
    setTab(chosen);
  };
  useEffect(() => {
    getJSON<{ apps: AppSound[] }>("/api/appvolumes").then(({ apps: found }) => setApps(found)).catch(() => setApps([]));
  }, []);

  const sceneEntries = scenes.map<Entry>(scene => ({ id: `scene:${scene}`, icon: "layers", title: scene, ready: { kind: "scene", scene, label: scene.slice(0, LABEL_MAX) } }));
  const appEntries = apps.map<Entry>(app => ({ id: `sound:${app.id}`, icon: "volume", title: app.name, ready: { kind: "fader", sound: app.id, label: app.name.slice(0, LABEL_MAX) } }));
  return (
    <aside id="pad-drawer" className="pad-drawer" aria-label="Ajouter au pavé">
      <header>
        <h3>Ajouter</h3>
        <Segmented id="pad-drawer-tabs" label="Ce que le tiroir propose" value={tab} options={TAB_OPTIONS} onChange={chooseTab} accent />
        <p>{TABS.find(([id]) => id === tab)?.[2]}</p>
        <button type="button" id="pad-add-blank" onClick={() => { onClose(); editMacro(null, "pad"); }}>Autre bouton…</button>
        <button type="button" id="pad-drawer-close" className="icon-button" aria-label="Refermer le tiroir" onClick={onClose}><Glyph name="chevron-down" /></button>
      </header>
      <div className="pad-drawer-rows">
        {tab === "ready" ? (
          <>
            <Row caption="Tuiles vivantes" entries={TILE_ENTRIES} {...props} />
            <Row caption="Boutons préfaits" entries={READY_ENTRIES} {...props} />
            <Row caption="Scènes" entries={sceneEntries} {...props} />
            <Row caption="Applications" entries={appEntries} {...props} />
          </>
        ) : (
          <>
            <Row caption="Voies" entries={CHANNEL_ENTRIES} {...props} />
            <Row caption="Cases en direct" entries={LIVE_ENTRIES} {...props} />
            <Row caption="Boutons" entries={BUTTON_ENTRIES} {...props} />
          </>
        )}
      </div>
    </aside>
  );
}
