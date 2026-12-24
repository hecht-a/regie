import { useState, type FormEvent } from "react";
import { post } from "../../api";
import { useStore } from "../../store";
import { notify, report, showToast } from "../../ui";

const SCENE_NAME_MAX = 24;

// Rubrique « Scènes » : remplacer ou supprimer une scène, enregistrer l'état actuel.
export function ScenesPanel() {
  const scenes = useStore(state => state.server?.scenes) ?? [];
  const [name, setName] = useState("");

  const saveNew = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    post("/api/scenes/save", { name: trimmed }).then(() => {
      setName("");
      showToast(`Scène « ${trimmed} » enregistrée`);
    }).catch(report);
  };

  return (
    <>
      <p className="settings-hint">Une scène retient les gains, les mutes et les envois de toutes les voies. Dans la barre du haut, un premier appui l'arme, un second la rappelle.</p>
      <ul id="settings-scenes" className="settings-scenes">
        {scenes.map(scene => (
          <li key={scene}>
            <span>{scene}</span>
            <button
              type="button"
              data-action="save"
              onClick={() => { post("/api/scenes/save", { name: scene }).then(notify(`Scène « ${scene} » remplacée par l'état actuel`)).catch(report); }}
            >
              Remplacer
            </button>
            <button
              type="button"
              data-action="delete"
              onClick={() => { post("/api/scenes/delete", { name: scene }).then(notify(`Scène « ${scene} » supprimée`)).catch(report); }}
            >
              Supprimer
            </button>
          </li>
        ))}
      </ul>
      <p id="settings-scenes-empty" className="settings-empty" hidden={scenes.length > 0}>Aucune scène pour l'instant. Règle ton mixeur, puis enregistre-le sous un nom.</p>
      <form id="scene-form" className="scene-form" onSubmit={saveNew}>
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
        <button type="submit">Enregistrer l'état actuel</button>
      </form>
    </>
  );
}
