import { useEffect } from "react";
import { displayName, formatLevel } from "../lib/format";
import { colorProps } from "../lib/color";
import { setEffectLevel, toggleEffect, visibleOrder, type EffectSide } from "../mixer";
import { useStore } from "../store";
import { EFFECT_LEVEL_MAX, effectName, type Channel } from "../types";
import { closeEffectSheet } from "../ui";
import { Dialog } from "./Dialog";

const LEVEL_STEP = 0.5;

interface LevelRowProps {
  side: EffectSide;
  channel: Channel;
  channelIndex: number;
  effectIndex: number;
}

// Une voie et son niveau pour l'effet : 0 retire le lien de la baie.
function LevelRow({ side, channel, channelIndex, effectIndex }: LevelRowProps) {
  const level = (side === "send" ? channel.sends : channel.returns)?.[effectIndex] ?? 0;
  const name = displayName(channel);
  return (
    <label className="effect-level" data-side={side} data-index={channelIndex} data-linked={level > 0} {...colorProps(channel.color)}>
      <span className="effect-level-name">{name}</span>
      <input
        type="range"
        min={0}
        max={EFFECT_LEVEL_MAX}
        step={LEVEL_STEP}
        value={level}
        aria-label={side === "send" ? `Envoi de ${name}` : `Retour vers ${name}`}
        onChange={event => setEffectLevel(side, channelIndex, effectIndex, Number(event.target.value))}
      />
      <output>{formatLevel(level)}</output>
    </label>
  );
}

// Panneau d'un effet : son interrupteur s'il en a un, ce que chaque entrée matérielle lui
// envoie, et ce que chaque sortie en reprend.
export function EffectSheet() {
  const effectIndex = useStore(state => state.effectSheet);
  const server = useStore(state => state.server);
  const strips = useStore(state => state.view.strips);
  const buses = useStore(state => state.view.buses);
  const effect = effectIndex === null ? undefined : server?.effects[effectIndex];

  // L'effet a disparu (Voicemeeter relancé dans une autre édition) : plus de panneau.
  useEffect(() => {
    if (effectIndex !== null && !effect) closeEffectSheet();
  }, [effectIndex, effect]);

  // Seules les entrées matérielles ont un envoi vers les effets.
  const senders = server ? visibleOrder(server, "strips").filter(index => strips[index]?.sends) : [];
  const receivers = server ? visibleOrder(server, "buses") : [];
  return (
    <Dialog id="effect-sheet" className="sheet effect-sheet" labelledBy="effect-title" open={Boolean(effect)} onClose={closeEffectSheet}>
      <header className="sheet-head">
        <div>
          <h2 id="effect-title">{effect && effectName(effect)}</h2>
          <p>
            {effect?.switchable
              ? "Effet interne de Voicemeeter, en parallèle du son direct."
              : "Effet externe : Voicemeeter l'envoie et le reprend sur un pilote ASIO relié à la sortie A1."}
          </p>
        </div>
        <button type="button" id="effect-close" className="sheet-close" aria-label="Fermer" onClick={closeEffectSheet}>Fermer</button>
      </header>
      {effect && effectIndex !== null && (
        <>
          {effect.switchable && (
            <button type="button" id="effect-on" className="toggle effect-switch" aria-pressed={effect.on} onClick={() => toggleEffect(effectIndex)}>
              {effect.on ? "Effet allumé" : "Effet arrêté"}
            </button>
          )}
          <div className="effect-levels">
            <section aria-labelledby="effect-sends-title">
              <h3 id="effect-sends-title">Envoi des entrées</h3>
              {senders.map(index => <LevelRow key={index} side="send" channel={strips[index]} channelIndex={index} effectIndex={effectIndex} />)}
              <p className="settings-hint">Seules les entrées matérielles ont un envoi : les entrées virtuelles n'en ont pas dans Voicemeeter.</p>
            </section>
            <section aria-labelledby="effect-returns-title">
              <h3 id="effect-returns-title">Retour vers les sorties</h3>
              {receivers.map(index => <LevelRow key={index} side="return" channel={buses[index]} channelIndex={index} effectIndex={effectIndex} />)}
            </section>
          </div>
        </>
      )}
    </Dialog>
  );
}
