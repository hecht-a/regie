import {
  ConnectionMode, Handle, Position, ReactFlow, useConnection,
  type Connection, type ConnectionLineComponentProps, type Edge, type EdgeProps, type InternalNode, type Node, type NodeProps, type OnConnectEnd,
} from "@xyflow/react";
import { createContext, useContext, useMemo, useRef, useState } from "react";
import { useElementSize, type Size } from "../hooks/useElementSize";
import { colorProps } from "../lib/color";
import { clamp, displayName, originalName } from "../lib/format";
import { effectLevel, hasRoute, setEffectLevel, toggleRoute, visibleOrder } from "../mixer";
import { getState, useStore } from "../store";
import { BANK_CAPTIONS, effectName, type Bank, type Channel, type Effect } from "../types";
import { openEffectSheet, showToast } from "../ui";

// Routage par liens, en « baie de brassage » sur toute la hauteur : entrées à gauche,
// sorties à droite et, dans Voicemeeter Potato, les effets au milieu. Un lien direct est un
// envoi d'une entrée vers une sortie ; passer par un effet demande deux liens, de l'entrée
// à l'effet (niveau d'envoi) puis de l'effet à la sortie (niveau de retour). On tire un
// lien d'une pastille à une autre pour le créer, on refait le geste ou on touche le lien
// pour le retirer. Pastilles, liens et tracé en cours sont posés par React Flow ; leur
// place vient d'ici, pour que la vue reste une baie et non un graphe libre.

const PAD_HEIGHT_MIN = 52;
const PAD_HEIGHT_MAX = 84;
const PAD_GAP = 10;
const PAD_WIDTH_MIN = 96;
const PAD_WIDTH_MAX = 260;
const PAD_WIDTH_SHARE = 0.25;   // sur un écran étroit, la place va d'abord aux liens
const EFFECT_WIDTH_MIN = 112;   // « Réverbération » doit y tenir
const EFFECT_HEIGHT_MIN = 64;
const EFFECT_HEIGHT_MAX = 124;
const EFFECT_GAP_MIN = 10;
const EFFECT_GAP_MAX = 32;
const BOARD_MARGIN_BOTTOM = 8;
const PATCH_DRAG_PX = 6;        // en dessous, un appui sur une pastille n'est pas un glissé
const NEW_LINK_LEVEL = 5;       // niveau donné à un envoi ou à un retour qu'on vient de relier
const LINK_WIDTH_MIN = 2;
const LINK_WIDTH_MAX = 5;

type Column = Bank | "effects";
const COLUMNS: Column[] = ["strips", "effects", "buses"];   // de gauche à droite
type PadData = { column: Column; index: number };
type BoardNode = Node<PadData, "pad" | "effect">;
interface Point { x: number; y: number }
interface Slot extends Point { width: number; height: number }
type Shown = Record<Column, number[]>;

// Ce qu'un lien relie. Les indices sont ceux des voies et des effets dans l'état du mixeur.
type Link =
  | { kind: "route"; strip: number; bus: number }
  | { kind: "send"; strip: number; effect: number }
  | { kind: "return"; effect: number; bus: number };
type LinkData = { link: Link; from: Point; to: Point; level: number; color: string; muted: boolean; dim: boolean };
type LinkEdge = Edge<LinkData, "link">;

const padId = ({ column, index }: PadData) => `${column}:${index}`;

function parsePad(id: string): PadData {
  const [column, index] = id.split(":");
  return { column: COLUMNS.find(known => known === column) ?? "strips", index: Number(index) };
}

