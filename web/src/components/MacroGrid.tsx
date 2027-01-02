import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { createPortal } from "react-dom";
import ReactGridLayout, { noCompactor, type Compactor, type EventCallback, type Layout } from "react-grid-layout";
import { GridBackground } from "react-grid-layout/extras";
import { post } from "../api";
import { useElementSize } from "../hooks/useElementSize";
import { usePagePalette } from "../hooks/usePagePalette";
import { useSecondTap } from "../hooks/useSecondTap";
import { useTap } from "../hooks/useTap";
import { COLORS, colorProps } from "../lib/color";
import { PALETTES } from "../lib/look";
import { MACRO_GRID_COLUMNS, MACRO_GRID_ROWS, cellsOverlap, folderFrame, minSize, pageOf, placeMacros, placementKey, settleFrames, type FolderFrame as Frame } from "../lib/macroGrid";
import { arrangeMacros, saveMacro } from "../macros";
import { NEW_FOLDER_LABEL, folderItems, nestingOf, placedMacros, type Nesting } from "../lib/folders";
import { canBeShortcut, shortcutSlotAt } from "../lib/shortcuts";
import { useStore } from "../store";
import type { Macro, MacroCell, MacroKind, PadPalette } from "../types";
import { editMacro, notify, openSettings, placeShortcut, report, setArranging, setPadPage, setShortcutDrop, showToast } from "../ui";
import { popIn, shrinkOut } from "../lib/motion";
import { FolderFrame } from "./FolderFrame";
import { MacroButton, MacroFace } from "./MacroButton";
import { PadDrawer, type DropSpot, type Size } from "./PadDrawer";
import { StripTile } from "./StripTile";
import { Swatches } from "./Swatches";

// Le pavé : les boutons macro en plein écran, sur une grille libre. « Organiser » permet
// de glisser chaque bouton où l'on veut et de l'agrandir par son coin ; le rangement est
// enregistré sur le PC, donc le même sur tous les appareils. Le glissé, le
// redimensionnement et les collisions sont ceux de react-grid-layout. Le pavé peut avoir
// plusieurs pages, en onglets : chacune a sa grille.

// Placement libre : rien ne se tasse, et un bouton ne bouscule pas ses voisins. Il ne se
// pose ou ne s'étend que là où la place est libre, les autres restent où on les a mis.
const FREE_PLACEMENT: Compactor = {
  type: noCompactor.type,
  allowOverlap: false,
  preventCollision: true,
  compact: (layout, cols) => noCompactor.compact(layout, cols),
};

const ROW_HEIGHT = 52;
const ROW_HEIGHT_MIN = 42;   // en dessous, un pavé trop haut défile au lieu de se resserrer
const GAP = 10;
const PADDING = 4;          // place du halo d'un bouton allumé, au bord de la grille
const SPARE_ROWS = 2;       // rangées vides gardées sous le dernier bouton, pour y déposer
const DRAG_THRESHOLD_PX = 4;
const PAGE_NAME_MAX = 16;

const MARGIN: [number, number] = [GAP, GAP];
const CONTAINER_PADDING: [number, number] = [PADDING, PADDING];
const NO_PAGES: string[] = [];

// Un dossier ouvert, et les boutons que son cadre montre.
interface Opened {
  folder: Macro;
  items: Macro[];
}
const NO_OPENED: Opened[] = [];

// Où se dessine une case de la grille, en points depuis le coin de la planche.
const FRAME_SETTLE_MS = 280;   // la grille anime la taille d'une case en 200 ms

function cellStyle(cell: MacroCell, width: number, rowHeight: number): CSSProperties {
  const column = (width - 2 * PADDING - (MACRO_GRID_COLUMNS - 1) * GAP) / MACRO_GRID_COLUMNS;
  return {
    left: PADDING + cell.x * (column + GAP),
    top: PADDING + cell.y * (rowHeight + GAP),
    width: cell.w * column + (cell.w - 1) * GAP,
    height: cell.h * rowHeight + (cell.h - 1) * GAP,
  };
}

