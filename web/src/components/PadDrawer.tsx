import { useEffect, useRef, useState, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { getJSON, post } from "../api";
import { newCellSize } from "../lib/macroGrid";
import { useStore, type MacroPreset } from "../store";
import type { AppSound, LiveValue, MacroCell, MacroKind } from "../types";
import { editMacro, notify, report, showToast } from "../ui";
import { Glyph } from "./Glyph";

// Tiroir « Ajouter » du pavé, pendant le rangement : ce qu'on peut y poser, rangé par
// famille. Une tuile se touche, et va à la première place libre de la page ouverte, ou se
// glisse sur la grille, à la place voulue. Ce qui n'a rien à régler (une scène, la charge
// du PC) est posé tel quel ; le reste ouvre l'éditeur sur ses réglages, l'action déjà choisie.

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
  { id: "macrobuttons", icon: "keyboard", title: "MacroButtons", preset: { action: "" } },
  { id: "rest", icon: "moon", title: "Écran de repos", ready: { kind: "rest", label: "Écran de repos" } },
  { id: "folder", icon: "folder", title: "Dossier", preset: { action: "folder" } },
  { id: "label", icon: "title", title: "Titre de zone", preset: { action: "label" } },
];

const NO_SCENES: string[] = [];

const sizeOf = ({ preset, ready }: Entry) => newCellSize(preset?.action ?? ready?.kind ?? "");

interface RowsProps {
  page: string;
  onClose: () => void;
  // Ce que la grille dit d'un point de l'écran, pour une tuile de cette taille ; null hors de la grille.
  spotAt: (x: number, y: number, size: Size) => DropSpot | null;
  // La case que la grille doit montrer pendant le glissé ; null quand il n'y en a pas.
  onSpot: (spot: DropSpot | null) => void;
}

// Une tuile du tiroir. Le glissé suit le doigt avec sa propre étiquette ; la tuile reste à sa place.
function Chip({ entry, page, onClose, spotAt, onSpot }: RowsProps & { entry: Entry }) {
  const start = useRef<{ x: number; y: number } | null>(null);
  const dragged = useRef(false);   // le doigt vient de glisser : l'appui qui suit n'en est pas un
  const [ghost, setGhost] = useState<{ x: number; y: number; spot: DropSpot | null } | null>(null);

  // `cell` : la place choisie en glissant ; sans elle, la première place libre.
  const add = (cell?: MacroCell) => {
    const { preset, ready } = entry;
    if (preset) {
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
  useEffect(() => {
    getJSON<{ apps: AppSound[] }>("/api/appvolumes").then(({ apps: found }) => setApps(found)).catch(() => setApps([]));
  }, []);

  const sceneEntries = scenes.map<Entry>(scene => ({ id: `scene:${scene}`, icon: "layers", title: scene, ready: { kind: "scene", scene, label: scene.slice(0, LABEL_MAX) } }));
  const appEntries = apps.map<Entry>(app => ({ id: `sound:${app.id}`, icon: "volume", title: app.name, ready: { kind: "fader", sound: app.id, label: app.name.slice(0, LABEL_MAX) } }));
  return (
    <aside id="pad-drawer" className="pad-drawer" aria-label="Ajouter au pavé">
      <header>
        <h3>Ajouter</h3>
        <p>Glisse une tuile sur la grille, ou touche-la pour la poser à la première place libre.</p>
        <button type="button" id="pad-add-blank" onClick={() => { onClose(); editMacro(null, "pad"); }}>Autre bouton…</button>
        <button type="button" id="pad-drawer-close" className="icon-button" aria-label="Refermer le tiroir" onClick={onClose}><Glyph name="chevron-down" /></button>
      </header>
      <div className="pad-drawer-rows">
        <Row caption="Voies" entries={CHANNEL_ENTRIES} {...props} />
        <Row caption="Cases en direct" entries={LIVE_ENTRIES} {...props} />
        <Row caption="Boutons" entries={BUTTON_ENTRIES} {...props} />
        <Row caption="Scènes" entries={sceneEntries} {...props} />
        <Row caption="Applications" entries={appEntries} {...props} />
      </div>
    </aside>
  );
}
