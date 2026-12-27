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
const STRIP_MIN_HEIGHT = 5;
// Une tuile de mixage naît large et haute : une ligne par voie.
const MIXER_SIZE = { w: 6, h: 4 };
const MIXER_MIN_WIDTH = 4;
const MIXER_MIN_HEIGHT = 2;

// Une case en direct ou un curseur a besoin de largeur : il naît large, comme un bouton
// « double largeur ». Hors de la grille (dans un dossier), une tuile de voie est un curseur.
const startsWide = (macro: Pick<Macro, "kind" | "wide">) => Boolean(macro.wide) || macro.kind === "value" || macro.kind === "fader" || macro.kind === "strip" || macro.kind === "mixer" || macro.kind === "choice";
// Taille d'une case que personne n'a encore rangée.
function autoSize(macro: Pick<Macro, "kind" | "wide">) {
  if (macro.kind === "strip") return { w: AUTO_WIDTH, h: AUTO_HEIGHT_STRIP };
  if (macro.kind === "mixer") return MIXER_SIZE;
  return { w: startsWide(macro) ? AUTO_WIDTH_WIDE : AUTO_WIDTH, h: AUTO_HEIGHT };
}

// En deçà, une tuile ne se manie plus : la grille refuse de la réduire davantage. Une tuile
// de voie garde de la course pour son fader, une tuile de mixage une rangée par voie.
export function minSize(macro: Pick<Macro, "kind" | "channels">): { minW?: number; minH?: number } {
  if (macro.kind === "strip") return { minH: STRIP_MIN_HEIGHT };
  if (macro.kind === "mixer") return { minW: MIXER_MIN_WIDTH, minH: Math.max(MIXER_MIN_HEIGHT, macro.channels?.length ?? 0) };
  return {};
}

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

// Un dossier ouvert est un cadre posé sur la grille, à la place de sa pile : une ligne de
// titre, puis ses boutons par lignes de trois (davantage si la pile est plus large).
const FRAME_COLUMNS = 3;
const FRAME_LINES_MIN = 2;   // hauteur d'un cadre d'une seule ligne : la place du titre s'y ajoute

export interface FolderFrame {
  cell: MacroCell;
  columns: number;   // boutons par ligne
}

// Largeur d'un bouton dans un cadre, en boutons : une case en direct ou un curseur en prend deux.
export const frameSpan = (item: Pick<Macro, "kind" | "wide">, columns: number) => (startsWide(item) ? Math.min(2, columns) : 1);

export function folderFrame(pile: MacroCell, items: Macro[]): FolderFrame {
  const wanted = items.reduce((sum, item) => sum + frameSpan(item, FRAME_COLUMNS), 0);
  const columns = Math.max(1, Math.floor(pile.w / AUTO_WIDTH), Math.min(wanted, FRAME_COLUMNS));
  let lines = 1;
  let used = 0;
  for (const item of items) {
    const span = frameSpan(item, columns);
    if (used + span > columns) {
      lines++;
      used = 0;
    }
    used += span;
  }
  const w = Math.min(MACRO_GRID_COLUMNS, Math.max(pile.w, columns * AUTO_WIDTH));
  // Le cadre garde le rythme des rangées de boutons : ce qu'il pousse reste aligné avec ses
  // voisins. Le titre se loge dans cette hauteur, les boutons du cadre se la partagent.
  const h = Math.max(pile.h, AUTO_HEIGHT * Math.max(lines, FRAME_LINES_MIN));
  // Trop près du bord droit, le cadre s'ouvre vers la gauche.
  return { cell: { x: Math.min(pile.x, MACRO_GRID_COLUMNS - w), y: pile.y, w, h }, columns };
}

// Pose les cadres dans la grille. Un cadre reste où est sa pile ; ce qu'il recouvre descend
// juste assez pour lui laisser la place, et pousse à son tour ce qu'il rencontre. Rien
// d'autre ne bouge, et rien n'est enregistré : tout revient quand le dossier se replie.
export function settleFrames(cells: Map<number, MacroCell>, frames: Map<number, MacroCell>): Map<number, MacroCell> {
  const settled = new Map<number, MacroCell>();
  const settle = (id: number, cell: MacroCell) => {
    let y = cell.y;
    for (let lowered = true; lowered;) {
      lowered = false;
      for (const other of settled.values()) {
        if (cellsOverlap({ ...cell, y }, other)) {
          y = other.y + other.h;
          lowered = true;
        }
      }
    }
    settled.set(id, y === cell.y ? cell : { ...cell, y });
  };
  const reading = ([, a]: [number, MacroCell], [, b]: [number, MacroCell]) => a.y - b.y || a.x - b.x;
  for (const [id, cell] of [...frames].sort(reading)) settle(id, cell);
  for (const [id, cell] of [...cells].filter(([id]) => !frames.has(id)).sort(reading)) settle(id, cell);
  return settled;
}

// Ce qui décide du placement, en une chaîne : tant qu'elle ne change pas, la grille n'a
// pas à être recalculée (l'état allumé ou éteint d'un bouton ne la concerne pas).
export const placementKey = (macros: Macro[]) => macros
  .map(macro => `${macro.id}:${macro.cell ? `${macro.cell.x},${macro.cell.y},${macro.cell.w},${macro.cell.h}` : macro.kind === "strip" ? "strip" : macro.kind === "mixer" ? `mixer${macro.channels?.length ?? 0}` : startsWide(macro) ? "wide" : "auto"}`)
  .join(" ");

// La page où se trouve un bouton : la sienne si elle existe encore, sinon la première.
export const pageOf = (macro: Macro, pages: readonly string[]) => (macro.page && pages.includes(macro.page) ? macro.page : pages[0] ?? "");

export const sameCell = (a: MacroCell | undefined, b: MacroCell | undefined) =>
  a?.x === b?.x && a?.y === b?.y && a?.w === b?.w && a?.h === b?.h;