const gridHeight = (rows: number, rowHeight: number) => rows * (rowHeight + GAP) - GAP + 2 * PADDING;

// Hauteur d'une rangée. Un pavé rangé pour remplir l'écran ne défile pas pour quelques
// pixels (une barre de plus à l'écran, une tablette un peu moins haute) : ses rangées se
// resserrent tant qu'elles restent confortables. Au-delà, il défile.
function fittedRowHeight(height: number, rows: number) {
  if (height <= 0 || rows <= 0) return ROW_HEIGHT;
  const fitting = Math.floor((height - 2 * PADDING + GAP) / rows - GAP);
  return fitting >= ROW_HEIGHT || fitting < ROW_HEIGHT_MIN ? ROW_HEIGHT : fitting;
}
const editPages = (body: { action: "add" | "rename" | "delete" | "palette"; name: string; to?: string }) => post("/api/macros/pages", body);

// ───────────── Barre du pavé ─────────────

interface BarProps {
  arranging: boolean;
  selecting: boolean;
  selected: number;
  onSelecting: (selecting: boolean) => void;
  paletting: boolean;       // le choix de la palette de la page est déplié
  onPaletting: (paletting: boolean) => void;
  adding: boolean;          // le tiroir « Ajouter » est ouvert
  onAdding: (adding: boolean) => void;
  onAuto: () => void;
  onAddPage?: () => void;   // présent tant que le pavé n'a pas de page : les onglets n'existent pas encore
}

function ArrangeBar({ arranging, selecting, selected, onSelecting, paletting, onPaletting, adding, onAdding, onAuto, onAddPage }: BarProps) {
  // Le verrou de disposition retire l'entrée du rangement, sur cet appareil.
  const blocked = useStore(state => state.stale || state.locked || state.layoutLock);
  const [armed, confirm] = useSecondTap();
  if (!arranging) {
    return (
      <div className="macro-grid-bar">
        <h2 className="group-caption">Macros</h2>
        <button type="button" id="pad-arrange" hidden={blocked} onClick={() => setArranging(true)}>Organiser</button>
      </div>
    );
  }
  if (selecting) {
    return (
      <div className="macro-grid-bar" data-arranging="true">
        <p id="pad-selected">{selected === 0 ? "Touche les boutons à sélectionner." : `${selected} bouton${selected > 1 ? "s" : ""} sélectionné${selected > 1 ? "s" : ""}.`}</p>
        <button type="button" id="pad-select-done" className="primary" onClick={() => onSelecting(false)}>Fin de la sélection</button>
      </div>
    );
  }
  return (
    <div className="macro-grid-bar" data-arranging="true">
      <p>Glisse pour déplacer, tire un coin pour agrandir, touche pour modifier.</p>
      <button type="button" id="pad-add" aria-expanded={adding} aria-controls="pad-drawer" onClick={() => onAdding(!adding)}>Ajouter</button>
      {onAddPage && <button type="button" id="pad-page-add" onClick={onAddPage}>Ajouter une page</button>}
      <button type="button" id="pad-select" onClick={() => onSelecting(true)}>Sélectionner</button>
      <button type="button" id="pad-list" onClick={() => openSettings("macros")}>Liste</button>
      <button type="button" id="pad-palette" aria-expanded={paletting} aria-controls="pad-palettes" onClick={() => onPaletting(!paletting)}>Palette</button>
      <button type="button" id="pad-auto" data-armed={armed} onClick={() => { if (confirm()) onAuto(); }}>
        {armed ? "Tout ranger ?" : "Rangement automatique"}
      </button>
      <button type="button" id="pad-arrange-done" className="primary" onClick={() => setArranging(false)}>Terminé</button>
    </div>
  );
}

// ───────────── Palette de la page ─────────────