// Le lien que forment deux pastilles, quel que soit le sens du glissé, ou rien si elles ne
// se relient pas : deux pastilles d'une même colonne, ou un effet et une entrée virtuelle
// (Voicemeeter ne donne d'envoi vers les effets qu'aux entrées matérielles).
function linkBetween(first: PadData, second: PadData): Link | null {
  const [left, right] = COLUMNS.indexOf(first.column) <= COLUMNS.indexOf(second.column) ? [first, second] : [second, first];
  if (left.column === "strips" && right.column === "buses") return { kind: "route", strip: left.index, bus: right.index };
  if (left.column === "strips" && right.column === "effects") {
    return getState().view.strips[left.index]?.sends ? { kind: "send", strip: left.index, effect: right.index } : null;
  }
  if (left.column === "effects" && right.column === "buses") return { kind: "return", effect: left.index, bus: right.index };
  return null;
}

function linkEnds(link: Link): [PadData, PadData] {
  if (link.kind === "route") return [{ column: "strips", index: link.strip }, { column: "buses", index: link.bus }];
  if (link.kind === "send") return [{ column: "strips", index: link.strip }, { column: "effects", index: link.effect }];
  return [{ column: "effects", index: link.effect }, { column: "buses", index: link.bus }];
}

function linkExists(link: Link) {
  if (link.kind === "route") return hasRoute(link.strip, link.bus);
  if (link.kind === "send") return effectLevel("send", link.strip, link.effect) > 0;
  return effectLevel("return", link.bus, link.effect) > 0;
}

// Crée le lien s'il manque, le retire sinon.
function toggleLink(link: Link) {
  const level = linkExists(link) ? 0 : NEW_LINK_LEVEL;
  if (link.kind === "route") toggleRoute(link.strip, link.bus);
  else if (link.kind === "send") setEffectLevel("send", link.strip, link.effect, level);
  else setEffectLevel("return", link.bus, link.effect, level);
}

function describeLink(link: Link) {
  const { view, server } = getState();
  const effect = link.kind === "route" ? undefined : server?.effects[link.effect];
  const from = link.kind === "return" ? effect && effectName(effect) : displayName(view.strips[link.strip]);
  const to = link.kind === "send" ? effect && effectName(effect) : server?.routes[link.bus];
  return `${from} → ${to}`;
}

function linkCurve(from: Point, to: Point) {
  const bend = Math.max(30, (to.x - from.x) * 0.45);
  return `M${from.x} ${from.y}C${from.x + bend} ${from.y},${to.x - bend} ${to.y},${to.x} ${to.y}`;
}

// Points d'accroche d'un lien : le bord droit de la pastille de gauche, le bord gauche de
// celle de droite.
const rightEdge = (slot: Slot): Point => ({ x: slot.x + slot.width, y: slot.y + slot.height / 2 });
const leftEdge = (slot: Slot): Point => ({ x: slot.x, y: slot.y + slot.height / 2 });
const slotOf = (node: InternalNode<BoardNode>): Slot => ({ ...node.internals.positionAbsolute, width: node.width ?? 0, height: node.height ?? 0 });

// ───────────── Pastilles ─────────────

// Voie mise en avant : ses liens ressortent, les autres s'estompent.
type Focus = { bank: Bank; index: number };
const FocusContext = createContext<{ focus: Focus | null; toggleFocus: (bank: Bank, index: number) => void }>({ focus: null, toggleFocus: () => {} });

// Rôle d'une pastille dans le glissé en cours : son départ, ou la pastille survolée. Dans
// ce dernier cas, refaire un lien qui existe le retire : la pastille l'annonce en rouge.
function useDragRole(id: string, data: PadData): { source: boolean; target?: "add" | "remove" } {
  const role = useConnection<BoardNode, string>(connection => {
    if (!connection.inProgress) return "";
    if (connection.fromNode.id === id) return "source";
    return connection.isValid && connection.toNode?.id === id ? `target:${connection.fromNode.id}` : "";
  });
  if (!role.startsWith("target:")) return { source: role === "source" };
  const link = linkBetween(parsePad(role.slice("target:".length)), data);
  return { source: false, target: link && linkExists(link) ? "remove" : "add" };
}

