import { useMemo, type CSSProperties } from "react";
import { useFaderDrag } from "../hooks/useFaderDrag";
import { usePagePalette } from "../hooks/usePagePalette";
import { colorProps } from "../lib/color";
import { formatGain, GAIN_MAX, GAIN_MIN, toFraction } from "../lib/format";
import { iconName } from "../lib/icons";
import { meterRef } from "../meters";
import { toggle } from "../mixer";
import { useStore } from "../store";
import type { Bank, Macro } from "../types";
import { openSheet } from "../ui";
import { Routes } from "./ChannelStrip";
import { GainReadout } from "./GainReadout";
import { Glyph } from "./Glyph";

// Tuile de voie : la tranche d'une voie posée sur le pavé, avec son fader vertical, son
// vumètre et sa coupure. Elle règle la voie par les mêmes gestes que la console (glissé
// relatif, double appui pour 0 dB, doigt écarté pour le réglage fin).

const SCALE_MARKS = [12, 0, -12, -24, -36, -48, -60];
const markText = (db: number) => (db > 0 ? `+${db}` : String(db).replace("-", "−"));

export function StripTile({ macro }: { macro: Macro }) {
  const target = macro.channels?.[0];
  const bank: Bank = target?.target === "bus" ? "buses" : "strips";
  const index = target?.index ?? 0;
  const channel = useStore(state => state.view[bank][index]);
  const routes = useStore(state => state.server?.routes);
  const palette = usePagePalette(macro.page);
  const fader = useFaderDrag(bank, index, true);
  const meter = useMemo(() => meterRef(bank, index), [bank, index]);
  if (!channel) {
    return <div className="strip-tile" data-absent="true"><strong>{macro.label}</strong><small>Voie absente</small></div>;
  }

  const glyph = iconName(channel.icon);
  // La couleur choisie pour la tuile, sinon celle de la voie.
  const { style, ...color } = colorProps(macro.color || channel.color);
  return (
    <div
      className="strip-tile"
      data-tile={`${bank}:${index}`}
      data-muted={channel.mute}
      data-dragging={fader.dragging}
      data-fine={fader.fine}
      data-palette={macro.color ? palette : undefined}
      {...color}
      style={style}
    >
      {/* Toucher l'en-tête ouvre le détail de la voie. */}
      <button type="button" className="strip-tile-head" aria-label={`Détails de ${macro.label}`} onClick={() => openSheet(bank, index)}>
        <span className="strip-tile-title">
          {glyph && <Glyph name={glyph} />}
          <strong>{macro.label}</strong>
        </span>
        <span className="strip-tile-about">
          {/* Le nom de la voie dans Voicemeeter, sauf si la tuile le porte déjà en titre. */}
          <small>{channel.name === macro.label ? "" : channel.name}</small>
          {bank === "strips" && routes && <Routes channel={channel} routes={routes} />}
        </span>
      </button>
      <div className="strip-tile-course">
        <span className="strip-tile-scale" aria-hidden="true">
          {SCALE_MARKS.map(db => <span key={db} style={{ "--at": toFraction(db) } as CSSProperties}>{markText(db)}</span>)}
        </span>
        <div
          ref={meter}
          className="fader"
          role="slider"
          tabIndex={0}
          aria-orientation="vertical"
          aria-valuemin={GAIN_MIN}
          aria-valuemax={GAIN_MAX}
          aria-valuenow={channel.gain}
          aria-valuetext={formatGain(channel.gain)}
          aria-label={`Gain ${macro.label}`}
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
      </div>
      <GainReadout className="strip-tile-gain" gain={channel.gain} still={fader.dragging} />
      <button type="button" className="toggle mute" aria-pressed={channel.mute} aria-label={`Couper ${macro.label}`} onClick={() => toggle(bank, index, "mute")}>Mute</button>
    </div>
  );
}
