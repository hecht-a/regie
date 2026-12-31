import {
  ConnectionMode, EdgeLabelRenderer, Handle, Position, ReactFlow, useConnection,
  type Connection, type ConnectionLineComponentProps, type Edge, type EdgeProps, type InternalNode, type Node, type NodeProps,
} from "@xyflow/react";
import { createContext, useContext, useEffect, useMemo, useRef } from "react";
import { useElementSize, type Size } from "../hooks/useElementSize";
import { useTap } from "../hooks/useTap";
import { colorProps, stripColor } from "../lib/color";
import { clamp, displayName, formatGain, formatLevel, originalName } from "../lib/format";
import { ChannelName } from "./Glyph";
import { effectShort, insertActive, insertBrick, insertsOf, sharedEffects } from "../lib/inserts";
import { meterRef } from "../meters";
import { hasRoute, toggleRoute, visibleOrder } from "../mixer";
import { getState, useStore } from "../store";
import { BANK_CAPTIONS, TARGETS, type Bank, type Channel, type Effect, type LinkSelection } from "../types";
import { closeLinkSheet, openLinkSheet, showToast } from "../ui";

// Routage par liens, en « baie de brassage » sur toute la largeur : entrées à gauche,
// sorties à droite, et entre les deux un ruban par lien, qui arrive sur sa propre voie.
// Rien ne s'intercale au milieu : un lien se suit de bout en bout. Les effets se lisent en
// briques, placées selon ce qu'ils touchent : sur la carte d'une entrée (ils valent pour
// tous ses liens), sur celle d'une sortie (pour tout ce qui y arrive), et sur le lien pour
// ce qui lui est propre (son niveau) ou ce qui s'y entend (un effet partagé, quand l'entrée
// lui envoie du signal et que la sortie en reprend). On tire un lien d'une carte à l'autre
// pour le créer ; toucher un lien ou une carte ouvre son panneau. Cartes, liens et tracé en
// cours sont posés par React Flow ; leur place vient d'ici.

const COMPACT_WIDTH = 620;      // en dessous (téléphone), les briques se réduisent
const CARD_GAP = 8;
const CARD_HEIGHT_MIN = 46;
const CARD_PADDING = 16;        // marges haute et basse d'une carte
const CARD_HEAD = 22;           // ligne du nom
const CARD_INSET = 27;          // marges latérales et liseré d'une carte
const CARD_WIDTH_MIN = 108;
const CARD_WIDTH_MAX = 300;
const CARD_WIDTH_SHARE = 0.27;
const CARD_WIDTH_SHARE_COMPACT = 0.36;
const CHIP_ROW = 24;            // hauteur d'une rangée de briques
const CHIP_ROWS_MAX = 3;
const CHIP_CHAR = 6.4;          // largeur moyenne d'un caractère de brique
const CHIP_PADDING = 15;
const CHIP_GAP = 4;
const PORT_GAP = 18;            // écart minimal entre deux départs ou deux arrivées de lien
const SHOW_SELECTED_MS = 150;   // le temps que la baie prenne sa nouvelle hauteur
const PORT_OFFSET = 5;          // le point d'accroche est posé juste à côté de la carte
const TAIL_MAX = 150;           // bout droit d'un lien avant sa sortie, où tiennent ses briques
const TAIL_SHARE = 0.3;
const DOT_STEP = 12;
const BOARD_MARGIN_BOTTOM = 8;
const PATCH_DRAG_PX = 6;        // en dessous, un appui sur une carte n'est pas un glissé

const NO_EFFECTS: Effect[] = [];

const BANKS: Bank[] = ["strips", "buses"];
type PadData = { bank: Bank; index: number };
type BoardNode = Node<PadData, "pad">;
interface Point { x: number; y: number }
interface Slot extends Point { width: number; height: number }
type Shown = Record<Bank, number[]>;
type Link = { strip: number; bus: number };

interface Brick { id: string; text: string; kind: "insert" | "gain" | "shared"; muted?: boolean }
type LinkData = Link & { from: Point; to: Point; tail: number; color: string; muted: boolean; dim: boolean; bricks: Brick[]; compact: boolean };
type LinkEdge = Edge<LinkData, "link">;

const padId = ({ bank, index }: PadData) => `${bank}:${index}`;

