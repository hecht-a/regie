import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { getJSON, post } from "../api";
import { useInk } from "../hooks/useInk";
import { usePagePalette } from "../hooks/usePagePalette";
import { useCoverTint } from "../hooks/useCoverTint";
import { colorProps } from "../lib/color";
import { GAIN_MAX, GAIN_MIN, displayName, formatGain } from "../lib/format";
import { createLatestSender } from "../lib/latest";
import { kelvins, MIREK_MAX, MIREK_MIN, pulseMacro } from "../macros";
import { meterRef } from "../meters";
import { flushGain, holdChannel, releaseChannel, setGain } from "../mixer";
import { useStore } from "../store";
import type { AppSound, Bank, Macro } from "../types";
import { Glyph } from "./Glyph";
import { openSheet, report } from "../ui";
import { TrackProgress } from "./TrackProgress";
import { TrackTitle } from "./TrackTitle";
import { glassHost, Lens, useGlassSkin } from "./Lens";

// Cases du pavé qui ne sont pas des boutons : elles montrent une valeur en direct (le
// morceau en cours, le niveau d'une voie, la charge du PC) ou portent un curseur (le
// niveau d'une voie, le volume d'une application).

const bankOf = (target: string): Bank => (target === "bus" ? "buses" : "strips");
// Les commandes de la case vont au lecteur qu'elle montre, pas à celui que Windows choisirait.
const pressMedia = (key: string) => { post("/api/media", { key }).catch(report); };
const choosePlayer = (player: string) => { post("/api/media/player", { player }).catch(report); };

// `cover` : la teinte de la pochette, que prend une case « morceau en cours » sans couleur à elle.
export function Shell({ macro, kind, cover, children }: { macro: Macro; kind: string; cover?: string; children: React.ReactNode }) {
  const palette = usePagePalette(macro.page);
  const ref = useInk<HTMLDivElement>(macro.color, palette);
  // Une case suit les angles vifs du pavé ; en gélule, son contenu serait rogné.
  const square = useStore(state => state.padShape === "square");
  // Sur un pavé teinté, la case l'est aussi : sa couleur en voile, pas en aplat.
  const tinted = useStore(state => state.padStyle === "tinted");
  const glass = useGlassSkin();
  return (
    <div ref={ref} className="macro-live" data-live={kind} data-style={tinted ? "tinted" : undefined} data-size={macro.size || undefined} data-shape={square ? "square" : undefined} data-palette={palette} data-cover={cover ? "" : undefined} style={cover ? { "--cover": cover } as CSSProperties : undefined} {...colorProps(macro.color)} {...glassHost(glass)}>
      <Lens material={macro.color || cover ? "tinted" : "clear"} />
      {children}
    </div>
  );
}

// ───────────── Morceau en cours ─────────────

function PlayingCell({ macro }: { macro: Macro }) {
  const track = useStore(state => state.playing);
  const cover = useCoverTint(track?.found ? track.picture : undefined);
  if (!track?.found) {
    return (
      <Shell macro={macro} kind="playing">
        <span className="live-text"><strong>{macro.label}</strong><small>Rien en lecture sur le PC</small></span>
      </Shell>
    );
  }
  const players = track.players ?? [];
  return (
    <Shell macro={macro} kind="playing" cover={cover}>
      {/* Plusieurs lecteurs ouverts : on choisit lequel la case montre et commande. */}
      {players.length > 1 && (
        <span className="live-players" role="group" aria-label="Lecteur montré">
          {players.map(player => (
            <button key={player.id} type="button" data-playing={player.playing} aria-pressed={player.id === track.player} aria-label={`${player.name}, ${player.playing ? "en lecture" : "en pause"}`} onClick={() => choosePlayer(player.id)}>
              <span>{player.name}</span>
            </button>
          ))}
        </span>
      )}
      {track.picture
        ? <img className="live-cover" alt="" draggable={false} src={`/api/nowplaying/picture?v=${track.picture}`} />
        : <span className="live-cover" aria-hidden="true"><Glyph name="music" /></span>}
      <span className="live-text">
        <strong id={`playing-title-${macro.id}`}><TrackTitle title={track.title || "Sans titre"} /></strong>
        <small>{[track.artist, track.playing ? "" : "en pause"].filter(Boolean).join(" · ")}</small>
      </span>
      <span className="live-keys" role="group" aria-label="Commandes de lecture">
        <button type="button" data-key="previous" aria-label="Piste précédente" onClick={() => pressMedia("previous")}><Glyph name="skip-back" /></button>
        {/* Lecture ou pause : l'action de la case elle-même. */}
        <button type="button" data-key="playPause" aria-label={track.playing ? "Pause" : "Lecture"} aria-pressed={track.playing} onClick={() => pulseMacro(macro.id)}><Glyph name={track.playing ? "pause" : "play"} /></button>
        <button type="button" data-key="next" aria-label="Piste suivante" onClick={() => pressMedia("next")}><Glyph name="skip-forward" /></button>
      </span>
      {track.duration > 0 && <TrackProgress track={track} layout="cell" />}
    </Shell>
  );
}