// La poignée de lien recouvre la pastille et reçoit les appuis : un appui sans glissé se
// reconnaît ici, sur l'enveloppe, au relâchement. Le clic ne peut pas servir : juste après
// un glissé, le navigateur n'en envoie pas pour l'appui suivant. Seul le clavier passe par lui.
function useTap(onTap: () => void) {
  const pressedAt = useRef<Point | null>(null);
  return {
    onPointerDown: (event: React.PointerEvent) => { pressedAt.current = { x: event.clientX, y: event.clientY }; },
    onPointerUp: (event: React.PointerEvent) => {
      const start = pressedAt.current;
      pressedAt.current = null;
      if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) < PATCH_DRAG_PX) onTap();
    },
    onPointerCancel: () => { pressedAt.current = null; },
    // Après un appui au doigt, le navigateur rejoue des événements de souris au même endroit :
    // ils retomberaient sur le panneau que l'appui vient d'ouvrir. On les annule ici.
    onTouchEnd: (event: React.TouchEvent) => { if (event.cancelable) event.preventDefault(); },
    onClick: (event: React.MouseEvent) => { if (event.detail === 0) onTap(); },
  };
}

function Pad({ id, data }: NodeProps<BoardNode>) {
  const bank: Bank = data.column === "buses" ? "buses" : "strips";
  const { index } = data;
  const channel = useStore(state => state.view[bank][index]);
  const routes = useStore(state => state.server?.routes);
  const buses = useStore(state => state.view.buses);
  const { focus, toggleFocus } = useContext(FocusContext);
  const { source, target } = useDragRole(id, data);
  // Simple appui : met en avant les liens de cette pastille, ou annule la mise en avant.
  const tap = useTap(() => toggleFocus(bank, index));
  if (!channel) return null;

  const isStrip = bank === "strips";
  // Un envoi vers une sortie masquée n'a pas de lien à l'écran : on le signale ici.
  const unseen = isStrip && routes ? routes.filter((_, route) => channel.routes?.[route] && buses[route]?.hidden) : [];
  const detail = [originalName(channel), unseen.length ? `+ ${unseen.join(", ")}` : ""].filter(Boolean).join(" · ");
  return (
    <div className="patch-node" {...tap}>
      <button
        type="button"
        className="patch-pad"
        data-bank={bank}
        data-index={index}
        data-muted={channel.mute}
        data-focus={focus?.bank === bank && focus.index === index}
        data-source={source}
        data-target={target}
        {...colorProps(channel.color)}
      >
        <span className="patch-pad-title">{displayName(channel)}</span>
        <small>{detail}</small>
      </button>
      {/* La pastille entière sert de poignée : un lien se tire de n'importe où dessus. */}
      <Handle type="source" position={isStrip ? Position.Right : Position.Left} className="patch-handle" />
    </div>
  );
}

// « 2 entrées », dont le mot s'efface sur un écran étroit.
function Count({ count, word }: { count: number; word: string }) {
  return <>{count}<span className="patch-effect-word"> {word}{count > 1 ? "s" : ""}</span></>;
}

// Un effet, au milieu de la baie. Un appui ouvre son panneau : niveaux d'envoi et de retour.
function EffectCard({ id, data }: NodeProps<BoardNode>) {
  const { index } = data;
  const effect = useStore(state => state.server?.effects[index]);
  const strips = useStore(state => state.view.strips);
  const buses = useStore(state => state.view.buses);
  const { source, target } = useDragRole(id, data);
  const tap = useTap(() => openEffectSheet(index));
  if (!effect) return null;

  const sent = strips.filter(strip => (strip.sends?.[index] ?? 0) > 0).length;
  const returned = buses.filter(bus => (bus.returns?.[index] ?? 0) > 0).length;
  const stopped = effect.switchable && !effect.on;
  return (
    <div className="patch-node" {...tap}>
      <button
        type="button"
        className="patch-effect"
        data-effect={effect.key}
        data-stopped={stopped}
        data-source={source}
        data-target={target}
      >
        <span className="patch-pad-title">{effectName(effect)}</span>
        <small>{effect.switchable ? "Interne" : "Externe"}{stopped ? " · arrêté" : ""}</small>
        <small className="patch-effect-usage">
          {sent || returned ? <><Count count={sent} word="entrée" /> → <Count count={returned} word="sortie" /></> : "Aucun lien"}
        </small>
      </button>
      <Handle type="source" position={Position.Right} className="patch-handle" />
    </div>
  );
}