function parsePad(id: string): PadData {
  const [bank, index] = id.split(":");
  return { bank: bank === "buses" ? "buses" : "strips", index: Number(index) };
}

// Le lien que forment deux cartes, quel que soit le sens du glissé, ou rien si elles sont
// du même côté.
function linkBetween(first: PadData, second: PadData): Link | null {
  if (first.bank === second.bank) return null;
  const [strip, bus] = first.bank === "strips" ? [first, second] : [second, first];
  return { strip: strip.index, bus: bus.index };
}

function describeLink({ strip, bus }: Link) {
  const { view, server } = getState();
  return `${displayName(view.strips[strip])} → ${server?.routes[bus]}`;
}

// Un lien part en courbe et finit par un bout droit, où se posent ses briques.
function linkCurve(from: Point, to: Point, tail = 0) {
  const end = to.x - tail;
  const bend = Math.max(30, (end - from.x) * 0.45);
  return `M${from.x} ${from.y}C${from.x + bend} ${from.y},${end - bend} ${to.y},${end} ${to.y}${tail > 0 ? `H${to.x}` : ""}`;
}

const rightEdge = (slot: Slot): Point => ({ x: slot.x + slot.width, y: slot.y + slot.height / 2 });
const leftEdge = (slot: Slot): Point => ({ x: slot.x, y: slot.y + slot.height / 2 });
const slotOf = (node: InternalNode<BoardNode>): Slot => ({ ...node.internals.positionAbsolute, width: node.width ?? 0, height: node.height ?? 0 });

// ───────────── Briques ─────────────

// Les briques d'une carte : les effets de la voie qui agissent, puis ses envois vers les
// effets partagés (entrée) ou ses retours (sortie).
function cardBricks(bank: Bank, channel: Channel, effects: Effect[], compact: boolean): Brick[] {
  const bricks: Brick[] = insertsOf(TARGETS[bank], channel)
    .filter(insert => insertActive(insert, channel))
    .map(insert => ({ id: insert.key, text: insertBrick(insert, channel, compact), kind: "insert" }));
  const levels = bank === "strips" ? channel.sends : channel.returns;
  (levels ?? []).forEach((level, position) => {
    const effect = effects[position];
    if (level <= 0 || !effect) return;
    const name = effectShort(effect);
    bricks.push({
      id: `fx-${effect.key}`,
      kind: "shared",
      muted: effect.switchable && !effect.on,
      text: compact ? name : `${bank === "strips" ? "Envoi" : "Retour"} ${name} ${formatLevel(level)}`,
    });
  });
  return bricks;
}

// Les briques d'un lien : son niveau s'il a été réglé, et les effets partagés qui s'y entendent.
function linkBricks(link: Link, strip: Channel | undefined, bus: Channel | undefined, effects: Effect[]): Brick[] {
  const bricks: Brick[] = [];
  const gain = strip?.routeGains?.[link.bus] ?? 0;
  if (gain !== 0) bricks.push({ id: "gain", kind: "gain", text: formatGain(gain) });
  for (const position of sharedEffects(strip, bus)) {
    const effect = effects[position];
    if (effect) bricks.push({ id: `fx-${effect.key}`, kind: "shared", text: effectShort(effect), muted: effect.switchable && !effect.on });
  }
  return bricks;
}

// Nombre de rangées que prennent des briques dans une carte de cette largeur. C'est une
// estimation, faite sans mesurer la page : la carte rogne ce qui dépasserait.
function brickRows(bricks: Brick[], width: number) {
  let rows = 0;
  let used = Infinity;
  for (const brick of bricks) {
    const size = brick.text.length * CHIP_CHAR + CHIP_PADDING;
    if (used + CHIP_GAP + size > width) {
      rows++;
      used = size;
    } else {
      used += CHIP_GAP + size;
    }
  }
  return Math.min(rows, CHIP_ROWS_MAX);
}

// ───────────── Cartes ─────────────

const CompactContext = createContext(false);

