import { RestrictToHorizontalAxis, RestrictToVerticalAxis } from "@dnd-kit/abstract/modifiers";
import { DragDropProvider } from "@dnd-kit/react";
import { isSortable } from "@dnd-kit/react/sortable";
import type { CSSProperties } from "react";
import { useConsoleLayout } from "../hooks/useMediaQuery";
import { classes, moveItem } from "../lib/format";
import { dragSensors, nameDragSensors } from "../lib/sortable";
import { orderOf, saveOrder } from "../mixer";
import { useStore } from "../store";
import { BANK_CAPTIONS, type Bank as BankName, type Channel } from "../types";
import { ChannelStrip } from "./ChannelStrip";

// En vue console, les entrées se rangent en deux groupes ; les sorties n'en font qu'un.
interface Family {
  key: string;
  caption: string;
  short?: string;   // titre d'un groupe trop étroit pour le sien
  holds: (channel: Channel) => boolean;
}
const HARDWARE_INPUT = "in";
const INPUT_FAMILIES: readonly Family[] = [
  { key: "hardware", caption: "Entrées matérielles", short: "Matériel", holds: channel => channel.group === HARDWARE_INPUT },
  { key: "virtual", caption: "Entrées virtuelles", short: "Virtuel", holds: channel => channel.group !== HARDWARE_INPUT },
];
const SHORT_CAPTION_UP_TO = 2;   // voies : jusque-là, le titre entier ne tient pas au-dessus du groupe
const whole = (bank: BankName): readonly Family[] => [{ key: "all", caption: BANK_CAPTIONS[bank], holds: () => true }];

// Une banque de voies (entrées ou sorties). Ses voies se déplacent par glisser-déposer :
// en vue console par leur nom, à l'horizontale ; en mode réorganisation par la voie
// entière, à la verticale en vue liste. L'ordre obtenu est enregistré au lâcher. En vue console, une entrée ne quitte
// pas son groupe : les matérielles restent devant les virtuelles.
export function Bank({ bank }: { bank: BankName }) {
  const order = useStore(state => state.server && orderOf(state.server, bank));
  const channels = useStore(state => state.server?.[bank]);
  const active = useStore(state => state.tab === bank);
  const horizontal = useConsoleLayout();
  const reordering = useStore(state => state.reordering);
  // En vue console, la voie épinglée quitte sa banque pour le bord gauche.
  const pinned = useStore(state => (horizontal && state.pinned?.bank === bank ? state.pinned.index : -1));
  const shown = order && channels ? order.filter(index => !channels[index].hidden && index !== pinned) : [];
  const families = horizontal && bank === "strips" ? INPUT_FAMILIES : whole(bank);
  const groups = families
    .map(family => ({ ...family, members: shown.filter(index => channels !== undefined && family.holds(channels[index])) }))
    .filter(group => group.members.length > 0 || families.length === 1);

  return (
    <div
      id={bank}
      className={classes("bank", !active && "is-inactive", shown.length === 0 && "is-empty")}
      role="tabpanel"
      aria-labelledby={`tab-${bank}`}
      style={{ "--count": shown.length } as CSSProperties}
    >
      {order && groups.map(group => (
        <section key={group.key} className="group" data-family={group.key} style={{ "--count": group.members.length } as CSSProperties}>
          <h2 className="group-caption">{group.members.length <= SHORT_CAPTION_UP_TO ? group.short ?? group.caption : group.caption}</h2>
          <DragDropProvider
            sensors={reordering ? dragSensors : nameDragSensors}
            modifiers={[horizontal ? RestrictToHorizontalAxis : RestrictToVerticalAxis]}
            onDragEnd={event => {
              const { source } = event.operation;
              if (event.canceled || !isSortable(source) || source.index === source.initialIndex) return;
              const moved = moveItem(group.members, source.initialIndex, source.index);
              saveOrder(bank, groups.flatMap(other => (other.key === group.key ? moved : other.members)));
            }}
          >
            <ul className="channels">
              {group.members.map((index, position) => <ChannelStrip key={index} bank={bank} index={index} position={position} />)}
            </ul>
          </DragDropProvider>
        </section>
      ))}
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
