import { useSortable } from "@dnd-kit/react/sortable";
import { memo, useCallback, useEffect, useMemo, useRef, type CSSProperties, type PointerEvent } from "react";
import { useFaderDrag } from "../hooks/useFaderDrag";
import { useConsoleLayout } from "../hooks/useMediaQuery";
import { colorProps } from "../lib/color";
import { classes, displayName, formatGain, formatNumber, GAIN_MAX, GAIN_MIN, originalName, toFraction } from "../lib/format";
import { iconName } from "../lib/icons";
import { Glyph } from "./Glyph";
import { meterRef } from "../meters";
import { toggle } from "../mixer";
import { useStore } from "../store";
import type { Bank, Channel } from "../types";
import { openChannelMenu, openSheet } from "../ui";

const LONG_PRESS_MS = 550;   // doigt posé au moins ce temps sur le nom : le menu de la voie
const HOLD_SLACK_PX = 8;     // au-delà, le doigt glisse : ce n'est plus un appui long

// Sorties vers lesquelles une entrée est envoyée, en pastilles sous son nom.
export function Routes({ channel, routes }: { channel: Channel; routes: string[] }) {
  const active = routes.filter((_, routeIndex) => channel.routes?.[routeIndex]);
  return (
    <span className="channel-routes">
      {active.map(route => <span key={route} className={route.startsWith("B") ? "is-b" : "is-a"}>{route}</span>)}
      {active.length === 0 && <span className="is-none">aucune sortie</span>}
    </span>
  );
}

interface Props {
  bank: Bank;
  index: number;      // numéro de la voie dans Voicemeeter
  position: number;   // rang à l'écran, parmi les voies visibles de la banque
}

export const ChannelStrip = memo(function ChannelStrip({ bank, index, position }: Props) {
  const channel = useStore(state => state.view[bank][index]);
  const routes = useStore(state => state.server?.routes);
  const reordering = useStore(state => state.reordering);
  // La voie dont le détail est ouvert : sur tablette, son panneau s'affiche à côté de la console.
  const selected = useStore(state => state.sheet?.bank === bank && state.sheet.index === index);
  const vertical = useConsoleLayout();
  const fader = useFaderDrag(bank, index, vertical);
  const meter = useMemo(() => meterRef(bank, index), [bank, index]);
  // En vue console, la voie se glisse parmi ses voisines par son nom ; en mode
  // réorganisation, par elle tout entière. Disposition verrouillée : rien ne bouge.
  const byName = useStore(state => vertical && !state.reordering && !state.layoutLock);
  const { ref, handleRef, isDragSource } = useSortable({ id: `${bank}:${index}`, index: position, disabled: !reordering && !byName });
  const head = useRef<HTMLButtonElement | null>(null);
  const headRef = useCallback((element: HTMLButtonElement | null) => {
    head.current = element;
    handleRef(byName ? element : null);
  }, [byName, handleRef]);

  // Appui long sur le nom : le menu de la voie. Le relâcher qui suit n'ouvre pas son détail,
  // pas plus que celui d'un glissé.
  const hold = useRef<{ x: number; y: number; timer: ReturnType<typeof setTimeout> } | null>(null);
  const skipClick = useRef(false);
  const cancelHold = () => {
    if (hold.current) clearTimeout(hold.current.timer);
    hold.current = null;
  };
  useEffect(() => {
    if (!isDragSource) return;
    cancelHold();
    skipClick.current = true;
  }, [isDragSource]);
  useEffect(() => cancelHold, []);
  const press = (event: PointerEvent) => {
    cancelHold();
    skipClick.current = false;
    if (event.button !== 0) return;
    const timer = setTimeout(() => {
      hold.current = null;
      skipClick.current = true;
      const box = head.current?.getBoundingClientRect();
      if (box) openChannelMenu(bank, index, box.left + box.width / 2, box.bottom);
    }, LONG_PRESS_MS);
    hold.current = { x: event.clientX, y: event.clientY, timer };
  };
  const drift = (event: PointerEvent) => {
    const start = hold.current;
    if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > HOLD_SLACK_PX) cancelHold();
  };
  const tap = () => {
    if (skipClick.current) skipClick.current = false;
    else openSheet(bank, index);
  };
  if (!channel) return null;

  const isStrip = bank === "strips";
  const name = displayName(channel);
  const glyph = iconName(channel.icon);
  const gain = formatNumber(channel.gain);
  const { style, ...color } = colorProps(channel.color);
  return (
    <li
      ref={ref}
      className={classes("channel", !isStrip && "is-bus")}
      data-index={index}
      data-muted={channel.mute}
      data-selected={selected}
      data-dragging={fader.dragging}
      data-fine={fader.fine}
      data-moving={isDragSource}
      {...color}
      style={style}
    >
      {/* data-gain : le niveau, affiché en grand pendant un glissé. */}
      <button
        ref={headRef}
        type="button"
        className="channel-head"
        aria-label={`Détails de ${name}`}
        data-gain={gain}
        data-handle={byName || undefined}
        onClick={tap}
        onPointerDown={press}
        onPointerMove={drift}
        onPointerUp={cancelHold}
        onPointerCancel={cancelHold}
        onContextMenu={event => event.preventDefault()}
      >
        {glyph && <span className="channel-icon"><Glyph name={glyph} /></span>}
        <span className="channel-title">{name}</span>
        <span className="channel-name">{originalName(channel)}</span>
        {isStrip && routes && <Routes channel={channel} routes={routes} />}
      </button>
      <div
        ref={meter}
        className="fader"
        role="slider"
        tabIndex={0}
        aria-orientation={vertical ? "vertical" : "horizontal"}
        aria-valuemin={GAIN_MIN}
        aria-valuemax={GAIN_MAX}
        aria-valuenow={channel.gain}
        aria-valuetext={formatGain(channel.gain)}
        aria-label={`Gain ${name}`}
        data-dragging={fader.dragging}
        style={{ "--position": toFraction(channel.gain) } as CSSProperties}
        {...fader.handlers}
      >
        <span className="fader-meter">
          <span className="fader-meter-level" />
          <span className="fader-meter-peak" />
        </span>
        <span className="fader-track"><span className="fader-fill" /></span>
        <span className="fader-cap" />
      </div>
      <output className="channel-gain"><span className="gain-value">{gain}</span><span className="gain-unit"> dB</span></output>
      {isStrip && (
        <button type="button" className="toggle solo" aria-pressed={channel.solo} aria-label={`Solo ${name}`} onClick={() => toggle(bank, index, "solo")}>
          <span className="toggle-long">Solo</span><span className="toggle-short">S</span>
        </button>
      )}
      <button type="button" className="toggle mute" aria-pressed={channel.mute} aria-label={`Couper ${name}`} onClick={() => toggle(bank, index, "mute")}>
        <span className="toggle-long">Mute</span><span className="toggle-short">M</span>
      </button>
    </li>
  );
});