// Rôle d'une carte dans le glissé en cours : son départ, ou la carte survolée. Dans ce
// dernier cas, refaire un lien qui existe le retire : la carte l'annonce en rouge.
function useDragRole(id: string, data: PadData): { source: boolean; target?: "add" | "remove" } {
  const role = useConnection<BoardNode, string>(connection => {
    if (!connection.inProgress) return "";
    if (connection.fromNode.id === id) return "source";
    return connection.isValid && connection.toNode?.id === id ? `target:${connection.fromNode.id}` : "";
  });
  if (!role.startsWith("target:")) return { source: role === "source" };
  const link = linkBetween(parsePad(role.slice("target:".length)), data);
  return { source: false, target: link && hasRoute(link.strip, link.bus) ? "remove" : "add" };
}

function Pad({ id, data }: NodeProps<BoardNode>) {
  const { bank, index } = data;
  const channel = useStore(state => state.view[bank][index]);
  const routes = useStore(state => state.server?.routes);
  const effects = useStore(state => state.server?.effects) ?? NO_EFFECTS;
  const buses = useStore(state => state.view.buses);
  const selection = useStore(state => state.linkSheet);
  const compact = useContext(CompactContext);
  const { source, target } = useDragRole(id, data);
  const meter = useMemo(() => meterRef(bank, index), [bank, index]);
  const isStrip = bank === "strips";
  // Simple appui : ouvre le panneau de la voie, avec ses effets. La poignée de lien
  // recouvre la carte et reçoit les appuis : c'est sur l'enveloppe qu'on les reconnaît.
  const tap = useTap(() => openLinkSheet(isStrip ? { strip: index, bus: null } : { strip: null, bus: index }), PATCH_DRAG_PX);
  if (!channel) return null;

  // Un envoi vers une sortie masquée n'a pas de lien à l'écran : on le signale ici.
  const unseen = isStrip && routes ? routes.filter((_, route) => channel.routes?.[route] && buses[route]?.hidden) : [];
  const detail = [originalName(channel), unseen.length ? `+ ${unseen.join(", ")}` : ""].filter(Boolean).join(" · ");
  const bricks = cardBricks(bank, channel, effects, compact);
  return (
    <div className="patch-node" {...tap}>
      <button
        type="button"
        className="patch-pad"
        data-bank={bank}
        data-index={index}
        data-muted={channel.mute}
        data-selected={(isStrip ? selection?.strip : selection?.bus) === index}
        data-source={source}
        data-target={target}
        {...colorProps(isStrip ? stripColor(channel.color, index) : channel.color)}
      >
        <span className="patch-pad-head">
          <span className="patch-pad-title"><ChannelName channel={channel} /></span>
          <small>{detail}</small>
        </span>
        {bricks.length > 0 && (
          <span className="patch-bricks">
            {bricks.map(brick => <span key={brick.id} className="patch-brick" data-kind={brick.kind} data-brick={brick.id} data-muted={brick.muted}>{brick.text}</span>)}
          </span>
        )}
        {/* Le niveau de la voie, sur le bord de la carte où s'accrochent ses liens. */}
        <span ref={meter} className="patch-meter" aria-hidden="true">
          <span className="patch-meter-level" />
          <span className="patch-meter-peak" />
        </span>
      </button>
      {/* La carte entière sert de poignée : un lien se tire de n'importe où dessus. */}
      <Handle type="source" position={isStrip ? Position.Right : Position.Left} className="patch-handle" />
    </div>
  );
}

// ───────────── Liens ─────────────