// Les palettes proposées pour la page ouverte. Les boutons qui portent une couleur de la
// palette changent tout de suite ; ceux en couleur libre gardent la leur.
function PaletteRow({ page }: { page: string }) {
  const current = usePagePalette(page) ?? "";
  const choose = (palette: PadPalette) => { editPages({ action: "palette", name: page, to: palette }).catch(report); };
  return (
    <div id="pad-palettes" className="pad-palettes" role="radiogroup" aria-label={page ? `Palette de la page ${page}` : "Palette du pavé"}>
      {PALETTES.map(([palette, name, hint]) => (
        <button key={palette} type="button" role="radio" data-option={palette} aria-checked={palette === current} title={hint} onClick={() => choose(palette)}>
          <b>{name}</b>
          <span className="palette-dots" data-palette={palette || undefined} aria-hidden="true">
            {COLORS.map(color => <i key={color} data-color={color} />)}
          </span>
        </button>
      ))}
    </div>
  );
}

// ───────────── Pages ─────────────

// Nom de page en cours de saisie : pour une page à ajouter, ou pour renommer celle qui est ouverte.
interface PageNaming {
  adding: boolean;
  text: string;
}

interface PageTabsProps {
  pages: string[];
  page: string;
  arranging: boolean;
  naming: PageNaming | null;
  setNaming: (naming: PageNaming | null) => void;
}

// Les onglets des pages. Pendant le rangement, on en ajoute, on renomme ou on supprime
// celle qui est ouverte ; ses boutons rejoignent alors la première page. Sans page, la
// rangée n'existe pas : entrer en rangement ne décale pas la grille.
function PageTabs({ pages, page, arranging, naming, setNaming }: PageTabsProps) {
  const [armed, confirm] = useSecondTap();
  if (pages.length === 0 && naming === null) return null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const name = naming?.text.trim() ?? "";
    if (!naming || !name) return;
    const request = naming.adding ? editPages({ action: "add", name }) : editPages({ action: "rename", name: page, to: name });
    request.then(() => {
      setNaming(null);
      setPadPage(name);
    }).catch(report);
  };
  const remove = () => {
    if (!confirm()) return;
    editPages({ action: "delete", name: page }).then(notify(`Page « ${page} » supprimée ; ses boutons sont sur la première page`)).catch(report);
  };
  return (
    <div className="pad-pages">
      <div id="pad-pages" className="pad-page-tabs" role="tablist" aria-label="Pages de boutons">
        {pages.map(name => (
          <button key={name} type="button" role="tab" data-page={name} aria-selected={name === page} onClick={() => setPadPage(name)}>{name}</button>
        ))}
      </div>
      {arranging && naming === null && (
        <div className="pad-page-actions">
          <button type="button" id="pad-page-add" onClick={() => setNaming({ adding: true, text: "" })}>Ajouter une page</button>
          {pages.length > 0 && <button type="button" id="pad-page-rename" onClick={() => setNaming({ adding: false, text: page })}>Renommer</button>}
          {pages.length > 0 && <button type="button" id="pad-page-delete" data-armed={armed} onClick={remove}>{armed ? "Supprimer cette page ?" : "Supprimer la page"}</button>}
        </div>
      )}
      {arranging && naming !== null && (
        <form className="pad-page-actions" onSubmit={submit}>
          <input
            id="pad-page-name"
            type="text"
            maxLength={PAGE_NAME_MAX}
            autoComplete="off"
            enterKeyHint="done"
            placeholder="Nom de la page"
            aria-label={naming.adding ? "Nom de la nouvelle page" : "Nouveau nom de la page"}
            required
            autoFocus
            value={naming.text}
            onChange={event => setNaming({ ...naming, text: event.target.value })}
          />
          <button type="submit" id="pad-page-save" className="primary">{naming.adding ? "Ajouter" : "Renommer"}</button>
          <button type="button" onClick={() => setNaming(null)}>Annuler</button>
        </form>
      )}
    </div>
  );
}

// ───────────── Sélection de plusieurs boutons ─────────────

interface SelectionProps {
  macros: Macro[];       // les boutons sélectionnés
  pages: string[];
  page: string;
  onDone: () => void;
}

