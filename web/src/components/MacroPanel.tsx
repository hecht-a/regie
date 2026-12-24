import { Fragment } from "react";
import { useConsoleLayout } from "../hooks/useMediaQuery";
import { classes } from "../lib/format";
import { useStore } from "../store";
import type { Macro } from "../types";
import { MacroButton } from "./MacroButton";
import { MacroGrid } from "./MacroGrid";

// Les boutons sans groupe d'abord, puis chaque groupe dans l'ordre où il apparaît.
function groupMacros(macros: Macro[]) {
  const groups = new Map<string, Macro[]>([["", []]]);
  for (const macro of macros) {
    const name = macro.group ?? "";
    groups.set(name, [...(groups.get(name) ?? []), macro]);
  }
  return [...groups];
}

const NO_MACROS: Macro[] = [];

// Colonne des boutons macro, rangés par groupe ; en vue pavé, sur un écran assez large,
// ils passent en plein écran sur une grille libre.
export function MacroPanel() {
  const macros = useStore(state => state.server?.macros) ?? NO_MACROS;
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
          {groupMacros(macros).map(([name, members]) => (
            <Fragment key={name}>
              {name && <h3 className="macro-group">{name}</h3>}
              {members.map(macro => <MacroButton key={macro.id} macro={macro} />)}
            </Fragment>
          ))}
        </div>
      </section>
    </div>
  );
}