// ───────────── Niveau d'une voie, charge du PC ─────────────

function LevelCell({ macro }: { macro: Macro }) {
  const target = macro.channels?.[0];
  const bank = bankOf(target?.target ?? "strip");
  const index = target?.index ?? 0;
  const channel = useStore(state => state.view[bank][index]);
  const meter = useMemo(() => meterRef(bank, index), [bank, index]);
  if (!channel) return <Shell macro={macro} kind="level"><span className="live-text"><strong>{macro.label}</strong><small>Voie absente</small></span></Shell>;
  return (
    <Shell macro={macro} kind="level">
      {/* Toucher la case ouvre le panneau de la voie. */}
      <button type="button" className="live-open" data-muted={channel.mute} aria-label={`Détails de ${displayName(channel)}`} onClick={() => openSheet(bank, index)}>
        <span className="live-text"><strong>{macro.label}</strong><small>{channel.mute ? "coupée" : formatGain(channel.gain)}</small></span>
        <span ref={meter} className="live-meter"><span className="live-meter-level" /></span>
      </button>
    </Shell>
  );
}

function SystemCell({ macro }: { macro: Macro }) {
  const system = useStore(state => state.system);
  const bar = (label: string, value: number | undefined) => (
    <span className="live-gauge">
      <small>{label}</small>
      <span className="live-bar" style={{ "--share": (value ?? 0) / 100 } as CSSProperties} />
      <strong>{value === undefined ? "—" : `${value} %`}</strong>
    </span>
  );
  return (
    <Shell macro={macro} kind="system">
      <span className="live-text"><strong>{macro.label}</strong></span>
      {bar("Processeur", system?.cpu)}
      {bar("Mémoire", system?.memory)}
    </Shell>
  );
}

export function ValueCell({ macro }: { macro: Macro }) {
  if (macro.value === "playing") return <PlayingCell macro={macro} />;
  if (macro.value === "level") return <LevelCell macro={macro} />;
  return <SystemCell macro={macro} />;
}

// ───────────── Curseurs ─────────────

function ChannelFader({ macro }: { macro: Macro }) {
  const target = macro.channels?.[0];
  const bank = bankOf(target?.target ?? "strip");
  const index = target?.index ?? 0;
  const channel = useStore(state => state.view[bank][index]);
  if (!channel) return <Shell macro={macro} kind="fader"><span className="live-text"><strong>{macro.label}</strong><small>Voie absente</small></span></Shell>;
  // Pendant le glissé, l'affichage suit le doigt ; l'état du PC reprend la main au relâchement.
  const release = () => {
    flushGain(bank, index);
    releaseChannel(bank, index);
  };
  return (
    <Shell macro={macro} kind="fader">
      <span className="live-text"><strong>{macro.label}</strong><small>{channel.mute ? "coupée" : formatGain(channel.gain)}</small></span>
      <input
        type="range"
        min={GAIN_MIN}
        max={GAIN_MAX}
        step={0.5}
        aria-label={`Niveau de ${displayName(channel)}`}
        value={channel.gain}
        onPointerDown={() => holdChannel(bank, index)}
        onChange={event => setGain(bank, index, Number(event.target.value))}
        onPointerUp={release}
        onPointerCancel={release}
        onKeyUp={release}
      />
    </Shell>
  );
}

// Volume des applications : une seule relecture pour tous les curseurs à l'écran.
const SOUND_REFRESH_MS = 1500;
const SOUND_ECHO_MS = 1500;
const WHITE_MIDDLE = 326;     // entre le blanc le plus froid et le plus chaud
const LIGHT_ECHO_MS = 2500;   // un groupe n'est commandé qu'une fois par seconde, puis le pont redit son état
const soundWatchers = new Set<(apps: AppSound[]) => void>();
let soundTimer: ReturnType<typeof setInterval> | undefined;
let lastSounds: AppSound[] = [];

