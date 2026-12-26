import { RestrictToHorizontalAxis, RestrictToVerticalAxis } from "@dnd-kit/abstract/modifiers";
import { DragDropProvider } from "@dnd-kit/react";
import { isSortable } from "@dnd-kit/react/sortable";
import type { CSSProperties } from "react";
import { useConsoleLayout } from "../hooks/useMediaQuery";
import { classes, moveItem } from "../lib/format";
import { dragSensors } from "../lib/sortable";
import { orderOf, saveOrder } from "../mixer";
import { useStore } from "../store";
import { BANK_CAPTIONS, type Bank as BankName } from "../types";
import { ChannelStrip } from "./ChannelStrip";

// Une banque de voies (entrées ou sorties). En mode réorganisation, ses voies se
// déplacent par glisser-déposer : à l'horizontale en vue console, à la verticale en vue
// liste. L'ordre obtenu est enregistré au lâcher.
export function Bank({ bank }: { bank: BankName }) {
  const order = useStore(state => state.server && orderOf(state.server, bank));
  const channels = useStore(state => state.server?.[bank]);
  const active = useStore(state => state.tab === bank);
  const horizontal = useConsoleLayout();
  // En vue console, la voie épinglée quitte sa banque pour le bord gauche.
  const pinned = useStore(state => (horizontal && state.pinned?.bank === bank ? state.pinned.index : -1));
  const shown = order && channels ? order.filter(index => !channels[index].hidden && index !== pinned) : [];

  return (
    <div
      id={bank}
      className={classes("bank", !active && "is-inactive", shown.length === 0 && "is-empty")}
      role="tabpanel"
      aria-labelledby={`tab-${bank}`}
      style={{ "--count": shown.length } as CSSProperties}
    >
      {order && (
        <section className="group">
          <h2 className="group-caption">{BANK_CAPTIONS[bank]}</h2>
          <DragDropProvider
            sensors={dragSensors}
            modifiers={[horizontal ? RestrictToHorizontalAxis : RestrictToVerticalAxis]}
            onDragEnd={event => {
              const { source } = event.operation;
              if (event.canceled || !isSortable(source) || source.index === source.initialIndex) return;
              saveOrder(bank, moveItem(shown, source.initialIndex, source.index));
            }}
          >
            <ul className="channels">
              {shown.map((index, position) => <ChannelStrip key={index} bank={bank} index={index} position={position} />)}
            </ul>
          </DragDropProvider>
        </section>
      )}
    </div>
  );
}

// La voie épinglée : sortie de sa banque, elle reste accrochée au bord gauche de la console
// pendant que les autres défilent. En vue liste rien ne défile de côté : elle garde sa place.
export function PinnedChannel() {
  const horizontal = useConsoleLayout();
  const pinned = useStore(state => state.pinned);
  const shown = useStore(state => {
    const channel = state.pinned && state.server?.[state.pinned.bank][state.pinned.index];
    return Boolean(channel) && !channel?.hidden;
  });
  if (!pinned || !horizontal || !shown) return null;
  return (
    <div id="pinned" className="bank pinned" style={{ "--count": 1 } as CSSProperties}>
      <section className="group">
        <h2 className="group-caption">Épinglée</h2>
        {/* Une voie se déclare triable : il lui faut ce cadre, même si elle y est seule. */}
        <DragDropProvider sensors={dragSensors}>
          <ul className="channels">
            <ChannelStrip bank={pinned.bank} index={pinned.index} position={0} />
          </ul>
        </DragDropProvider>
      </section>
    </div>
  );
}
