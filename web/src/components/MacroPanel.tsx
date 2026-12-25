import { Fragment } from "react";
import { useConsoleLayout } from "../hooks/useMediaQuery";
import { classes } from "../lib/format";
import { pageOf } from "../lib/macroGrid";
import { useStore } from "../store";
import type { Macro } from "../types";
import { MacroButton } from "./MacroButton";
import { MacroGrid } from "./MacroGrid";

// Page par page, les boutons sans groupe d'abord, puis chaque groupe dans l'ordre où il
// apparaît. Un bouton masqué ne sert qu'à l'appui long d'un autre : il n'est pas listé.
function groupMacros(macros: Macro[], pages: readonly string[]) {
  const groups = new Map<string, { page: string; name: string; members: Macro[] }>();
  for (const page of pages.length > 0 ? pages : [""]) groups.set(`${page}\n`, { page, name: "", members: [] });
  for (const macro of macros) {
    if (macro.hidden) continue;
    const [page, name] = [pageOf(macro, pages), macro.group ?? ""];
    const key = `${page}\n${name}`;
    const group = groups.get(key) ?? { page, name, members: [] };
    group.members.push(macro);
    groups.set(key, group);
  }
  // Les groupes d'une même page se suivent, dans l'ordre des pages.
  return [...groups.values()].sort((a, b) => pages.indexOf(a.page) - pages.indexOf(b.page));
}

const NO_MACROS: Macro[] = [];
const NO_PAGES: string[] = [];

// Colonne des boutons macro, rangés par groupe ; en vue pavé, sur un écran assez large,
// ils passent en plein écran sur une grille libre.
export function MacroPanel() {
  const macros = useStore(state => state.server?.macros) ?? NO_MACROS;
  const pages = useStore(state => state.server?.macroPages) ?? NO_PAGES;
  const active = useStore(state => state.tab === "macros");
  const pad = useStore(state => state.screen === "pad");
  const wide = useConsoleLayout();
  const className = classes("bank", !active && "is-inactive", macros.length === 0 && "is-empty");
  if (pad && wide) {
    return (
      <div id="macros" className={className} role="tabpanel" aria-labelledby="tab-macros">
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
                : <MacroButton key={macro.id} macro={macro} />))}
            </Fragment>
          ))}
        </div>
      </section>
    </div>
  );
}
