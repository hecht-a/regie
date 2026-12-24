import { RestrictToVerticalAxis } from "@dnd-kit/abstract/modifiers";
import { DragDropProvider } from "@dnd-kit/react";
import { isSortable, useSortable } from "@dnd-kit/react/sortable";
import { memo, useCallback, useEffect, useState } from "react";
import { post } from "../../api";
import { useInk } from "../../hooks/useInk";
import { colorProps } from "../../lib/color";
import { moveItem } from "../../lib/format";
import { dragSensors } from "../../lib/sortable";
import { describeMacro } from "../../macros";
import { patchServer } from "../../mixer";
import { useStore } from "../../store";
import type { Macro } from "../../types";
import { notify, report } from "../../ui";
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
  onEdit: (macro: Macro) => void;
}

// Une ligne de la liste : elle se déplace par sa poignée, pas par le reste de la ligne.
const MacroRow = memo(function MacroRow({ macro, position, onEdit }: RowProps) {
  const { ref, handleRef, isDragSource } = useSortable({ id: macro.id, index: position });
  const chip = useInk<HTMLSpanElement>(macro.color);
  const remove = () => {
    post("/api/macros/delete", { id: macro.id }).then(notify(`Bouton « ${macro.label} » retiré`)).catch(report);
  };
  return (
    <li ref={ref} data-id={macro.id} data-moving={isDragSource}>
      <button ref={handleRef} type="button" className="grip" aria-label="Déplacer ce bouton">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 8h14M5 12h14M5 16h14" /></svg>
      </button>
      <span ref={chip} className="macro-chip" aria-hidden="true" {...colorProps(macro.color)}><MacroIcon macro={macro} /></span>
      <div className="macro-row-text">
        <strong>{macro.label}</strong>
        <small>{[describeMacro(macro), macro.group].filter(Boolean).join(" · ")}</small>
      </div>
      <button type="button" data-action="edit" onClick={() => onEdit(macro)}>Modifier</button>
      <button type="button" data-action="delete" onClick={remove}>Supprimer</button>
    </li>
  );
});

// Les lignes se déplacent par leur poignée ; l'ordre est enregistré au lâcher.
function MacroRows({ macros, onEdit }: { macros: Macro[]; onEdit: (macro: Macro) => void }) {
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
        {macros.map((macro, position) => <MacroRow key={macro.id} macro={macro} position={position} onEdit={onEdit} />)}
      </ul>
    </DragDropProvider>
  );
}

interface EditorState {
  opening: number;        // change à chaque ouverture : l'éditeur repart alors de zéro
  macro: Macro | null;    // le bouton à modifier, ou null pour en créer un
  open: boolean;
}

const NO_MACROS: Macro[] = [];

export function MacrosPanel() {
  const macros = useStore(state => state.server?.macros) ?? NO_MACROS;
  const settingsOpen = useStore(state => state.settings.open);
  const [editor, setEditor] = useState<EditorState>({ opening: 0, macro: null, open: false });

  const edit = useCallback((macro: Macro | null) => {
    setEditor(current => ({ opening: current.opening + 1, macro, open: true }));
  }, []);
  const close = useCallback(() => {
    setEditor(current => (current.open ? { ...current, open: false } : current));
  }, []);
  // Les réglages se rouvrent toujours sur la liste, jamais sur un éditeur laissé ouvert.
  useEffect(() => {
    if (!settingsOpen) close();
  }, [settingsOpen, close]);

  return (
    <>
      <div id="macro-browser" hidden={editor.open}>
        <p className="settings-hint">Chaque bouton pilote un bouton de l'application MacroButtons, ou agit directement sur le mixeur. Glisse la poignée d'une ligne pour changer l'ordre.</p>
        <MacroRows macros={macros} onEdit={edit} />
        <p id="settings-macros-empty" className="settings-empty" hidden={macros.length > 0}>Aucun bouton déclaré pour l'instant.</p>
        <button type="button" id="macro-add" className="sheet-action" onClick={() => edit(null)}>Ajouter un bouton</button>
      </div>
      <MacroEditor key={editor.opening} macro={editor.macro} hidden={!editor.open} onClose={close} />
    </>
  );
}