// ───────────── Liens ─────────────

function LinkPath({ data }: EdgeProps<LinkEdge>) {
  if (!data) return null;
  const { link, from, to, level, color, muted, dim } = data;
  const curve = linkCurve(from, to);
  // Un envoi ou un retour se dessine d'autant plus épais qu'il est fort.
  const strokeWidth = link.kind === "route" ? undefined : LINK_WIDTH_MIN + (LINK_WIDTH_MAX - LINK_WIDTH_MIN) * level / 10;
  return (
    <g className="patch-link" data-kind={link.kind} data-muted={muted} data-dim={dim} {...colorProps(color)}>
      <path className="patch-link-line" d={curve} style={{ strokeWidth }} />
      {/* Un tracé invisible plus large, pour qu'un doigt attrape le lien. */}
      <path className="patch-link-hit" d={curve} onClick={() => toggleLink(link)} />
    </g>
  );
}

// Tracé du lien en cours de glissé, de la pastille de départ jusqu'au doigt ou jusqu'à la
// pastille survolée.
function DraftLine({ fromNode, toNode, toX, toY, connectionStatus }: ConnectionLineComponentProps<BoardNode>) {
  const hovered = connectionStatus === "valid" ? toNode : null;
  const start = slotOf(fromNode);
  let action = "";
  let from: Point;
  let to: Point;
  if (hovered) {
    const link = linkBetween(fromNode.data, hovered.data);
    action = link && linkExists(link) ? "remove" : "add";
    const end = slotOf(hovered);
    [from, to] = start.x < end.x ? [rightEdge(start), leftEdge(end)] : [rightEdge(end), leftEdge(start)];
  } else if (toX >= start.x + start.width / 2) {
    [from, to] = [rightEdge(start), { x: toX, y: toY }];
  } else {
    [from, to] = [{ x: toX, y: toY }, leftEdge(start)];
  }
  return <path className="patch-draft" data-action={action} d={linkCurve(from, to)} />;
}

const NODE_TYPES = { pad: Pad, effect: EffectCard };
const EDGE_TYPES = { link: LinkPath };

// ───────────── Mise en place de la baie ─────────────

const rowsOf = (shown: Shown) => Math.max(shown.strips.length, shown.buses.length, 1);
const stackHeight = (count: number, height: number, gap: number) => count * height + Math.max(0, count - 1) * gap;

// Hauteur en dessous de laquelle la baie défile au lieu de se tasser.
const minBoardHeight = (shown: Shown) =>
  Math.max(stackHeight(rowsOf(shown), PAD_HEIGHT_MIN, PAD_GAP), stackHeight(shown.effects.length, EFFECT_HEIGHT_MIN, EFFECT_GAP_MIN)) + BOARD_MARGIN_BOTTOM;

