import { useMemo, useRef } from "react";
import ReactGridLayout, { noCompactor, type Compactor, type Layout } from "react-grid-layout";
import { GridBackground } from "react-grid-layout/extras";
import { useElementSize } from "../hooks/useElementSize";
import { useSecondTap } from "../hooks/useSecondTap";
import { useTap } from "../hooks/useTap";
import { MACRO_GRID_COLUMNS, MACRO_GRID_ROWS, placeMacros, placementKey } from "../lib/macroGrid";
import { arrangeMacros } from "../macros";
import { useStore } from "../store";
import type { Macro } from "../types";
import { editMacro, setArranging } from "../ui";
import { MacroButton, MacroFace } from "./MacroButton";

// Le pavé : les boutons macro en plein écran, sur une grille libre. « Organiser » permet
// de glisser chaque bouton où l'on veut et de l'agrandir par son coin ; le rangement est
// enregistré sur le PC, donc le même sur tous les appareils. Le glissé, le
// redimensionnement et les collisions sont ceux de react-grid-layout.

// Placement libre : rien ne se tasse, et un bouton ne bouscule pas ses voisins. Il ne se
// pose ou ne s'étend que là où la place est libre, les autres restent où on les a mis.
const FREE_PLACEMENT: Compactor = {
  type: noCompactor.type,
  allowOverlap: false,
  preventCollision: true,
  compact: (layout, cols) => noCompactor.compact(layout, cols),
};

const ROW_HEIGHT = 52;
const GAP = 10;
const PADDING = 4;          // place du halo d'un bouton allumé, au bord de la grille
const SPARE_ROWS = 2;       // rangées vides gardées sous le dernier bouton, pour y déposer
const DRAG_THRESHOLD_PX = 4;

const MARGIN: [number, number] = [GAP, GAP];
const CONTAINER_PADDING: [number, number] = [PADDING, PADDING];
const GRID = { cols: MACRO_GRID_COLUMNS, rowHeight: ROW_HEIGHT, margin: MARGIN, containerPadding: CONTAINER_PADDING, maxRows: MACRO_GRID_ROWS };

const gridHeight = (rows: number) => rows * (ROW_HEIGHT + GAP) - GAP + 2 * PADDING;

function saveLayout(layout: Layout) {
  arrangeMacros(layout.map(({ i, x, y, w, h }) => ({ id: Number(i), x, y, w, h })));
}

function ArrangeBar({ arranging }: { arranging: boolean }) {
  const blocked = useStore(state => state.stale || state.locked);
  const [armed, confirm] = useSecondTap();
  if (!arranging) {
    return (
      <div className="macro-grid-bar">
        <h2 className="group-caption">Macros</h2>
        <button type="button" id="pad-arrange" hidden={blocked} onClick={() => setArranging(true)}>Organiser</button>
      </div>
    );
  }
  return (
    <div className="macro-grid-bar" data-arranging="true">
      <p>Glisse un bouton pour le déplacer, tire son coin pour l'agrandir, touche-le pour le modifier.</p>
      <button type="button" id="pad-add" onClick={() => editMacro(null, "pad")}>Ajouter un bouton</button>
      <button type="button" id="pad-auto" data-armed={armed} onClick={() => { if (confirm()) arrangeMacros([]); }}>
        {armed ? "Tout ranger ?" : "Rangement automatique"}
      </button>
      <button type="button" id="pad-arrange-done" className="primary" onClick={() => setArranging(false)}>Terminé</button>
    </div>
  );
}

// Pendant le rangement, un bouton se déplace mais n'agit pas : le toucher sans le glisser
// ouvre son éditeur.
function ArrangedMacro({ macro }: { macro: Macro }) {
  const tap = useTap(() => editMacro(macro.id, "pad"), DRAG_THRESHOLD_PX);
  return (
    <div className="macro-cell-face" {...tap}>
      <MacroFace macro={macro} tabIndex={-1} />
    </div>
  );
}

export function MacroGrid({ macros }: { macros: Macro[] }) {
  const arranging = useStore(state => state.arranging);
  const editable = useStore(state => state.arranging && !state.stale && !state.locked);
  const frame = useRef<HTMLDivElement>(null);
  const size = useElementSize(frame);

  // La grille ne dépend que des cases : elle garde son identité quand un bouton s'allume.
  const key = placementKey(macros);
  const layout = useMemo<Layout>(() => {
    const cells = placeMacros(macros);
    return macros.map(macro => ({ i: String(macro.id), ...cells.get(macro.id)! }));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` résume ce que `macros` apporte ici
  }, [key]);
  const usedRows = layout.reduce((bottom, item) => Math.max(bottom, item.y + item.h), 0);
  // Pendant le rangement, le quadrillage couvre l'écran et dépasse le dernier bouton.
  const rows = Math.min(MACRO_GRID_ROWS, Math.max(usedRows + SPARE_ROWS, Math.floor((size.height - 2 * PADDING + GAP) / (ROW_HEIGHT + GAP))));

  const children = useMemo(() => macros.map(macro => (
    <div key={macro.id} className="macro-cell" data-id={macro.id}>
      {arranging ? <ArrangedMacro macro={macro} /> : <MacroButton macro={macro} />}
    </div>
  )), [macros, arranging]);

  return (
    <section className="macro-pad" data-arranging={arranging}>
      <ArrangeBar arranging={arranging} />
      <div ref={frame} id="macro-list" className="macro-grid">
        {size.width > 0 && (
          <div className="macro-grid-board">
            {arranging && (
              <GridBackground
                className="macro-grid-cells"
                width={size.width}
                cols={MACRO_GRID_COLUMNS}
                rowHeight={ROW_HEIGHT}
                margin={MARGIN}
                containerPadding={CONTAINER_PADDING}
                rows={rows}
                borderRadius={12}
              />
            )}
            <ReactGridLayout
              width={size.width}
              layout={layout}
              gridConfig={GRID}
              compactor={FREE_PLACEMENT}
              dragConfig={{ enabled: editable, bounded: true, threshold: DRAG_THRESHOLD_PX }}
              resizeConfig={{ enabled: editable, handles: ["se"] }}
              style={arranging ? { minHeight: gridHeight(rows) } : undefined}
              onDragStop={saveLayout}
              onResizeStop={saveLayout}
            >
              {children}
            </ReactGridLayout>
          </div>
        )}
      </div>
    </section>
  );
}
