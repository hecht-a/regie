import {
  ConnectionMode, Handle, Position, ReactFlow, useConnection,
  type Connection, type ConnectionLineComponentProps, type Edge, type EdgeProps, type InternalNode, type Node, type NodeProps,
} from "@xyflow/react";
import { createContext, useContext, useMemo, useRef, useState } from "react";
import { useElementWidth } from "../hooks/useElementWidth";
import { colorProps } from "../lib/color";
import { clamp, displayName, originalName } from "../lib/format";
import { hasRoute, toggleRoute, visibleOrder } from "../mixer";
import { getState, useStore } from "../store";
import { BANK_CAPTIONS, type Bank } from "../types";
import { showToast } from "../ui";

// Routage par liens, en « baie de brassage » : entrées à gauche, sorties à droite, un lien
// par envoi. On tire un lien d'une pastille à une autre pour le créer, on refait le geste
// ou on touche le lien pour le retirer. Pastilles, liens et tracé en cours sont posés par
// React Flow ; leur place vient d'ici, pour que la vue reste une baie et non un graphe libre.

const PAD_HEIGHT = 52;
const PAD_GAP = 10;
const PAD_WIDTH_MIN = 104;
const PAD_WIDTH_MAX = 260;
const PAD_WIDTH_SHARE = 0.25;   // sur un écran étroit, la place va d'abord aux liens
const BOARD_MARGIN_BOTTOM = 8;
const PATCH_DRAG_PX = 6;        // en dessous, un appui sur une pastille n'est pas un glissé

type PadData = { bank: Bank; index: number };
type PadNode = Node<PadData, "pad">;
type LinkData = { stripIndex: number; busIndex: number };
type LinkEdge = Edge<LinkData, "link">;
interface Point { x: number; y: number }

const padId = ({ bank, index }: PadData) => `${bank}:${index}`;

function parsePad(id: string): PadData {
  const [bank, index] = id.split(":");
  return { bank: bank === "buses" ? "buses" : "strips", index: Number(index) };
}

// Entrée et sortie reliées par un glissé, quel que soit le sens dans lequel il a été fait.
function pairOf(first: PadData, second: PadData): LinkData {
  const [input, output] = first.bank === "strips" ? [first, second] : [second, first];
  return { stripIndex: input.index, busIndex: output.index };
}

function linkCurve(from: Point, to: Point) {
  const bend = Math.max(30, (to.x - from.x) * 0.45);
  return `M${from.x} ${from.y}C${from.x + bend} ${from.y},${to.x - bend} ${to.y},${to.x} ${to.y}`;
}

// Point d'accroche d'un lien sur une pastille : le bord tourné vers l'autre colonne.
function padAnchor(node: InternalNode<PadNode>): Point {
  const { x, y } = node.internals.positionAbsolute;
  return { x: node.data.bank === "strips" ? x + (node.width ?? 0) : x, y: y + PAD_HEIGHT / 2 };
}

// Pastille mise en avant : ses liens ressortent, les autres s'estompent.
const FocusContext = createContext<{ focus: PadData | null; toggleFocus: (pad: PadData) => void }>({ focus: null, toggleFocus: () => {} });