function refreshSounds() {
  getJSON<{ apps: AppSound[] }>("/api/appvolumes").then(({ apps }) => {
    lastSounds = apps;
    for (const watcher of soundWatchers) watcher(apps);
  }).catch(() => { /* le PC ne répond pas un instant : la prochaine relecture suffira */ });
}

function useAppSound(id: string) {
  const [app, setApp] = useState<AppSound | undefined>(() => lastSounds.find(other => other.id === id));
  useEffect(() => {
    const watch = (apps: AppSound[]) => setApp(apps.find(other => other.id === id));
    soundWatchers.add(watch);
    if (soundWatchers.size === 1) {
      refreshSounds();
      soundTimer = setInterval(refreshSounds, SOUND_REFRESH_MS);
    }
    return () => {
      soundWatchers.delete(watch);
      if (soundWatchers.size === 0) clearInterval(soundTimer);
    };
  }, [id]);
  return app;
}

const sendSound = createLatestSender<{ id: string; volume: number; mute: boolean }>(request => post("/api/appvolume", request), report);

function SoundFader({ macro }: { macro: Macro }) {
  const id = macro.sound ?? "";
  const app = useAppSound(id);
  const [moved, setMoved] = useState<number | null>(null);   // valeur du doigt, le temps que le PC la confirme
  useEffect(() => {
    if (moved === null) return;
    const timer = setTimeout(() => setMoved(null), SOUND_ECHO_MS);
    return () => clearTimeout(timer);
  }, [moved]);
  if (!app) {
    return <Shell macro={macro} kind="fader"><span className="live-text"><strong>{macro.label}</strong><small>Ne joue pas en ce moment</small></span></Shell>;
  }
  const percent = Math.round((moved ?? app.volume) * 100);
  return (
    <Shell macro={macro} kind="fader">
      <span className="live-text"><strong>{macro.label}</strong><small>{app.mute ? "coupée" : `${percent} %`}</small></span>
      <input
        type="range"
        min={0}
        max={100}
        step={5}
        aria-label={`Volume de ${app.name}`}
        value={percent}
        onChange={event => {
          const volume = Number(event.target.value) / 100;
          setMoved(volume);
          sendSound(id, { id, volume, mute: app.mute });
        }}
      />
    </Shell>
  );
}

const sendLight = createLatestSender<{ ref: string; on: boolean; brightness?: number; mirek?: number }>(request => post("/api/lights/set", request), report);

// Luminosité d'une lampe ou d'une pièce, ou température de son blanc. Bouger le curseur l'allume ; le pont ne commande
// un groupe qu'une fois par seconde, la dernière position du doigt est toujours envoyée.
function LightFader({ macro }: { macro: Macro }) {
  const ref = macro.light ?? "";
  const white = macro.value === "warmth";
  const target = useStore(state => state.lights.targets.find(other => other.ref === ref));
  const [moved, setMoved] = useState<number | null>(null);   // valeur du doigt, le temps que le pont la confirme
  useEffect(() => {
    if (moved === null) return;
    const timer = setTimeout(() => setMoved(null), LIGHT_ECHO_MS);
    return () => clearTimeout(timer);
  }, [moved]);
  if (!target) {
    return <Shell macro={macro} kind="fader"><span className="live-text"><strong>{macro.label}</strong><small>Lumière indisponible</small></span></Shell>;
  }
  // Un groupe ne dit pas son blanc : le curseur part du milieu.
  const value = moved ?? (white ? target.mirek || WHITE_MIDDLE : target.brightness);
  const caption = white ? (moved === null && !target.mirek ? "blanc" : kelvins(value)) : `${value} %`;
  return (
    <Shell macro={macro} kind="fader">
      <span className="live-text"><strong>{macro.label}</strong><small>{moved === null && !target.on ? "éteinte" : caption}</small></span>
      <input
        type="range"
        min={white ? MIREK_MIN : 1}
        max={white ? MIREK_MAX : 100}
        step={1}
        aria-label={white ? `Blanc de ${target.name}, du plus froid au plus chaud` : `Luminosité de ${target.name}`}
        value={value}
        onChange={event => {
          const wanted = Number(event.target.value);
          setMoved(wanted);
          sendLight(ref, white ? { ref, on: true, mirek: wanted } : { ref, on: true, brightness: wanted });
        }}
      />
    </Shell>
  );
}

export function FaderCell({ macro }: { macro: Macro }) {
  if (macro.light) return <LightFader macro={macro} />;
  return macro.sound ? <SoundFader macro={macro} /> : <ChannelFader macro={macro} />;
}
