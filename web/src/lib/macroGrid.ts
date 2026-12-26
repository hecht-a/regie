import type { Macro, MacroCell } from "../types";

// Grille du pavé de boutons. Le serveur valide les cases sur la même grille
// (macroGridColumns et macroGridRows, dans config.go).
export const MACRO_GRID_COLUMNS = 12;
export const MACRO_GRID_ROWS = 96;

// Taille d'un bouton qui n'a pas encore été rangé à la main.
const AUTO_WIDTH = 2;
const AUTO_WIDTH_WIDE = 4;   // bouton « double largeur »
const AUTO_HEIGHT = 2;

// Une case en direct ou un curseur a besoin de largeur : il naît large, comme un bouton
// « double largeur ».
const startsWide = (macro: Macro) => Boolean(macro.wide) || macro.kind === "value" || macro.kind === "fader";

const cellKey = (x: number, y: number) => `${x}:${y}`;

function eachCell(cell: MacroCell, visit: (x: number, y: number) => void) {
  for (let x = cell.x; x < cell.x + cell.w; x++) {
    for (let y = cell.y; y < cell.y + cell.h; y++) visit(x, y);
  }
}

// Donne sa case à chaque bouton. Ceux qui ont été rangés à la main gardent la leur ; les
// autres prennent, dans l'ordre de la liste, la première place libre en lisant la grille
// ligne par ligne.
export function placeMacros(macros: Macro[]): Map<number, MacroCell> {
  const taken = new Set<string>();
  const cells = new Map<number, MacroCell>();
  const settle = (id: number, cell: MacroCell) => {
    cells.set(id, cell);
    eachCell(cell, (x, y) => taken.add(cellKey(x, y)));
  };
  const isFree = (cell: MacroCell) => {
    let free = true;
    eachCell(cell, (x, y) => { free &&= !taken.has(cellKey(x, y)); });
    return free;
  };

  for (const macro of macros) {
    if (macro.cell) settle(macro.id, macro.cell);
  }
  for (const macro of macros) {
    if (macro.cell) continue;
    const w = startsWide(macro) ? AUTO_WIDTH_WIDE : AUTO_WIDTH;
    for (let y = 0; !cells.has(macro.id); y++) {
      for (let x = 0; x + w <= MACRO_GRID_COLUMNS && !cells.has(macro.id); x++) {
        const cell = { x, y, w, h: AUTO_HEIGHT };
        if (isFree(cell)) settle(macro.id, cell);
      }
    }
  }
  return cells;
}

// Ce qui décide du placement, en une chaîne : tant qu'elle ne change pas, la grille n'a
// pas à être recalculée (l'état allumé ou éteint d'un bouton ne la concerne pas).
export const placementKey = (macros: Macro[]) => macros
  .map(macro => `${macro.id}:${macro.cell ? `${macro.cell.x},${macro.cell.y},${macro.cell.w},${macro.cell.h}` : startsWide(macro) ? "wide" : "auto"}`)
  .join(" ");

// La page où se trouve un bouton : la sienne si elle existe encore, sinon la première.
export const pageOf = (macro: Macro, pages: readonly string[]) => (macro.page && pages.includes(macro.page) ? macro.page : pages[0] ?? "");

export const sameCell = (a: MacroCell | undefined, b: MacroCell | undefined) =>
  a?.x === b?.x && a?.y === b?.y && a?.w === b?.w && a?.h === b?.h;
