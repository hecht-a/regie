import { useMemo, type CSSProperties } from "react";
import { post } from "../api";
import { useFaderDrag } from "../hooks/useFaderDrag";
import { colorProps } from "../lib/color";
import { displayName, formatGain, GAIN_MAX, GAIN_MIN, toFraction } from "../lib/format";
import { iconName } from "../lib/icons";
import { meterRef } from "../meters";
import { toggle } from "../mixer";
import { getState, useStore } from "../store";
import type { Bank, ChannelRef, Macro, MacroShape } from "../types";
import { notify, openSheet, report } from "../ui";
import { ActiveLight } from "./ActiveLight";
import { GainReadout } from "./GainReadout";
import { Glyph } from "./Glyph";
import { Shell } from "./LiveCells";

// Tuiles vivantes du pavé : de grandes cases qui montrent l'état du mixeur en même temps
// qu'elles le règlent. Elles se posent et s'agrandissent comme n'importe quelle case.

const NO_SCENES: string[] = [];
const bankOf = (channel: ChannelRef | undefined): Bank => (channel?.target === "bus" ? "buses" : "strips");
const keyOf = ({ target, index }: ChannelRef) => `${target}:${index}`;

// ───────────── Scène active ─────────────

// La scène active en grand, et les autres à portée de doigt.
export function SceneCell({ macro }: { macro: Macro }) {
  const scenes = useStore(state => state.server?.scenes) ?? NO_SCENES;
  const active = useStore(state => state.server?.activeScene) ?? "";
  const recall = (name: string) => { post("/api/scenes/apply", { name }).then(notify(`Scène « ${name} » rappelée`)).catch(report); };
  return (
    <Shell macro={macro} kind="scene">
      <span className="live-text"><small>{macro.label}</small><strong className="live-big">{active || "Aucune"}</strong></span>
      {scenes.length > 0 ? (
        <span className="live-scenes" role="group" aria-label="Rappeler une scène">
          {scenes.map(scene => <button key={scene} type="button" data-scene={scene} aria-pressed={scene === active} onClick={() => recall(scene)}>{scene}{scene === active && <ActiveLight />}</button>)}
        </span>
      ) : <small className="live-empty">Aucune scène enregistrée : crées-en une dans la rubrique Scènes.</small>}
    </Shell>
  );
}

// ───────────── Mixage ─────────────

// Une voie de la tuile : son curseur à l'horizontale, où bouge aussi son vumètre. Le geste
// est celui des faders de la console : glissé relatif, double appui pour 0 dB, doigt écarté
// pour le réglage fin.
function MixerRow({ target }: { target: ChannelRef }) {
  const bank = bankOf(target);
  const { index } = target;
  const channel = useStore(state => state.view[bank][index]);
  const fader = useFaderDrag(bank, index, false);
  const meter = useMemo(() => meterRef(bank, index), [bank, index]);
  if (!channel) return <div className="mixer-row" data-absent="true"><span className="mixer-name">Voie absente</span></div>;
  const name = displayName(channel);
  const glyph = iconName(channel.icon);
  const { style, ...color } = colorProps(channel.color);
  return (
    <div className="mixer-row" data-channel={keyOf(target)} data-muted={channel.mute} data-dragging={fader.dragging} data-fine={fader.fine} {...color} style={style}>
      <button type="button" className="mixer-name" aria-label={`Détails de ${name}`} onClick={() => openSheet(bank, index)}>
        {glyph && <Glyph name={glyph} />}
        <span>{name}</span>
      </button>
      <div
        ref={meter}
        className="mixer-slider"
        role="slider"
        tabIndex={0}
        aria-orientation="horizontal"
        aria-valuemin={GAIN_MIN}
        aria-valuemax={GAIN_MAX}
        aria-valuenow={channel.gain}
        aria-valuetext={formatGain(channel.gain)}
        aria-label={`Gain ${name}`}
        style={{ "--position": toFraction(channel.gain) } as CSSProperties}
        {...fader.handlers}
      >
        <span className="mixer-fill" />
        <span className="mixer-level" />
        <span className="mixer-knob" />
      </div>
      <GainReadout className="mixer-gain" gain={channel.gain} still={fader.dragging} />
      <button type="button" className="toggle mute mixer-mute" aria-pressed={channel.mute} aria-label={`Couper ${name}`} onClick={() => toggle(bank, index, "mute")}>
        <Glyph name={channel.mute ? "mute" : "volume"} />
      </button>
    </div>
  );
}

export function MixerTile({ macro }: { macro: Macro }) {
  return (
    <Shell macro={macro} kind="mixer">
      <span className="live-text"><small>{macro.label}</small></span>
      {(macro.channels ?? []).map(target => <MixerRow key={keyOf(target)} target={target} />)}
    </Shell>
  );
}

// ───────────── Sélecteur d'écoute ─────────────

function ChoiceOption({ target, onChoose }: { target: ChannelRef; onChoose: () => void }) {
  const channel = useStore(state => state.view[bankOf(target)][target.index]);
  if (!channel) return <button type="button" role="radio" aria-checked="false" disabled>Voie absente</button>;
  const glyph = iconName(channel.icon);
  return (
    <button type="button" role="radio" data-choice={keyOf(target)} aria-checked={!channel.mute} onClick={onChoose}>
      {glyph && <Glyph name={glyph} />}
      <span>{displayName(channel)}</span>
    </button>
  );
}

// Parmi quelques voies, une seule reste ouverte : toucher l'une coupe les autres.
export function ChoiceTile({ macro }: { macro: Macro }) {
  const targets = macro.channels ?? [];
  const choose = (chosen: ChannelRef) => {
    const { view } = getState();
    for (const target of targets) {
      const bank = bankOf(target);
      const channel = view[bank][target.index];
      const muted = keyOf(target) !== keyOf(chosen);
      if (channel && channel.mute !== muted) toggle(bank, target.index, "mute");
    }
  };
  return (
    <Shell macro={macro} kind="choice">
      <span className="live-text"><small>{macro.label}</small></span>
      <span className="choice-options" role="radiogroup" aria-label={macro.label}>
        {targets.map(target => <ChoiceOption key={keyOf(target)} target={target} onChoose={() => choose(target)} />)}
      </span>
    </Shell>
  );
}

// ───────────── Bouton de coupure « en direct » ─────────────

// Ce qu'un bouton de coupure ajoute à son icône et à son libellé quand il est « en
// direct » : l'état de sa voie en toutes lettres, son vumètre et son niveau.
export function MuteLive({ macro }: { macro: MacroShape }) {
  const target = macro.channels?.[0];
  const bank = bankOf(target);
  const index = target?.index ?? 0;
  const channel = useStore(state => state.view[bank][index]);
  const meter = useMemo(() => meterRef(bank, index), [bank, index]);
  if (!channel) return <strong className="macro-state">Voie absente</strong>;
  return (
    <>
      <strong className="macro-state">{channel.mute ? "Coupé" : "Ouvert"}</strong>
      <span ref={meter} className="live-meter macro-meter" data-muted={channel.mute}><span className="live-meter-level" /></span>
      <small className="macro-gain">{formatGain(channel.gain)}</small>
      {macro.mode === "hold" && <small className="macro-badge">À tenir</small>}
    </>
  );
}
