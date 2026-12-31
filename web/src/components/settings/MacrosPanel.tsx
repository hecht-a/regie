import { RestrictToVerticalAxis } from "@dnd-kit/abstract/modifiers";
import { DragDropProvider } from "@dnd-kit/react";
import { isSortable, useSortable } from "@dnd-kit/react/sortable";
import { memo, useCallback, useMemo, useState, type MouseEvent } from "react";
import { post } from "../../api";
import { useInk } from "../../hooks/useInk";
import { usePagePalette } from "../../hooks/usePagePalette";
import { colorProps } from "../../lib/color";
import { foldersOf } from "../../lib/folders";
import { moveItem } from "../../lib/format";
import { shrinkOut } from "../../lib/motion";
import { dragSensors } from "../../lib/sortable";
import { describeMacro } from "../../macros";
import { patchServer } from "../../mixer";
import { useStore } from "../../store";
import type { Macro } from "../../types";
import { closeMacroEditor, editMacro, notify, report } from "../../ui";
import { MacroIcon } from "../MacroButton";
import { MacroEditor } from "./MacroEditor";

// Rubrique « Boutons » des réglages : la liste des boutons macro, que l'éditeur remplace
// le temps de créer ou de modifier un bouton.

// L'ordre s'affiche tout de suite, puis part vers le serveur.
function saveMacroOrder(macros: Macro[]) {
  const revert = patchServer(() => ({ macros }));
  post("/api/macros/order", { order: macros.map(macro => macro.id) }).catch(error => {
    revert();   // l'ordre refusé ne doit pas rester affiché
    report(error);
  });
}

interface RowProps {
  macro: Macro;
  position: number;
  folder?: string;   // le dossier où il est rangé
  onEdit: (macro: Macro) => void;
}

// Une ligne de la liste : elle se déplace par sa poignée, pas par le reste de la ligne.
const MacroRow = memo(function MacroRow({ macro, position, folder, onEdit }: RowProps) {
  const { ref, handleRef, isDragSource } = useSortable({ id: macro.id, index: position });
  const palette = usePagePalette(macro.page);
  const chip = useInk<HTMLSpanElement>(macro.color, palette);
  // La ligne rétrécit puis sa place se referme ; un refus du PC la fait reparaître.
  const remove = (event: MouseEvent<HTMLButtonElement>) => {
    void shrinkOut([event.currentTarget.closest("li")], true).then(undo => {
      post("/api/macros/delete", { id: macro.id }).then(notify(`Bouton « ${macro.label} » retiré`)).catch(error => {
        undo();
        report(error);
      });
    });
  };
  return (
    <li ref={ref} data-id={macro.id} data-moving={isDragSource}>
      <button ref={handleRef} type="button" className="grip" aria-label="Déplacer ce bouton">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 8h14M5 12h14M5 16h14" /></svg>
      </button>
      <span ref={chip} className="macro-chip" aria-hidden="true" data-palette={palette} {...colorProps(macro.color)}><MacroIcon macro={macro} /></span>
      <div className="macro-row-text">
        <strong>{macro.label}</strong>
        <small>{[describeMacro(macro), macro.group, macro.page, folder && `dans « ${folder} »`, macro.showIf && "sous condition", macro.hidden && "masqué"].filter(Boolean).join(" · ")}</small>
      </div>
      <button type="button" data-action="edit" onClick={() => onEdit(macro)}>Modifier</button>
      <button type="button" data-action="delete" onClick={remove}>Supprimer</button>
    </li>
  );
});

// Les lignes se déplacent par leur poignée ; l'ordre est enregistré au lâcher.
function MacroRows({ macros, onEdit }: { macros: Macro[]; onEdit: (macro: Macro) => void }) {
  const folders = useMemo(() => foldersOf(macros), [macros]);
  return (
    <DragDropProvider
      sensors={dragSensors}
      modifiers={[RestrictToVerticalAxis]}
      onDragEnd={event => {
        const { source } = event.operation;
        if (event.canceled || !isSortable(source) || source.index === source.initialIndex) return;
        saveMacroOrder(moveItem(macros, source.initialIndex, source.index));
      }}
    >
      <ul id="settings-macros" className="macro-rows">
        {macros.map((macro, position) => <MacroRow key={macro.id} macro={macro} position={position} folder={folders.get(macro.id)?.label} onEdit={onEdit} />)}
      </ul>
    </DragDropProvider>
  );
}

const NO_MACROS: Macro[] = [];

export function MacrosPanel() {
  const macros = useStore(state => state.server?.macros) ?? NO_MACROS;
  // L'éditeur s'ouvre d'ici, ou depuis le pavé : la demande est dans l'état de l'application.
  const request = useStore(state => state.macroEditor);
  // Le dernier éditeur ouvert reste monté, caché, pour ne pas perdre sa place dans la page.
  const [last, setLast] = useState(request);
  if (request && request !== last) setLast(request);
  const shown = request ?? last;
  const edit = useCallback((macro: Macro | null) => editMacro(macro?.id ?? null, "settings"), []);

  return (
    <>
      <div id="macro-browser" hidden={request !== null}>
        <p className="settings-hint">Chaque bouton pilote un bouton de l'application MacroButtons, ou agit directement sur le mixeur. Glisse la poignée d'une ligne pour changer l'ordre.</p>
        <MacroRows macros={macros} onEdit={edit} />
        <p id="settings-macros-empty" className="settings-empty" hidden={macros.length > 0}>Aucun bouton déclaré pour l'instant.</p>
        <button type="button" id="macro-add" className="sheet-action" onClick={() => edit(null)}>Ajouter un bouton</button>
      </div>
      <MacroEditor
        key={shown?.opening ?? 0}
        macro={macros.find(macro => macro.id === shown?.id) ?? null}
        preset={shown?.preset}
        cell={shown?.cell}
        hidden={request === null}
        onClose={closeMacroEditor}
      />
    </>
  );
}
