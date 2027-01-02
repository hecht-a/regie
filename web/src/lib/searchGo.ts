import { currentPage, getState, isSideTab } from "../store";
import { editMacro, openApps, openScenes, openSettings, openSheet, setPadPage, showScreen, toggleFolder } from "../ui";
import { foldersOf } from "./folders";
import { pageOf } from "./macroGrid";
import { pointAt } from "./motion";
import type { SearchTarget } from "./search";
import { glide } from "./transition";

// Où mène chaque résultat de la recherche. Rien n'est déclenché : on arrive devant la chose,
// cerclée un instant, et c'est le doigt qui décide ensuite.

const cell = (id: number) => () => document.querySelector(`#macro-list .macro-cell[data-id="${id}"]`);

function showMacro(id: number) {
  const { server, openFolders } = getState();
  const macros = server?.macros ?? [];
  const macro = macros.find(other => other.id === id);
  if (!macro) return;
  const folder = foldersOf(macros).get(id);
  glide(() => {
    showScreen("pad");
    setPadPage(pageOf(folder ?? macro, server?.macroPages ?? []));
    // Un bouton masqué ou en sommeil n'a pas de case : son éditeur est le seul endroit où le voir.
    if (macro.hidden || macro.dormant) editMacro(id, "pad");
    else if (folder && !openFolders.includes(folder.id)) toggleFolder(folder.id);
  });
  pointAt(cell(id));
}

export function goTo(target: SearchTarget) {
  switch (target.kind) {
    case "macro":
      showMacro(target.id);
      return;
    case "channel":
      glide(() => {
        showScreen("console");
        openSheet(target.bank, target.index);
      });
      pointAt(() => document.querySelector(`#${target.bank} .channel[data-index="${target.index}"]`));
      return;
    case "preset":
      glide(() => openScenes("presets"));
      pointAt(() => document.querySelector(`#scenes-page [data-preset-card="${CSS.escape(target.name)}"][data-bank="${target.bank}"]`));
      return;
    case "device":
      glide(() => openScenes("devices"));
      pointAt(() => document.querySelector(`#scenes-page [data-device-card="${target.bank}-${target.index}"]`));
      return;
    case "scene":
      glide(() => openScenes("scenes"));
      pointAt(() => document.querySelector(`#scenes-page .scene-card[data-scene="${CSS.escape(target.name)}"]`));
      return;
    case "page":
      glide(() => {
        if (target.page === "apps") openApps();
        else if (target.page === "scenes") openScenes(target.library);
        else showScreen(target.page);
        if (target.padPage) setPadPage(target.padPage);
      });
      return;
    case "setting": {
      // L'apparence et les voies affichées s'ouvrent à côté de la page ; le reste est une page.
      if (target.tab === "channels" && currentPage(getState()) !== "console") glide(() => { showScreen("console"); openSettings("channels"); });
      else if (isSideTab(target.tab)) openSettings(target.tab);
      else glide(() => openSettings(target.tab));
      const { anchor } = target;
      if (anchor) pointAt(() => document.querySelector(`#settings #${anchor}`)?.closest(".switch-line, .field") ?? document.querySelector(`#settings #${anchor}`));
    }
  }
}