function Pad({ id, data }: NodeProps<PadNode>) {
  const { bank, index } = data;
  const channel = useStore(state => state.view[bank][index]);
  const routes = useStore(state => state.server?.routes);
  const buses = useStore(state => state.view.buses);
  const { focus, toggleFocus } = useContext(FocusContext);
  // Rôle de la pastille dans le glissé en cours : son départ, ou la pastille survolée.
  const role = useConnection<PadNode, string>(connection => {
    if (!connection.inProgress) return "";
    if (connection.fromNode.id === id) return "source";
    return connection.isValid && connection.toNode?.id === id ? `target:${connection.fromNode.id}` : "";
  });
  const pressedAt = useRef<Point | null>(null);
  if (!channel) return null;

  const isStrip = bank === "strips";
  // Refaire un lien qui existe le retire : la pastille l'annonce en rouge.
  let target: "add" | "remove" | undefined;
  if (role.startsWith("target:")) {
    const { stripIndex, busIndex } = pairOf(parsePad(role.slice("target:".length)), data);
    target = hasRoute(stripIndex, busIndex) ? "remove" : "add";
  }
  // Un envoi vers une sortie masquée n'a pas de lien à l'écran : on le signale ici.
  const unseen = isStrip && routes ? routes.filter((_, route) => channel.routes?.[route] && buses[route]?.hidden) : [];
  const detail = [originalName(channel), unseen.length ? `+ ${unseen.join(", ")}` : ""].filter(Boolean).join(" · ");
  return (
    <div
      className="patch-node"
      onPointerDown={event => { pressedAt.current = { x: event.clientX, y: event.clientY }; }}
      onPointerUp={event => {
        const start = pressedAt.current;
        pressedAt.current = null;
        // Simple appui : met en avant les liens de cette pastille, ou annule la mise en avant.
        if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) < PATCH_DRAG_PX) toggleFocus(data);
      }}
      onPointerCancel={() => { pressedAt.current = null; }}
    >
      <button
        type="button"
        className="patch-pad"
        data-bank={bank}
        data-index={index}
        data-muted={channel.mute}
        data-focus={focus?.bank === bank && focus.index === index}
        data-source={role === "source"}
        data-target={target}
        {...colorProps(channel.color)}
        // La poignée recouvre la pastille et reçoit les appuis : ce clic-ci vient du clavier.
        onClick={event => { if (event.detail === 0) toggleFocus(data); }}
      >
        <span className="patch-pad-title">{displayName(channel)}</span>
        <small>{detail}</small>
      </button>
      {/* La pastille entière sert de poignée : un lien se tire de n'importe où dessus. */}
      <Handle type="source" position={isStrip ? Position.Right : Position.Left} className="patch-handle" />
    </div>
  );
}

function Link({ data, sourceX, sourceY, targetX, targetY }: EdgeProps<LinkEdge>) {
  const strip = useStore(state => (data ? state.view.strips[data.stripIndex] : undefined));
  const { focus } = useContext(FocusContext);
  if (!data || !strip) return null;
  const curve = linkCurve({ x: sourceX, y: sourceY }, { x: targetX, y: targetY });
  const dim = focus !== null && (focus.bank === "strips" ? focus.index !== data.stripIndex : focus.index !== data.busIndex);
  return (
    <g className="patch-link" data-muted={strip.mute} data-dim={dim} {...colorProps(strip.color)}>
      <path className="patch-link-line" d={curve} />
      {/* Un tracé invisible plus large, pour qu'un doigt attrape le lien. */}
      <path className="patch-link-hit" d={curve} onClick={() => toggleRoute(data.stripIndex, data.busIndex)} />
    </g>
  );
}

// Tracé du lien en cours de glissé, de la pastille de départ jusqu'au doigt.
function DraftLine({ fromNode, toNode, toX, toY, connectionStatus }: ConnectionLineComponentProps<PadNode>) {
  const hovered = connectionStatus === "valid" ? toNode : null;
  const from = padAnchor(fromNode);
  const to = hovered ? padAnchor(hovered) : { x: toX, y: toY };
  let action = "";
  if (hovered) {
    const { stripIndex, busIndex } = pairOf(fromNode.data, hovered.data);
    action = hasRoute(stripIndex, busIndex) ? "remove" : "add";
  }
  return <path className="patch-draft" data-action={action} d={fromNode.data.bank === "strips" ? linkCurve(from, to) : linkCurve(to, from)} />;
}

const NODE_TYPES = { pad: Pad };
const EDGE_TYPES = { link: Link };