function LinkPath({ data }: EdgeProps<LinkEdge>) {
  // Même détection d'appui que sur une carte : le « clic » du navigateur ne vient pas
  // toujours après un glissé, et rejouerait ses événements de souris sur le panneau ouvert.
  const tap = useTap(() => { if (data) openLinkSheet({ strip: data.strip, bus: data.bus }); }, PATCH_DRAG_PX);
  // Le signal qui passe : des points suivent le lien, au niveau de la voie d'où il part.
  const sourceStrip = data?.strip ?? 0;
  const flow = useMemo(() => meterRef("strips", sourceStrip), [sourceStrip]);
  const flowMore = useMemo(() => meterRef("strips", sourceStrip), [sourceStrip]);
  if (!data) return null;
  const { strip, bus, from, to, tail, color, muted, dim, bricks, compact } = data;
  const curve = linkCurve(from, to, tail);
  return (
    <>
      <g className="patch-link" data-kind="route" data-strip={strip} data-bus={bus} data-muted={muted} data-dim={dim} {...colorProps(color)}>
        <path className="patch-link-line" d={curve} />
        <path ref={flow} className="patch-link-flow" d={curve} aria-hidden="true" />
        <path ref={flowMore} className="patch-link-flow" data-more="true" d={curve} aria-hidden="true" />
        <circle className="patch-port" cx={from.x} cy={from.y} r={4} />
        <circle className="patch-port" cx={to.x} cy={to.y} r={4} />
        {/* Sur un écran étroit, une brique se réduit à un point posé sur le lien. */}
        {compact && bricks.map((brick, position) => (
          <circle key={brick.id} className="patch-dot" data-kind={brick.kind} data-muted={brick.muted} cx={to.x - DOT_STEP * (position + 1)} cy={to.y} r={4.5} />
        ))}
        {/* Un tracé invisible plus large, pour qu'un doigt attrape le lien. */}
        <path className="patch-link-hit" d={curve} {...tap} />
      </g>
      {!compact && bricks.length > 0 && (
        <EdgeLabelRenderer>
          <div className="patch-link-bricks" data-strip={strip} data-bus={bus} data-dim={dim} style={{ transform: `translate(-100%, -50%) translate(${to.x - 12}px, ${to.y}px)` }}>
            {bricks.map(brick => (
              <span key={brick.id} className="patch-brick" data-kind={brick.kind} data-brick={brick.id} data-muted={brick.muted} {...(brick.kind === "gain" ? colorProps(color) : {})}>
                {brick.text}
              </span>
            ))}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

// Tracé du lien en cours de glissé, de la carte de départ jusqu'au doigt ou jusqu'à la
// carte survolée.
function DraftLine({ fromNode, toNode, toX, toY, connectionStatus }: ConnectionLineComponentProps<BoardNode>) {
  const hovered = connectionStatus === "valid" ? toNode : null;
  const start = slotOf(fromNode);
  let action = "";
  let from: Point;
  let to: Point;
  if (hovered) {
    const link = linkBetween(fromNode.data, hovered.data);
    action = link && hasRoute(link.strip, link.bus) ? "remove" : "add";
    const end = slotOf(hovered);
    [from, to] = start.x < end.x ? [rightEdge(start), leftEdge(end)] : [rightEdge(end), leftEdge(start)];
  } else if (toX >= start.x + start.width / 2) {
    [from, to] = [rightEdge(start), { x: toX, y: toY }];
  } else {
    [from, to] = [{ x: toX, y: toY }, leftEdge(start)];
  }
  return <path className="patch-draft" data-action={action} d={linkCurve(from, to)} />;
}

const NODE_TYPES = { pad: Pad };
const EDGE_TYPES = { link: LinkPath };

// ───────────── Mise en place de la baie ─────────────

const cardWidth = (size: Size, compact: boolean) =>
  clamp(Math.round(size.width * (compact ? CARD_WIDTH_SHARE_COMPACT : CARD_WIDTH_SHARE)), CARD_WIDTH_MIN, CARD_WIDTH_MAX);

// Hauteur qu'il faut à chaque carte, dans l'ordre d'affichage : de quoi loger ses briques
// et espacer ses liens. Rendue en texte, pour que la mise en place ne soit refaite que
// lorsqu'une hauteur change, et pas à chaque mouvement d'un curseur.
function cardNeeds(shown: Shown, strips: Channel[], buses: Channel[], effects: Effect[], links: Link[], width: number, compact: boolean) {
  const need = (bank: Bank, index: number) => {
    const channel = (bank === "strips" ? strips : buses)[index];
    const rows = channel ? brickRows(cardBricks(bank, channel, effects, compact), width - CARD_INSET) : 0;
    const count = links.filter(link => (bank === "strips" ? link.strip : link.bus) === index).length;
    return Math.max(CARD_HEIGHT_MIN, CARD_PADDING + CARD_HEAD + rows * CHIP_ROW, (count + 1) * PORT_GAP);
  };
  return BANKS.map(bank => shown[bank].map(index => need(bank, index)).join(",")).join("|");
}

const parseNeeds = (needs: string) => needs.split("|").map(column => (column ? column.split(",").map(Number) : []));
const columnHeight = (heights: number[]) => heights.reduce((total, height) => total + height, 0) + Math.max(0, heights.length - 1) * CARD_GAP;

// Hauteur en dessous de laquelle la baie défile au lieu de se tasser.
const minBoardHeight = (needs: string) => Math.max(...parseNeeds(needs).map(columnHeight)) + BOARD_MARGIN_BOTTOM;

// Place chaque carte : celles d'une colonne se partagent toute la hauteur disponible, en
// gardant chacune au moins ce qu'il lui faut.
function layoutBoard(size: Size, shown: Shown, needs: string, width: number): Map<string, Slot> {
  const slots = new Map<string, Slot>();
  parseNeeds(needs).forEach((heights, column) => {
    const bank = BANKS[column];
    const spare = Math.max(0, size.height - BOARD_MARGIN_BOTTOM - columnHeight(heights));
    const bonus = heights.length ? Math.floor(spare / heights.length) : 0;
    let y = 0;
    shown[bank].forEach((index, row) => {
      const height = heights[row] + bonus;
      slots.set(padId({ bank, index }), { x: bank === "strips" ? 0 : size.width - width, y, width, height });
      y += height + CARD_GAP;
    });
  });
  return slots;
}

// Les dimensions et la poignée sont données : React Flow n'a rien à mesurer.
function toNodes(slots: Map<string, Slot>): BoardNode[] {
  return [...slots].map(([id, { x, y, width, height }]) => {
    const data = parsePad(id);
    return {
      id,
      type: "pad",
      data,
      position: { x, y },
      width,
      height,
      handles: [{ type: "source", position: data.bank === "buses" ? Position.Left : Position.Right, x: 0, y: 0, width, height }],
    };
  });
}

// Hauteur du point d'accroche d'un lien sur une carte : les liens d'une carte s'y répartissent,
// dans l'ordre des cartes d'en face pour se croiser le moins possible.
function portHeight(slot: Slot, rank: number, count: number) {
  return slot.y + slot.height * (rank + 1) / (count + 1);
}

function toEdges(
  slots: Map<string, Slot>, shown: Shown, links: Link[], strips: Channel[], buses: Channel[], effects: Effect[],
  selection: LinkSelection | null, compact: boolean,
): LinkEdge[] {
  const row = (bank: Bank, index: number) => shown[bank].indexOf(index);
  const leaving = (strip: number) => links.filter(link => link.strip === strip).sort((a, b) => row("buses", a.bus) - row("buses", b.bus));
  const arriving = (bus: number) => links.filter(link => link.bus === bus).sort((a, b) => row("strips", a.strip) - row("strips", b.strip));
  return links.flatMap((link): LinkEdge[] => {
    const [left, right] = [padId({ bank: "strips", index: link.strip }), padId({ bank: "buses", index: link.bus })];
    const [source, target] = [slots.get(left), slots.get(right)];
    if (!source || !target) return [];
    const [outgoing, incoming] = [leaving(link.strip), arriving(link.bus)];
    const from = { x: source.x + source.width + PORT_OFFSET, y: portHeight(source, outgoing.indexOf(link), outgoing.length) };
    const to = { x: target.x - PORT_OFFSET, y: portHeight(target, incoming.indexOf(link), incoming.length) };
    const bricks = linkBricks(link, strips[link.strip], buses[link.bus], effects);
    const lit = !selection || ((selection.strip === null || selection.strip === link.strip) && (selection.bus === null || selection.bus === link.bus));
    return [{
      id: `${left}>${right}`,
      type: "link",
      source: left,
      target: right,
      data: {
        ...link,
        from,
        to,
        tail: compact ? DOT_STEP * (bricks.length + 1) : Math.min(TAIL_MAX, Math.round((to.x - from.x) * TAIL_SHARE)),
        color: stripColor(strips[link.strip]?.color, link.strip),
        muted: Boolean(strips[link.strip]?.mute),   // lien en pointillé : l'entrée est coupée
        dim: !lit,
        bricks,
        compact,
      },
    }];
  });
}

const isValidConnection = (connection: Connection | LinkEdge) => linkBetween(parsePad(connection.source), parsePad(connection.target)) !== null;

// Refaire un lien qui existe le retire.
function connect(connection: Connection) {
  const link = linkBetween(parsePad(connection.source), parsePad(connection.target));
  if (!link) return;
  const removing = hasRoute(link.strip, link.bus);
  toggleRoute(link.strip, link.bus);
  showToast(`${describeLink(link)} : lien ${removing ? "retiré" : "créé"}`);
}

function Board() {
  const server = useStore(state => state.server);
  const strips = useStore(state => state.view.strips);
  const buses = useStore(state => state.view.buses);
  const selection = useStore(state => state.linkSheet);
  const frame = useRef<HTMLDivElement>(null);
  const size = useElementSize(frame);

  const effects = server?.effects ?? NO_EFFECTS;
  const shown = useMemo((): Shown => ({
    strips: server ? visibleOrder(server, "strips") : [],
    buses: server ? visibleOrder(server, "buses") : [],
  }), [server]);
  const links = useMemo(
    () => shown.strips.flatMap(strip => shown.buses.filter(bus => strips[strip]?.routes?.[bus]).map(bus => ({ strip, bus }))),
    [shown, strips],
  );
  const compact = size.width > 0 && size.width < COMPACT_WIDTH;
  const width = cardWidth(size, compact);
  const needs = cardNeeds(shown, strips, buses, effects, links, width, compact);
  const slots = useMemo(() => layoutBoard(size, shown, needs, width), [size, shown, needs, width]);
  const nodes = useMemo(() => toNodes(slots), [slots]);
  const edges = useMemo(
    () => toEdges(slots, shown, links, strips, buses, effects, selection, compact),
    [slots, shown, links, strips, buses, effects, selection, compact],
  );

  // Sur tablette, le panneau s'ancre sous la baie et la raccourcit : la carte choisie doit
  // rester en vue, une fois la baie redessinée à sa nouvelle hauteur.
  useEffect(() => {
    if (selection === null) return;
    const timer = setTimeout(() => frame.current?.querySelector('.patch-pad[data-selected="true"]')?.scrollIntoView({ block: "nearest" }), SHOW_SELECTED_MS);
    return () => clearTimeout(timer);
  }, [selection]);

  return (
    <CompactContext value={compact}>
      <p className="patch-hint">
        Glisse une entrée vers une sortie pour créer un lien, refais le geste pour le retirer.
        <span> Touche un lien, une entrée ou une sortie pour régler son niveau et ses effets.</span>
      </p>
      <div className="patch-captions">
        <h2 className="group-caption">{BANK_CAPTIONS.strips}<span> · leurs effets valent pour tous leurs liens</span></h2>
        <h2 className="group-caption">{BANK_CAPTIONS.buses}<span> · leurs effets valent pour tout ce qui y arrive</span></h2>
      </div>
      {/* Le cadre prend toute la hauteur libre, et React Flow le remplit. */}
      <div ref={frame} className="patch-frame" data-compact={compact} data-selecting={selection !== null} style={{ minHeight: minBoardHeight(needs) }}>
        {size.width > 0 && (
          <div style={{ height: size.height }}>
            <ReactFlow<BoardNode, LinkEdge>
              id="patch-board"
              className="patch-board"
              nodes={nodes}
              edges={edges}
              nodeTypes={NODE_TYPES}
              edgeTypes={EDGE_TYPES}
              connectionLineComponent={DraftLine}
              connectionMode={ConnectionMode.Loose}
              connectionDragThreshold={PATCH_DRAG_PX}
              connectionRadius={0}
              isValidConnection={isValidConnection}
              onConnect={connect}
              // Un appui à côté des cartes et des liens referme le panneau ouvert.
              onPaneClick={closeLinkSheet}
              // Une baie fixe : ni déplacement des cartes, ni zoom, ni défilement propre.
              nodesDraggable={false}
              nodesFocusable={false}
              edgesFocusable={false}
              elementsSelectable={false}
              connectOnClick={false}
              panOnDrag={false}
              panOnScroll={false}
              zoomOnScroll={false}
              zoomOnPinch={false}
              zoomOnDoubleClick={false}
              preventScrolling={false}
              autoPanOnConnect={false}
              deleteKeyCode={null}
              minZoom={1}
              maxZoom={1}
              proOptions={{ hideAttribution: true }}
            />
          </div>
        )}
      </div>
    </CompactContext>
  );
}

export function Patch() {
  const active = useStore(state => state.screen === "patch");
  return (
    <section id="patch" className="patch" aria-label="Liens entre les entrées et les sorties, avec leurs effets" hidden={!active}>
      {active && <Board />}
    </section>
  );
}
