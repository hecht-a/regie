import { useSortable } from "@dnd-kit/react/sortable";
import { memo, useMemo, type CSSProperties } from "react";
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
import { openSheet } from "../ui";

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
  // En mode réorganisation, la voie entière se glisse parmi ses voisines.
  const { ref, isDragSource } = useSortable({ id: `${bank}:${index}`, index: position, disabled: !reordering });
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
      <button type="button" className="channel-head" aria-label={`Détails de ${name}`} data-gain={gain} onClick={() => openSheet(bank, index)}>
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
