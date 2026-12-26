import { SHORTCUT_COUNT } from "../store";
import type { Macro, MacroKind } from "../types";

// Boutons du bandeau : trois boutons du pavé, gardés sous la main sur toutes les pages.

// Ce qui ne tient pas dans le bandeau : un titre, une case en direct, un curseur, une tuile de voie, un dossier.
const TOO_BIG: readonly MacroKind[] = ["label", "value", "fader", "strip", "folder"];

export const canBeShortcut = (macro: Macro) => !TOO_BIG.includes(macro.kind ?? "");

// Les boutons à montrer : ceux choisis sur cet appareil, sinon les premiers du pavé. Un
// bouton supprimé depuis, ou en sommeil, laisse sa place vide.
export function shortcutMacros(macros: readonly Macro[], chosen: readonly number[] | null): Macro[] {
  const eligible = macros.filter(canBeShortcut);
  const picked = chosen === null
    ? eligible.slice(0, SHORTCUT_COUNT)
    : chosen.flatMap(id => eligible.find(macro => macro.id === id) ?? []);
  return picked.filter(macro => !macro.dormant);
}

// Les numéros retenus une fois un bouton ajouté ou retiré. Partir des boutons montrés par
// défaut évite qu'un premier choix ne vide le bandeau.
export function toggledShortcuts(macros: readonly Macro[], chosen: readonly number[] | null, id: number): number[] {
  const current = chosen ?? macros.filter(canBeShortcut).slice(0, SHORTCUT_COUNT).map(macro => macro.id);
  return current.includes(id) ? current.filter(other => other !== id) : [...current, id];
}