// Ce qu'on peut faire à plusieurs boutons d'un coup : les colorer, les changer de page,
// les supprimer. Les demandes partent l'une après l'autre.
function SelectionBar({ macros, pages, page, onDone }: SelectionProps) {
  const [armed, confirm] = useSecondTap();
  const each = (send: (macro: Macro) => Promise<void>, done: string, undo?: () => void) => {
    macros.reduce((queue, macro) => queue.then(() => send(macro)), Promise.resolve()).then(() => {
      onDone();
      showToast(done);
    }).catch(error => {
      undo?.();
      report(error);
    });
  };
  // Les boutons supprimés rétrécissent d'abord ; un refus du PC les fait reparaître.
  const remove = () => {
    const cells = macros.map(macro => document.querySelector<HTMLElement>(`#macro-list .macro-cell[data-id="${macro.id}"]`));
    void shrinkOut(cells).then(undo => each(macro => post("/api/macros/delete", { id: macro.id }), `${count} supprimés`, undo));
  };
  const count = `${macros.length} bouton${macros.length > 1 ? "s" : ""}`;
  // La barre est là dès le début de la sélection, inactive tant que rien n'est choisi :
  // la grille ne saute pas sous le doigt au premier bouton touché.
  return (
    <div id="pad-selection" className="pad-selection" inert={macros.length === 0}>
      <Swatches id="pad-selection-color" label="Couleur des boutons sélectionnés" value="" onPick={(color, sliding) => { if (!sliding) each(macro => saveMacro({ ...macro, color }), `${count} colorés`); }} />
      {pages.length > 1 && (
        <select
          id="pad-selection-page"
          aria-label="Déplacer vers une page"
          value=""
          onChange={event => {
            const target = event.target.value;
            if (target) each(macro => saveMacro({ ...macro, page: target }), `${count} déplacés vers « ${target} »`);
          }}
        >
          <option value="">Déplacer vers…</option>
          {pages.filter(name => name !== page).map(name => <option key={name} value={name}>{name}</option>)}
        </select>
      )}
      <button
        type="button"
        id="pad-selection-delete"
        data-armed={armed}
        onClick={() => { if (confirm()) remove(); }}
      >
        {armed ? `Supprimer ${count} ?` : "Supprimer"}
      </button>
    </div>
  );
}

// ───────────── Grille ─────────────

interface ArrangedProps {
  macro: Macro;
  selecting: boolean;
  selected: boolean;
  onToggle: (id: number) => void;
}

// Où est le doigt, ou le pointeur, d'après l'événement que la grille transmet.
function pointOf(event: Event) {
  const source = (event as TouchEvent).changedTouches?.[0] ?? (event as MouseEvent);
  return { x: source.clientX, y: source.clientY };
}

// Un bouton tenu hors de sa portée sur la grille (au-dessus du bandeau, ou d'un autre
// bouton) : une étiquette suit le doigt et dit ce que le lâcher fera.
interface Carried {
  x: number;
  y: number;
  label: string;
  fits: boolean;
}

// Le bouton du pavé sur lequel on en tient un autre, et ce que le lâcher en fera.
interface Nest {
  target: Macro;
  nesting: Nesting;
}

// Les tuiles qui gardent leur allure pendant le rangement, sans réagir au doigt.
const STILL_KINDS: readonly MacroKind[] = ["strip", "mixer", "choice"];
const keepsLook = (macro: Macro) => STILL_KINDS.includes(macro.kind ?? "") || (macro.kind === "value" && macro.value === "scene");

const NEST_INSET = 0.18;   // bord d'un bouton où un lâcher ne range rien : on passait à côté

