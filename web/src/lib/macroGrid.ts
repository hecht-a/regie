import type { Macro, MacroCell, MacroKind } from "../types";

// Grille du pavé de boutons. Le serveur valide les cases sur la même grille
// (macroGridColumns et macroGridRows, dans config.go).
export const MACRO_GRID_COLUMNS = 12;
export const MACRO_GRID_ROWS = 96;

// Taille d'un bouton qui n'a pas encore été rangé à la main.
const AUTO_WIDTH = 2;
const AUTO_WIDTH_WIDE = 4;   // bouton « double largeur »
const AUTO_HEIGHT = 2;

const AUTO_HEIGHT_STRIP = 8;   // une tuile de voie naît haute : il faut de la course à son fader
export const STRIP_MIN_HEIGHT = 5;

// Une case en direct ou un curseur a besoin de largeur : il naît large, comme un bouton
// « double largeur ». Hors de la grille (dans un dossier), une tuile de voie est un curseur.
const startsWide = (macro: Pick<Macro, "kind" | "wide">) => Boolean(macro.wide) || macro.kind === "value" || macro.kind === "fader" || macro.kind === "strip";
// Taille d'une case que personne n'a encore rangée.
const autoSize = (macro: Pick<Macro, "kind" | "wide">) => (macro.kind === "strip"
  ? { w: AUTO_WIDTH, h: AUTO_HEIGHT_STRIP }
  : { w: startsWide(macro) ? AUTO_WIDTH_WIDE : AUTO_WIDTH, h: AUTO_HEIGHT });

// Taille à laquelle naît une case de ce type, quand on la glisse sur la grille.
export const newCellSize = (kind: MacroKind) => autoSize({ kind });

export const cellsOverlap = (a: MacroCell, b: MacroCell) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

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
    const { w, h } = autoSize(macro);
    for (let y = 0; !cells.has(macro.id); y++) {
      for (let x = 0; x + w <= MACRO_GRID_COLUMNS && !cells.has(macro.id); x++) {
        const cell = { x, y, w, h };
        if (isFree(cell)) settle(macro.id, cell);
      }
    }
  }
  return cells;
}

// Déplie un dossier dans la grille : ses boutons s'alignent sous lui, sur toute la largeur,
// et tout ce qui se trouvait plus bas descend d'autant. Rend les cases de tous les boutons
// et la bande qu'occupent ceux du dossier ; null s'il n'y a rien à déplier.
export function unfoldFolder(cells: Map<number, MacroCell>, folderId: number, items: Macro[]): { cells: Map<number, MacroCell>; band: MacroCell } | null {
  const folder = cells.get(folderId);
  if (!folder || items.length === 0) return null;
  // La bande s'ouvre sous le dossier, et sous tout voisin plus haut que lui qu'elle couperait.
  let top = folder.y + folder.h;
  for (let lowered = true; lowered;) {
    lowered = false;
    for (const cell of cells.values()) {
      if (cell.y < top && cell.y + cell.h > top) {
        top = cell.y + cell.h;
        lowered = true;
      }
    }
  }
  const unfolded = new Map<number, MacroCell>();
  let x = 0;
  let line = 0;
  for (const item of items) {
    const w = startsWide(item) ? AUTO_WIDTH_WIDE : AUTO_WIDTH;
    if (x + w > MACRO_GRID_COLUMNS) {
      x = 0;
      line++;
    }
    unfolded.set(item.id, { x, y: top + line * AUTO_HEIGHT, w, h: AUTO_HEIGHT });
    x += w;
  }
  const height = (line + 1) * AUTO_HEIGHT;
  for (const [id, cell] of cells) unfolded.set(id, cell.y >= top ? { ...cell, y: cell.y + height } : cell);
  return { cells: unfolded, band: { x: 0, y: top, w: MACRO_GRID_COLUMNS, h: height } };
}

// Ce qui décide du placement, en une chaîne : tant qu'elle ne change pas, la grille n'a
// pas à être recalculée (l'état allumé ou éteint d'un bouton ne la concerne pas).
export const placementKey = (macros: Macro[]) => macros
  .map(macro => `${macro.id}:${macro.cell ? `${macro.cell.x},${macro.cell.y},${macro.cell.w},${macro.cell.h}` : macro.kind === "strip" ? "strip" : startsWide(macro) ? "wide" : "auto"}`)
  .join(" ");

// La page où se trouve un bouton : la sienne si elle existe encore, sinon la première.
export const pageOf = (macro: Macro, pages: readonly string[]) => (macro.page && pages.includes(macro.page) ? macro.page : pages[0] ?? "");

export const sameCell = (a: MacroCell | undefined, b: MacroCell | undefined) =>
  a?.x === b?.x && a?.y === b?.y && a?.w === b?.w && a?.h === b?.h;