const padWidthFor = (boardWidth: number) => clamp(Math.round(boardWidth * PAD_WIDTH_SHARE), PAD_WIDTH_MIN, PAD_WIDTH_MAX);

// Une colonne de pastilles : les dimensions et la poignée sont données, React Flow n'a
// rien à mesurer pour tracer les liens.
function column(bank: Bank, shown: number[], left: number, width: number): PadNode[] {
  return shown.map((index, row) => ({
    id: padId({ bank, index }),
    type: "pad",
    data: { bank, index },
    position: { x: left, y: row * (PAD_HEIGHT + PAD_GAP) },
    width,
    height: PAD_HEIGHT,
    handles: [{ type: "source", position: bank === "strips" ? Position.Right : Position.Left, x: 0, y: 0, width, height: PAD_HEIGHT }],
  }));
}

const isValidConnection = (connection: Connection | LinkEdge) => parsePad(connection.source).bank !== parsePad(connection.target).bank;

function connect(connection: Connection) {
  const { stripIndex, busIndex } = pairOf(parsePad(connection.source), parsePad(connection.target));
  const removing = hasRoute(stripIndex, busIndex);
  toggleRoute(stripIndex, busIndex);
  const { view, server } = getState();
  showToast(`${displayName(view.strips[stripIndex])} → ${server?.routes[busIndex]} : lien ${removing ? "retiré" : "créé"}`);
}

function Board() {
  const server = useStore(state => state.server);
  const strips = useStore(state => state.view.strips);
  const frame = useRef<HTMLDivElement>(null);
  const width = useElementWidth(frame);
  const [focus, setFocus] = useState<PadData | null>(null);
  const focusValue = useMemo(() => ({
    focus,
    toggleFocus: (pad: PadData) => setFocus(current => (current?.bank === pad.bank && current.index === pad.index ? null : pad)),
  }), [focus]);

  const shown = useMemo(() => ({
    strips: server ? visibleOrder(server, "strips") : [],
    buses: server ? visibleOrder(server, "buses") : [],
  }), [server]);
  const nodes = useMemo(() => {
    const padWidth = padWidthFor(width);
    return [...column("strips", shown.strips, 0, padWidth), ...column("buses", shown.buses, width - padWidth, padWidth)];
  }, [shown, width]);
  const edges = useMemo(() => shown.strips.flatMap(stripIndex => shown.buses
    .filter(busIndex => strips[stripIndex]?.routes?.[busIndex])
    .map((busIndex): LinkEdge => ({
      id: `${stripIndex}>${busIndex}`,
      type: "link",
      source: padId({ bank: "strips", index: stripIndex }),
      target: padId({ bank: "buses", index: busIndex }),
      data: { stripIndex, busIndex },
    }))), [shown, strips]);

  const rows = Math.max(shown.strips.length, shown.buses.length, 1);
  return (
    <FocusContext value={focusValue}>
      <div className="patch-captions">
        <h2 className="group-caption">{BANK_CAPTIONS.strips}</h2>
        <h2 className="group-caption">{BANK_CAPTIONS.buses}</h2>
      </div>
      {/* React Flow remplit son cadre : c'est lui qui porte la hauteur de la baie. */}
      <div ref={frame} style={{ height: rows * (PAD_HEIGHT + PAD_GAP) - PAD_GAP + BOARD_MARGIN_BOTTOM }}>
        {width > 0 && (
          <ReactFlow<PadNode, LinkEdge>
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
            // Une baie fixe : ni déplacement des pastilles, ni zoom, ni défilement propre.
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
        )}
      </div>
    </FocusContext>
  );
}

export function Patch() {
  const active = useStore(state => state.screen === "patch");
  return (
    <section id="patch" className="patch" aria-label="Routage des entrées vers les sorties" hidden={!active}>
      <p className="patch-hint">Glisse une entrée vers une sortie pour créer un lien. Refais le même glissé, ou touche le lien, pour le retirer.</p>
      {active && <Board />}
    </section>
  );
}
