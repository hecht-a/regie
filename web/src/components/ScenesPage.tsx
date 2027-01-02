import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { useSecondTap } from "../hooks/useSecondTap";
import { deleteScene, recallScene, renameScene, replaceScene, saveNewScene, SCENE_NAME_MAX, SCENES_MAX } from "../lib/scenes";
import { useStore } from "../store";
import { closeScenes } from "../ui";
import { Glyph } from "./Glyph";
import { LibraryDevices } from "./LibraryDevices";
import { LibraryPresets } from "./LibraryPresets";
import { Surface } from "./Surface";

// Page des scènes, sur tablette : une carte par scène, d'où on la rappelle, la remplace par
// l'état actuel, la renomme ou la supprime ; et une carte pour en enregistrer une nouvelle.
// Remplacer et supprimer effacent un réglage : ils demandent un second appui.

function SceneCard({ name, active }: { name: string; active: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);   // nul : pas de renommage en cours
  const [replacing, confirmReplace] = useSecondTap();
  const [deleting, confirmDelete] = useSecondTap();

  const rename = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const wanted = (draft ?? "").trim();
    if (!wanted || wanted === name) {
      setDraft(null);
      return;
    }
    void renameScene(name, wanted).then(done => { if (done) setDraft(null); });
  };

  return (
    <li className="scene-card" data-scene={name} data-active={active}>
      <div className="scene-card-head">
        <span className="scene-card-icon"><Glyph name="layers" outline={!active} /></span>
        {active && <span className="scene-card-badge"><Glyph name="check" />Scène active</span>}
      </div>
      {draft === null ? <h3>{name}</h3> : (
        <form className="scene-rename" onSubmit={rename}>
          <input
            type="text"
            maxLength={SCENE_NAME_MAX}
            aria-label={`Nouveau nom de ${name}`}
            autoComplete="off"
            autoFocus
            required
            value={draft}
            onChange={event => setDraft(event.target.value)}
          />
          <button type="submit" className="primary">OK</button>
          <button type="button" onClick={() => setDraft(null)}>Annuler</button>
        </form>
      )}
      <button type="button" className="scene-recall" data-action="recall" onClick={() => { void recallScene(name); }}>
        {active ? "Rappeler à nouveau" : "Rappeler"}
      </button>
      <div className="scene-card-actions">
        <button type="button" data-action="save" data-armed={replacing} onClick={() => { if (confirmReplace()) void replaceScene(name); }}>
          {replacing ? "Remplacer ?" : "Enregistrer ici"}
        </button>
        <button type="button" data-action="rename" onClick={() => setDraft(name)}>Renommer</button>
        <button type="button" data-action="delete" data-armed={deleting} aria-label={`Supprimer ${name}`} onClick={() => { if (confirmDelete()) void deleteScene(name); }}>
          {deleting ? "Supprimer ?" : <Glyph name="trash" outline />}
        </button>
      </div>
    </li>
  );
}

function NewSceneCard() {
  const [name, setName] = useState("");
  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const wanted = name.trim();
    if (wanted) void saveNewScene(wanted).then(done => { if (done) setName(""); });
  };
  return (
    <li className="scene-card scene-card-new">
      <span className="scene-card-icon"><Glyph name="plus" /></span>
      <h3>Nouvelle scène</h3>
      <p>Enregistre l'état actuel de la console.</p>
      <form id="scene-form" className="scene-form" onSubmit={save}>
        <input
          id="scene-name"
          type="text"
          maxLength={SCENE_NAME_MAX}
          placeholder="Nom de la scène"
          aria-label="Nom de la scène"
          autoComplete="off"
          required
          value={name}
          onChange={event => setName(event.target.value)}
        />
        <button type="submit" className="primary">Enregistrer</button>
      </form>
    </li>
  );
}

const NO_SCENES: string[] = [];

function ScenesView() {
  const scenes = useStore(state => state.server?.scenes) ?? NO_SCENES;
  const active = useStore(state => state.server?.activeScene);
  return (
    <>
      <header className="page-caption">
        <h2 id="scenes-title" className="group-caption">Scènes enregistrées</h2>
        <p>Une scène retient les gains, les mutes et les envois de toutes les voies.</p>
      </header>
      <ul id="scene-cards" className="scene-cards">
        {scenes.map(scene => <SceneCard key={scene} name={scene} active={scene === active} />)}
        {scenes.length < SCENES_MAX && <NewSceneCard />}
      </ul>
      {scenes.length === 0 && <p id="scenes-empty" className="sheet-hint">Aucune scène pour l'instant. Règle ta console, puis enregistre-la sous un nom.</p>}
      {scenes.length >= SCENES_MAX && <p className="sheet-hint">{SCENES_MAX} scènes au plus : supprimes-en une pour en enregistrer une autre.</p>}
    </>
  );
}

// La bibliothèque : ce qu'on a enregistré ou branché, en trois volets choisis dans la barre du haut.
export function ScenesPage() {
  const open = useStore(state => state.scenes);
  const view = useStore(state => state.library);
  const top = useRef<HTMLDivElement>(null);
  // Un volet s'ouvre par son début, pas là où le précédent avait défilé.
  // Seule la page défile : scrollIntoView ferait aussi remonter le document entier, que
  // l'iPad laisse glisser sous l'appli (l'écran monte, un vide apparaît en bas).
  useLayoutEffect(() => {
    top.current?.closest(".sheet")?.scrollTo({ top: 0 });
  }, [view]);
  return (
    <Surface id="scenes-page" className="sheet scenes-page" labelledBy="scenes-title" open={open} onClose={closeScenes} wide="page">
      <div ref={top} className="library-view" data-library={view}>
        {view === "scenes" && <ScenesView />}
        {view === "presets" && <LibraryPresets />}
        {view === "devices" && <LibraryDevices />}
      </div>
    </Surface>
  );
}
