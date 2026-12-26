import { useEffect, useState } from "react";
import { getJSON, post } from "../api";
import { useStore, type MacroPreset } from "../store";
import type { AppSound, LiveValue, MacroKind } from "../types";
import { editMacro, notify, report } from "../ui";
import { Glyph } from "./Glyph";

// Tiroir « Ajouter » du pavé, pendant le rangement : ce qu'on peut y poser, rangé par
// famille. Ce qui n'a rien à régler (une scène, la charge du PC) se pose d'un appui, à la
// première place libre de la page ouverte ; le reste ouvre l'éditeur sur ses réglages,
// l'action déjà choisie.

const LABEL_MAX = 24;   // comme dans l'éditeur de bouton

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

const CHANNEL_ENTRIES: Entry[] = [
  { id: "strip", icon: "fader", title: "Fader", preset: { action: "strip" } },
  { id: "fader", icon: "sliders", title: "Curseur", preset: { action: "fader" } },
  { id: "mute", icon: "mic-off", title: "Couper", preset: { action: "mute" } },
  { id: "gain", icon: "volume", title: "Niveau fixe", preset: { action: "gain" } },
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

// `onClose` : l'éditeur prend la suite, le tiroir se referme ; une case posée d'un appui le laisse ouvert.
function Row({ caption, entries, page, onClose }: { caption: string; entries: Entry[]; page: string; onClose: () => void }) {
  if (entries.length === 0) return null;
  const add = ({ preset, ready }: Entry) => {
    if (preset) {
      onClose();
      editMacro(null, "pad", preset);
      return;
    }
    if (ready) post("/api/macros/save", { ...ready, page }).then(notify(`« ${ready.label} » posé sur le pavé`)).catch(report);
  };
  return (
    <>
      <h4>{caption}</h4>
      <div className="pad-drawer-row">
        {entries.map(entry => (
          <button key={entry.id} type="button" className="pad-drawer-chip" data-add={entry.id} onClick={() => add(entry)}>
            <Glyph name={entry.icon} />
            {entry.title}
          </button>
        ))}
      </div>
    </>
  );
}

export function PadDrawer({ page, onClose }: { page: string; onClose: () => void }) {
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
        <p>Touche une tuile pour la poser à la première place libre, puis glisse-la où tu veux.</p>
        <button type="button" id="pad-add-blank" onClick={() => { onClose(); editMacro(null, "pad"); }}>Autre bouton…</button>
        <button type="button" id="pad-drawer-close" className="icon-button" aria-label="Refermer le tiroir" onClick={onClose}><Glyph name="chevron-down" /></button>
      </header>
      <div className="pad-drawer-rows">
        <Row caption="Voies" entries={CHANNEL_ENTRIES} page={page} onClose={onClose} />
        <Row caption="Cases en direct" entries={LIVE_ENTRIES} page={page} onClose={onClose} />
        <Row caption="Boutons" entries={BUTTON_ENTRIES} page={page} onClose={onClose} />
        <Row caption="Scènes" entries={sceneEntries} page={page} onClose={onClose} />
        <Row caption="Applications" entries={appEntries} page={page} onClose={onClose} />
      </div>
    </aside>
  );
}