// Place chaque pastille : les voies se partagent toute la hauteur disponible, les effets se
// répartissent au milieu.
function layoutBoard(size: Size, shown: Shown): Map<string, Slot> {
  const slots = new Map<string, Slot>();
  const rows = rowsOf(shown);
  const padHeight = clamp(Math.floor((size.height - BOARD_MARGIN_BOTTOM - (rows - 1) * PAD_GAP) / rows), PAD_HEIGHT_MIN, PAD_HEIGHT_MAX);
  const padWidth = clamp(Math.round(size.width * PAD_WIDTH_SHARE), PAD_WIDTH_MIN, PAD_WIDTH_MAX);
  const place = (column: Bank, x: number) => shown[column].forEach((index, row) => {
    slots.set(padId({ column, index }), { x, y: row * (padHeight + PAD_GAP), width: padWidth, height: padHeight });
  });
  place("strips", 0);
  place("buses", size.width - padWidth);

  const count = shown.effects.length;
  if (count > 0) {
    const height = stackHeight(rows, padHeight, PAD_GAP);
    const effectWidth = Math.max(padWidth, EFFECT_WIDTH_MIN);
    const effectHeight = clamp(Math.floor((height - (count - 1) * EFFECT_GAP_MIN) / count), EFFECT_HEIGHT_MIN, EFFECT_HEIGHT_MAX);
    const gap = clamp(Math.floor((height - count * effectHeight) / (count + 1)), EFFECT_GAP_MIN, EFFECT_GAP_MAX);
    const top = Math.max(0, Math.round((height - stackHeight(count, effectHeight, gap)) / 2));
    shown.effects.forEach((index, row) => {
      slots.set(padId({ column: "effects", index }), {
        x: Math.round((size.width - effectWidth) / 2), y: top + row * (effectHeight + gap), width: effectWidth, height: effectHeight,
      });
    });
  }
  return slots;
}

// Les dimensions et la poignée sont données : React Flow n'a rien à mesurer.
function toNodes(slots: Map<string, Slot>): BoardNode[] {
  return [...slots].map(([id, { x, y, width, height }]) => {
    const data = parsePad(id);
    return {
      id,
      type: data.column === "effects" ? "effect" : "pad",
      data,
      position: { x, y },
      width,
      height,
      handles: [{ type: "source", position: data.column === "buses" ? Position.Left : Position.Right, x: 0, y: 0, width, height }],
    };
  });
}

// Une voie mise en avant éclaire ses liens directs, et le chemin de ses effets : une entrée
// éclaire les retours des effets qu'elle alimente, une sortie les envois vers ceux qu'elle reprend.
function isLit(link: Link, focus: Focus, strips: Channel[], buses: Channel[]) {
  if (focus.bank === "strips") {
    return link.kind === "return" ? (strips[focus.index]?.sends?.[link.effect] ?? 0) > 0 : link.strip === focus.index;
  }
  return link.kind === "send" ? (buses[focus.index]?.returns?.[link.effect] ?? 0) > 0 : link.bus === focus.index;
}

function toEdges(slots: Map<string, Slot>, shown: Shown, strips: Channel[], buses: Channel[], effects: Effect[], focus: Focus | null): LinkEdge[] {
  const edges: LinkEdge[] = [];
  const add = (link: Link, level: number) => {
    const [left, right] = linkEnds(link).map(padId);
    const [from, to] = [slots.get(left), slots.get(right)];
    if (level <= 0 || !from || !to) return;
    const strip = link.kind === "return" ? undefined : strips[link.strip];
    const effect = link.kind === "route" ? undefined : effects[link.effect];
    edges.push({
      id: `${left}>${right}`,
      type: "link",
      source: left,
      target: right,
      data: {
        link,
        from: rightEdge(from),
        to: leftEdge(to),
        level,
        color: link.kind === "route" ? strip?.color ?? "" : "",
        // Lien en pointillé : l'entrée est coupée, ou l'effet arrêté.
        muted: link.kind === "route" ? Boolean(strip?.mute) : Boolean(effect?.switchable && !effect.on),
        dim: focus !== null && !isLit(link, focus, strips, buses),
      },
    });
  };
  for (const strip of shown.strips) {
    for (const bus of shown.buses) add({ kind: "route", strip, bus }, strips[strip]?.routes?.[bus] ? 1 : 0);
    for (const effect of shown.effects) add({ kind: "send", strip, effect }, strips[strip]?.sends?.[effect] ?? 0);
  }
  for (const effect of shown.effects) {
    for (const bus of shown.buses) add({ kind: "return", effect, bus }, buses[bus]?.returns?.[effect] ?? 0);
  }
  return edges;
}

