import { Fragment } from "react";
import { useConsoleLayout } from "../hooks/useMediaQuery";
import { classes } from "../lib/format";
import { folderItems, placedMacros } from "../lib/folders";
import { pageOf } from "../lib/macroGrid";
import { useStore } from "../store";
import type { Macro } from "../types";
import { MacroButton } from "./MacroButton";
import { MacroGrid } from "./MacroGrid";

// Page par page, les boutons sans groupe d'abord, puis chaque groupe dans l'ordre où il
// apparaît. Un bouton masqué, rangé dans un dossier ou en sommeil n'est pas listé.
function groupMacros(macros: Macro[], pages: readonly string[]) {
  const groups = new Map<string, { page: string; name: string; members: Macro[] }>();
  for (const page of pages.length > 0 ? pages : [""]) groups.set(`${page}\n`, { page, name: "", members: [] });
  for (const macro of placedMacros(macros)) {
    const [page, name] = [pageOf(macro, pages), macro.group ?? ""];
    const key = `${page}\n${name}`;
    const group = groups.get(key) ?? { page, name, members: [] };
    group.members.push(macro);
    groups.set(key, group);
  }
  // Les groupes d'une même page se suivent, dans l'ordre des pages.
  return [...groups.values()].sort((a, b) => pages.indexOf(a.page) - pages.indexOf(b.page));
}

// Dans la liste, les boutons d'un dossier ouvert : une bande sur toute la largeur, sous le
// dossier, qui pousse la suite.
function FolderBand({ folder, macros }: { folder: Macro; macros: Macro[] }) {
  const items = folderItems(folder, macros);
  if (items.length === 0) return null;
  return (
    <div className="folder-band folder-inline" role="group" aria-label={`Dossier ${folder.label}`}>
      {items.map(item => <MacroButton key={item.id} macro={item} />)}
    </div>
  );
}

const NO_MACROS: Macro[] = [];
const NO_PAGES: string[] = [];

// Colonne des boutons macro, rangés par groupe ; en vue pavé, sur un écran assez large,
// ils passent en plein écran sur une grille libre.
export function MacroPanel() {
  const macros = useStore(state => state.server?.macros) ?? NO_MACROS;
  const pages = useStore(state => state.server?.macroPages) ?? NO_PAGES;
  const openFolders = useStore(state => state.openFolders);
  const active = useStore(state => state.tab === "macros");
  const pad = useStore(state => state.screen === "pad");
  const wide = useConsoleLayout();
  const className = classes("bank", !active && "is-inactive", macros.length === 0 && "is-empty");
  if (pad && wide) {
    // Le pavé vide reste affiché : c'est de là qu'on crée le premier bouton.
    return (
      <div id="macros" className={classes("bank", !active && "is-inactive")} role="tabpanel" aria-labelledby="tab-macros">
        <MacroGrid macros={macros} />
      </div>
    );
  }
  return (
    <div id="macros" className={className} role="tabpanel" aria-labelledby="tab-macros">
      <section className="group">
        <h2 className="group-caption">Macros</h2>
        <div id="macro-list" className="macro-list">
          {groupMacros(macros, pages).map(({ page, name, members }) => (
            <Fragment key={`${page}\n${name}`}>
              {/* Le nom de la page coiffe ses boutons sans groupe ; un groupe porte le sien. */}
              {name === "" && page && members.length > 0 && <h3 className="macro-group" data-page={page}>{page}</h3>}
              {name && <h3 className="macro-group">{name}</h3>}
              {members.map(macro => (macro.kind === "label"
                ? <h3 key={macro.id} className="macro-group" data-title="true">{macro.label}</h3>
                : (
                  <Fragment key={macro.id}>
                    <MacroButton macro={macro} />
                    {macro.kind === "folder" && openFolders.includes(macro.id) && <FolderBand folder={macro} macros={macros} />}
                  </Fragment>
                )))}
            </Fragment>
          ))}
        </div>
      </section>
    </div>
  );
}