// Pendant le rangement, un bouton se déplace mais n'agit pas : le toucher sans le glisser
// ouvre son éditeur, ou le sélectionne quand la sélection est en cours.
function ArrangedMacro({ macro, selecting, selected, onToggle }: ArrangedProps) {
  const tap = useTap(() => (selecting ? onToggle(macro.id) : editMacro(macro.id, "pad")), DRAG_THRESHOLD_PX);
  return (
    <div className="macro-cell-face" data-selected={selected} data-dormant={macro.dormant || undefined} {...tap}>
      {/* Une tuile de voie garde son allure pendant le rangement, sans réagir au doigt. */}
      {macro.kind === "strip" && <div className="strip-tile-still" inert><StripTile macro={macro} /></div>}
      {macro.kind !== "strip" && keepsLook(macro) && <div className="strip-tile-still" inert><MacroButton macro={macro} tile /></div>}
      {!keepsLook(macro) && <MacroFace macro={macro} tabIndex={-1} />}
    </div>
  );
}

export function MacroGrid({ macros }: { macros: Macro[] }) {
  const arranging = useStore(state => state.arranging);
  const editable = useStore(state => state.arranging && !state.stale && !state.locked);
  const pages = useStore(state => state.server?.macroPages) ?? NO_PAGES;
  const wantedPage = useStore(state => state.padPage);
  const openFolders = useStore(state => state.openFolders);
  const page = pages.includes(wantedPage) ? wantedPage : pages[0] ?? "";
  const palette = usePagePalette(page);
  const frame = useRef<HTMLDivElement>(null);
  // Masqué par une page (les réglages, le plus souvent), le pavé garde ses cases : le bouton
  // dont on quitte l'éditeur est là pour le reprendre.
  const size = useElementSize(frame, true);
  const [selecting, setSelecting] = useState(false);
  const [selection, setSelection] = useState<number[]>([]);
  const [naming, setNaming] = useState<PageNaming | null>(null);
  const [paletting, setPaletting] = useState(false);
  const [adding, setAdding] = useState(false);
  const board = useRef<HTMLDivElement>(null);
  const [spot, setSpot] = useState<DropSpot | null>(null);   // case visée par une tuile glissée du tiroir
  const [carried, setCarried] = useState<Carried | null>(null);
  const [resets, setResets] = useState(0);   // dépôts sur le bandeau ou dans un dossier : la grille reprend son rangement
  const [nest, setNest] = useState<Nest | null>(null);

  // Ni case pour un bouton masqué, ni pour un bouton rangé dans un dossier. Un bouton en
  // sommeil garde la sienne pendant le rangement, pour rester à portée.
  const shown = useMemo(() => placedMacros(macros, arranging).filter(macro => pageOf(macro, pages) === page), [macros, pages, page, arranging]);
  const members = useMemo(() => shown.map(macro => macro.id), [shown]);
  const picked = shown.filter(macro => selection.includes(macro.id));

  // La sélection ne survit ni à la fin du rangement ni à un changement de page.
  useEffect(() => {
    setSelection([]);
    if (!arranging) {
      setSelecting(false);
      setNaming(null);
      setPaletting(false);
      setAdding(false);
    }
  }, [arranging, page]);

  // Les dossiers ouverts de cette page, et leurs boutons. Le rangement les montre tous en
  // pile : chaque case s'y déplace depuis la place qui est enregistrée pour elle.
  const opened = useMemo(() => (arranging ? NO_OPENED : shown.flatMap<Opened>(folder => {
    if (folder.kind !== "folder" || !openFolders.includes(folder.id)) return [];
    const items = folderItems(folder, macros);
    return items.length > 0 ? [{ folder, items }] : [];
  })), [arranging, shown, openFolders, macros]);

  // La grille ne dépend que des cases : elle garde son identité quand un bouton s'allume.
  const key = `${page}|${placementKey(shown)}|${opened.map(({ folder, items }) => `${folder.id}>${placementKey(items)}`).join(";")}`;
  const { layout, frames, pageRows } = useMemo<{ layout: Layout; frames: Map<number, Frame>; pageRows: number }>(() => {
    const placed = placeMacros(shown);
    const frames = new Map(opened.map(({ folder, items }) => [folder.id, folderFrame(placed.get(folder.id)!, items)]));
    const cells = frames.size > 0 ? settleFrames(placed, new Map([...frames].map(([id, frame]) => [id, frame.cell]))) : placed;
    return {
      layout: shown.map(macro => ({ i: String(macro.id), ...cells.get(macro.id)!, ...minSize(macro) })),
      frames,
      // Rangées de la page, dossiers repliés : un cadre qui s'ouvre ne resserre pas les autres boutons.
      pageRows: [...placed.values()].reduce((bottom, cell) => Math.max(bottom, cell.y + cell.h), 0),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` résume ce que `shown` et `opened` apportent ici
  }, [key]);
  // Un bouton qui vient d'être créé pousse à sa place. Le premier état reçu ne compte pas.
  const knownIds = useRef<Set<number> | null>(null);
  useEffect(() => {
    const before = knownIds.current;
    knownIds.current = new Set(macros.map(macro => macro.id));
    if (!before || before.size === 0) return;
    for (const { id } of macros) {
      if (!before.has(id)) popIn(() => board.current?.querySelector(`.macro-cell[data-id="${id}"]`));
    }
  }, [macros]);
  // Un dossier qu'on vient d'ouvrir en bas de l'écran amène son cadre à la vue ; refermé, sa pile aussi.
  const wasOpen = useRef(openFolders);
  useEffect(() => {
    const changed = openFolders.find(id => !wasOpen.current.includes(id)) ?? wasOpen.current.find(id => !openFolders.includes(id));
    wasOpen.current = openFolders;
    if (changed === undefined) return;
    // La grille met un instant à donner sa nouvelle taille à la case : on attend qu'elle l'ait.
    const timer = setTimeout(() => {
      board.current?.querySelector(`.macro-cell[data-id="${changed}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }, FRAME_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [openFolders]);
  const usedRows = layout.reduce((bottom, item) => Math.max(bottom, item.y + item.h), 0);
  // Pendant le rangement, le quadrillage couvre l'écran et dépasse le dernier bouton.
  const rowHeight = fittedRowHeight(size.height, pageRows);
  const grid = useMemo(() => ({ cols: MACRO_GRID_COLUMNS, rowHeight, margin: MARGIN, containerPadding: CONTAINER_PADDING, maxRows: MACRO_GRID_ROWS }), [rowHeight]);
  const rows = Math.min(MACRO_GRID_ROWS, Math.max(usedRows + SPARE_ROWS, Math.floor((size.height - 2 * PADDING + GAP) / (rowHeight + GAP))));

  // La case où tomberait une tuile du tiroir tenue à ce point de l'écran, centrée sous le
  // doigt ; null hors de la grille.
  const spotAt = (x: number, y: number, { w, h }: Size): DropSpot | null => {
    const area = frame.current?.getBoundingClientRect();
    const origin = board.current?.getBoundingClientRect();
    if (!area || !origin || x < area.left || x > area.right || y < area.top || y > area.bottom) return null;
    const column = (size.width - 2 * PADDING - (MACRO_GRID_COLUMNS - 1) * GAP) / MACRO_GRID_COLUMNS;
    const within = (value: number, last: number) => Math.min(Math.max(0, last), Math.max(0, value));
    const cell = {
      x: within(Math.round((x - origin.left - PADDING) / (column + GAP) - w / 2), MACRO_GRID_COLUMNS - w),
      y: within(Math.round((y - origin.top - PADDING) / (rowHeight + GAP) - h / 2), MACRO_GRID_ROWS - h),
      w,
      h,
    };
    return { cell, free: layout.every(item => !cellsOverlap(item, cell)) };
  };
  // La première place libre pour une tuile de cette taille, en lisant la grille ligne par ligne.
  const freeSpot = ({ w, h }: Size): MacroCell | null => {
    for (let y = 0; y + h <= MACRO_GRID_ROWS; y++) {
      for (let x = 0; x + w <= MACRO_GRID_COLUMNS; x++) {
        const cell = { x, y, w, h };
        if (layout.every(item => !cellsOverlap(item, cell))) return cell;
      }
    }
    return null;
  };

  const saveLayout = (next: Layout) => arrangeMacros(page, members, next.map(({ i, x, y, w, h }) => ({ id: Number(i), x, y, w, h })));

  // Glissé jusqu'au bandeau du bas, un bouton devient un raccourci : il ne bouge pas sur le pavé.
  const shortcutAt = (event: Event, id: string | undefined) => {
    const point = pointOf(event);
    const slot = shortcutSlotAt(point.x, point.y);
    const macro = slot === null ? undefined : macros.find(candidate => String(candidate.id) === id);
    return slot !== null && macro ? { ...point, slot, macro } : null;
  };
  // Lâché au milieu d'un autre bouton, il se range : dans ce dossier, ou dans un dossier
  // créé pour les deux. La grille ne laisse pas deux boutons se chevaucher : on lit le doigt.
  const nestAt = (event: Event, id: string | undefined): (Nest & { dragged: Macro; x: number; y: number }) | null => {
    const dragged = shown.find(candidate => String(candidate.id) === id);
    if (!dragged) return null;
    const point = pointOf(event);
    for (const cell of board.current?.querySelectorAll<HTMLElement>(".macro-cell:not([data-folder-item])") ?? []) {
      const box = cell.getBoundingClientRect();
      const inside = point.x > box.left + box.width * NEST_INSET && point.x < box.right - box.width * NEST_INSET
        && point.y > box.top + box.height * NEST_INSET && point.y < box.bottom - box.height * NEST_INSET;
      const target = inside ? shown.find(candidate => String(candidate.id) === cell.dataset.id) : undefined;
      const nesting = target && nestingOf(dragged, target);
      if (target && nesting) return { ...point, dragged, target, nesting };
    }
    return null;
  };
  const followDrag: EventCallback = (_layout, _from, item, _placeholder, event) => {
    const over = shortcutAt(event, item?.i);
    const into = over ? null : nestAt(event, item?.i);
    const fits = over !== null && canBeShortcut(over.macro);
    setShortcutDrop(over && { slot: over.slot, fits });
    setNest(current => (current?.target.id === into?.target.id ? current : into && { target: into.target, nesting: into.nesting }));
    if (over) setCarried({ x: over.x, y: over.y, label: over.macro.label, fits });
    else if (into) setCarried({ x: into.x, y: into.y, fits: true, label: into.nesting === "into" ? `Ranger dans « ${into.target.label} »` : `Dossier avec « ${into.target.label} »` });
    else setCarried(null);
  };
  const endDrag: EventCallback = (next, _from, item, _placeholder, event) => {
    const over = shortcutAt(event, item?.i);
    const into = over ? null : nestAt(event, item?.i);
    setCarried(null);
    setShortcutDrop(null);
    setNest(null);
    if (into) {
      setResets(count => count + 1);
      const { dragged, target } = into;
      if (into.nesting === "into") {
        saveMacro({ ...target, items: [...(target.items ?? []), dragged.id] }).then(notify(`« ${dragged.label} » est rangé dans « ${target.label} »`)).catch(report);
      } else {
        // Le dossier naît à la place du bouton visé, qu'il range avec celui qu'on a lâché.
        const place = layout.find(cell => cell.i === String(target.id));
        const cell = place && { x: place.x, y: place.y, w: place.w, h: place.h };
        post("/api/macros/save", { kind: "folder", label: NEW_FOLDER_LABEL, items: [target.id, dragged.id], page, ...(cell && { cell }) })
          .then(notify("Dossier créé : touche-le pour le nommer")).catch(report);
      }
      return;
    }
    if (!over) {
      saveLayout(next);
      return;
    }
    setResets(count => count + 1);
    if (!canBeShortcut(over.macro)) {
      showToast("Cette case ne tient pas dans le bandeau", "error");
      return;
    }
    placeShortcut(over.macro.id, over.slot);
    showToast(`« ${over.macro.label} » est dans le bandeau`);
  };
  const nestCell = nest && layout.find(cell => cell.i === String(nest.target.id));
  const toggle = (id: number) => setSelection(current => (current.includes(id) ? current.filter(other => other !== id) : [...current, id]));

  const children = useMemo(() => shown.map(macro => {
    const open = opened.find(({ folder }) => folder.id === macro.id);
    const frame = frames.get(macro.id);
    // Replié, un dossier est une pile : deux cartes à sa couleur dépassent derrière lui.
    const pile = macro.kind === "folder" && !open ? { "data-pile": "true", "data-palette": palette, ...colorProps(macro.color) } : null;
    return (
      <div key={macro.id} className="macro-cell" data-id={macro.id} {...pile}>
        {arranging
          ? <ArrangedMacro macro={macro} selecting={selecting} selected={selection.includes(macro.id)} onToggle={toggle} />
          : open && frame
            ? <FolderFrame folder={macro} items={open.items} columns={frame.columns} />
            : <MacroButton macro={macro} tile />}
      </div>
    );
  }), [shown, opened, frames, palette, arranging, selecting, selection]);

  return (
    <section className="macro-pad" data-arranging={arranging} data-selecting={selecting}>
      <ArrangeBar
        arranging={arranging}
        selecting={selecting}
        selected={picked.length}
        onSelecting={setSelecting}
        paletting={paletting}
        onPaletting={setPaletting}
        adding={adding}
        onAdding={setAdding}
        onAuto={() => arrangeMacros(page, members, [])}
        onAddPage={pages.length === 0 && naming === null ? () => setNaming({ adding: true, text: "" }) : undefined}
      />
      {arranging && selecting && <SelectionBar macros={picked} pages={pages} page={page} onDone={() => setSelection([])} />}
      <PageTabs pages={pages} page={page} arranging={arranging && !selecting} naming={naming} setNaming={setNaming} />
      {arranging && !selecting && paletting && <PaletteRow page={page} />}
      {macros.length === 0 && !arranging && (
        <div id="pad-empty" className="pad-empty">
          <p>Aucun bouton pour l'instant.</p>
          <button type="button" id="pad-first" className="primary" onClick={() => editMacro(null, "pad")}>Ajouter un bouton</button>
        </div>
      )}
      <div ref={frame} id="macro-list" className="macro-grid">
        {size.width > 0 && (
          <div ref={board} className="macro-grid-board">
            {arranging && (
              <GridBackground
                className="macro-grid-cells"
                width={size.width}
                cols={MACRO_GRID_COLUMNS}
                rowHeight={rowHeight}
                margin={MARGIN}
                containerPadding={CONTAINER_PADDING}
                rows={rows}
                borderRadius={12}
              />
            )}
            {nest && nestCell && <div id="pad-nest" className="pad-nest" data-nesting={nest.nesting} style={cellStyle(nestCell, size.width, rowHeight)} />}
            {spot && <div id="pad-drop" className="pad-drop" data-free={spot.free} style={cellStyle(spot.cell, size.width, rowHeight)} />}
            <ReactGridLayout
              key={`${page}:${resets}`}
              width={size.width}
              layout={layout}
              gridConfig={grid}
              compactor={FREE_PLACEMENT}
              dragConfig={{ enabled: editable, bounded: true, threshold: DRAG_THRESHOLD_PX }}
              resizeConfig={{ enabled: editable, handles: ["se"] }}
              style={arranging ? { minHeight: gridHeight(rows, rowHeight) } : undefined}
              onDrag={followDrag}
              onDragStop={endDrag}
              onResizeStop={saveLayout}
            >
              {children}
            </ReactGridLayout>
          </div>
        )}
      </div>
      {carried && createPortal(
        <span id="shortcut-ghost" className="pad-drawer-ghost" data-free={carried.fits} style={{ left: carried.x, top: carried.y }} aria-hidden="true">{carried.label}</span>,
        document.body,
      )}
      {editable && !selecting && adding && <PadDrawer page={page} onClose={() => setAdding(false)} spotAt={spotAt} freeSpot={freeSpot} onSpot={setSpot} />}
    </section>
  );
}