const isValidConnection = (connection: Connection | LinkEdge) => linkBetween(parsePad(connection.source), parsePad(connection.target)) !== null;

function connect(connection: Connection) {
  const link = linkBetween(parsePad(connection.source), parsePad(connection.target));
  if (!link) return;
  const removing = linkExists(link);
  toggleLink(link);
  showToast(`${describeLink(link)} : lien ${removing ? "retiré" : "créé"}`);
}

// Un glissé lâché entre un effet et une entrée virtuelle ne donne rien : on dit pourquoi.
const explainRefusal: OnConnectEnd = (event, connection) => {
  if (connection.isValid || !connection.fromNode) return;
  const point = "changedTouches" in event ? event.changedTouches[0] : event;
  const droppedOn = document.elementFromPoint(point.clientX, point.clientY)?.closest(".react-flow__node")?.getAttribute("data-id");
  if (!droppedOn) return;
  const columns = [parsePad(connection.fromNode.id).column, parsePad(droppedOn).column];
  if (columns.includes("strips") && columns.includes("effects")) {
    showToast("Seules les entrées matérielles s'envoient vers un effet", "error");
  }
};

function Board() {
  const server = useStore(state => state.server);
  const strips = useStore(state => state.view.strips);
  const buses = useStore(state => state.view.buses);
  const frame = useRef<HTMLDivElement>(null);
  const size = useElementSize(frame);
  const [focus, setFocus] = useState<Focus | null>(null);
  const focusValue = useMemo(() => ({
    focus,
    toggleFocus: (bank: Bank, index: number) => setFocus(current => (current?.bank === bank && current.index === index ? null : { bank, index })),
  }), [focus]);

  const effects = server?.effects;
  const shown = useMemo((): Shown => ({
    strips: server ? visibleOrder(server, "strips") : [],
    buses: server ? visibleOrder(server, "buses") : [],
    effects: (effects ?? []).map((_, index) => index),
  }), [server, effects]);
  const slots = useMemo(() => layoutBoard(size, shown), [size, shown]);
  const nodes = useMemo(() => toNodes(slots), [slots]);
  const edges = useMemo(() => toEdges(slots, shown, strips, buses, effects ?? [], focus), [slots, shown, strips, buses, effects, focus]);

  const withEffects = shown.effects.length > 0;
  return (
    <FocusContext value={focusValue}>
      <p className="patch-hint">
        {withEffects
          ? "Glisse une entrée vers une sortie pour créer un lien direct, ou vers un effet puis de l'effet vers une sortie. Refais le même glissé, ou touche le lien, pour le retirer. Touche un effet pour régler ses niveaux."
          : "Glisse une entrée vers une sortie pour créer un lien. Refais le même glissé, ou touche le lien, pour le retirer."}
      </p>
      <div className="patch-captions">
        <h2 className="group-caption">{BANK_CAPTIONS.strips}</h2>
        {withEffects && <h2 className="group-caption">Effets</h2>}
        <h2 className="group-caption">{BANK_CAPTIONS.buses}</h2>
      </div>
      {/* Le cadre prend toute la hauteur libre, et React Flow le remplit. */}
      <div ref={frame} className="patch-frame" data-effects={withEffects} data-focused={focus !== null} style={{ minHeight: minBoardHeight(shown) }}>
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
            onConnectEnd={explainRefusal}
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
          </div>
        )}
      </div>
    </FocusContext>
  );
}

export function Patch() {
  const active = useStore(state => state.screen === "patch");
  return (
    <section id="patch" className="patch" aria-label="Routage des entrées vers les effets et les sorties" hidden={!active}>
      {active && <Board />}
    </section>
  );
}
