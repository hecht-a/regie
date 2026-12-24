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
  const shown = order && channels ? order.filter(index => !channels[index].hidden) : [];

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
