import type { Macro, MacroKind } from "../types";

// Raccourcis du bandeau : quelques boutons du pavé, gardés sous la main sur toutes les
// pages, et repris sur l'écran de repos.

// Ce qui ne tient pas dans le bandeau : un titre, une case en direct, un curseur, une tuile, un dossier.
const TOO_BIG: readonly MacroKind[] = ["label", "value", "fader", "strip", "folder", "mixer", "choice"];

export const canBeShortcut = (macro: Macro) => !TOO_BIG.includes(macro.kind ?? "");

// Les emplacements occupés, dans l'ordre : les boutons choisis sur cet appareil, sinon les
// premiers du pavé. Un bouton supprimé depuis laisse sa place au suivant.
export function shortcutSlots(macros: readonly Macro[], chosen: readonly number[] | null, count: number): Macro[] {
  const eligible = macros.filter(canBeShortcut);
  const picked = chosen === null ? eligible : chosen.flatMap(id => eligible.find(macro => macro.id === id) ?? []);
  return picked.slice(0, count);
}

// Les raccourcis à montrer : un bouton en sommeil garde son emplacement, sans s'afficher.
export const shortcutMacros = (macros: readonly Macro[], chosen: readonly number[] | null, count: number) =>
  shortcutSlots(macros, chosen, count).filter(macro => !macro.dormant);

// Les numéros retenus une fois un bouton ajouté ou retiré. Partir des emplacements occupés
// évite qu'un premier choix ne vide le bandeau.
export function toggledShortcuts(macros: readonly Macro[], chosen: readonly number[] | null, id: number, count: number): number[] {
  const current = shortcutSlots(macros, chosen, count).map(macro => macro.id);
  return current.includes(id) ? current.filter(other => other !== id) : [...current, id];
}

// Les numéros retenus une fois un bouton déposé sur un emplacement. Sur un emplacement
// vide, il va au bout ; sur un emplacement pris, il le remplace, ou échange sa place avec
// lui s'il était déjà dans le bandeau.
export function placedShortcut(current: readonly number[], id: number, slot: number): number[] {
  const next = [...current];
  const from = next.indexOf(id);
  if (slot >= next.length) {
    if (from >= 0) next.splice(from, 1);
    return [...next, id];
  }
  if (from >= 0) next[from] = next[slot];
  next[slot] = id;
  return next;
}

const SLOT_REACH_PX = 24;   // marge, de part et d'autre des emplacements, où un dépôt compte encore

// L'emplacement de raccourci le plus proche d'un point de l'écran ; null quand le doigt
// n'est pas sur le bandeau, à hauteur des raccourcis.
export function shortcutSlotAt(x: number, y: number): number | null {
  const band = document.getElementById("player-strip")?.getBoundingClientRect();
  const group = document.getElementById("shortcuts");
  const area = group?.getBoundingClientRect();
  if (!band || !group || !area) return null;
  if (y < band.top || y > band.bottom || x < area.left - SLOT_REACH_PX || x > area.right + SLOT_REACH_PX) return null;
  let nearest: number | null = null;
  let distance = Infinity;
  for (const slot of group.querySelectorAll<HTMLElement>("[data-slot]")) {
    const box = slot.getBoundingClientRect();
    const gap = Math.abs(x - (box.left + box.width / 2));
    if (gap < distance) {
      distance = gap;
      nearest = Number(slot.dataset.slot);
    }
  }
  return nearest;
}

// Le doigt est-il encore sur le bandeau ?
export function overStrip(x: number, y: number): boolean {
  const band = document.getElementById("player-strip")?.getBoundingClientRect();
  return band !== undefined && x >= band.left && x <= band.right && y >= band.top && y <= band.bottom;
}
