import { Fragment } from "react";
import { classes } from "../lib/format";
import { useStore } from "../store";
import type { Macro } from "../types";
import { MacroButton } from "./MacroButton";

// Les boutons sans groupe d'abord, puis chaque groupe dans l'ordre où il apparaît.
function groupMacros(macros: Macro[]) {
  const groups = new Map<string, Macro[]>([["", []]]);
  for (const macro of macros) {
    const name = macro.group ?? "";
    groups.set(name, [...(groups.get(name) ?? []), macro]);
  }
  return [...groups];
}

// Colonne des boutons macro (ou pavé plein écran, selon la vue).
export function MacroPanel() {
  const macros = useStore(state => state.server?.macros) ?? [];
  const active = useStore(state => state.tab === "macros");
  return (
    <div id="macros" className={classes("bank", !active && "is-inactive", macros.length === 0 && "is-empty")} role="tabpanel" aria-labelledby="tab-macros">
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
