import { post } from "../api";
import { notify, report, showToast } from "../ui";

// Scènes : les mêmes actions depuis la page de la tablette et depuis les réglages du
// téléphone. Les limites sont celles du serveur (maxScenes et maxSceneNameLen, config.go).
export const SCENE_NAME_MAX = 24;
export const SCENES_MAX = 12;

export const recallScene = (name: string) => post("/api/scenes/apply", { name }).then(notify(`Scène « ${name} » rappelée`)).catch(report);
export const replaceScene = (name: string) => post("/api/scenes/save", { name }).then(notify(`Scène « ${name} » remplacée par l'état actuel`)).catch(report);
export const deleteScene = (name: string) => post("/api/scenes/delete", { name }).then(notify(`Scène « ${name} » supprimée`)).catch(report);

// Rend vrai si la scène a bien été enregistrée ou renommée : le champ de saisie se vide alors.
export function saveNewScene(name: string): Promise<boolean> {
  return post("/api/scenes/save", { name }).then(() => {
    showToast(`Scène « ${name} » enregistrée`);
    return true;
  }).catch((error: unknown) => {
    report(error);
    return false;
  });
}

export function renameScene(name: string, to: string): Promise<boolean> {
  return post("/api/scenes/rename", { name, to }).then(() => {
    showToast(`Scène « ${name} » renommée « ${to} »`);
    return true;
  }).catch((error: unknown) => {
    report(error);
    return false;
  });
}
