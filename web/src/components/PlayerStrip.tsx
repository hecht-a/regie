import { post } from "../api";
import { useTrackPosition } from "../hooks/useTrackPosition";
import { formatClock } from "../lib/format";
import { shortcutMacros } from "../lib/shortcuts";
import { useStore } from "../store";
import type { Macro, Track } from "../types";
import { report } from "../ui";
import { Glyph } from "./Glyph";
import { MacroButton } from "./MacroButton";

// Bandeau du bas, sur tablette : le morceau en cours et trois boutons, sous la main sur
// toutes les pages. Les commandes vont au lecteur que le bandeau montre.

const pressMedia = (key: string) => () => { post("/api/media", { key }).catch(report); };
const choosePlayer = (player: string) => { post("/api/media/player", { player }).catch(report); };

// Où en est le morceau : à part, pour que seule cette ligne se redessine au fil de la lecture.
function Progress({ track }: { track: Track }) {
  const position = useTrackPosition();
  return (
    <div
      className="strip-progress"
      role="progressbar"
      aria-label="Avancement du morceau"
      aria-valuemin={0}
      aria-valuemax={Math.round(track.duration / 1000)}
      aria-valuenow={Math.floor(position / 1000)}
      aria-valuetext={`${formatClock(position)} sur ${formatClock(track.duration)}`}
    >
      <small>{formatClock(position)}</small>
      <span className="strip-progress-bar"><span style={{ transform: `scaleX(${position / track.duration})` }} /></span>
      <small>{formatClock(track.duration)}</small>
    </div>
  );
}

function Player({ track }: { track: Track }) {
  const players = track.players ?? [];
  return (
    <>
      {track.picture
        ? <img className="strip-cover" alt="" draggable={false} src={`/api/nowplaying/picture?v=${track.picture}`} />
        : <span className="strip-cover" aria-hidden="true"><Glyph name="music" /></span>}
      <p className="strip-text">
        <strong id="strip-title">{track.title || "Sans titre"}</strong>
        <small>{[track.artist, track.playing ? "" : "en pause"].filter(Boolean).join(" · ")}</small>
      </p>
      <div id="strip-keys" className="strip-keys" role="group" aria-label="Commandes de lecture">
        <button type="button" data-key="previous" aria-label="Piste précédente" onClick={pressMedia("previous")}><Glyph name="skip-back" /></button>
        <button type="button" data-key="playPause" aria-label={track.playing ? "Pause" : "Lecture"} aria-pressed={track.playing} onClick={pressMedia("playPause")}><Glyph name={track.playing ? "pause" : "play"} /></button>
        <button type="button" data-key="next" aria-label="Piste suivante" onClick={pressMedia("next")}><Glyph name="skip-forward" /></button>
      </div>
      {track.duration > 0 ? <Progress track={track} /> : <span className="strip-space" />}
      {/* Plusieurs lecteurs ouverts : on choisit lequel le bandeau montre et commande. */}
      {players.length > 1 && (
        <div id="strip-players" className="strip-players" role="group" aria-label="Lecteur montré">
          {players.map(player => (
            <button key={player.id} type="button" data-playing={player.playing} aria-pressed={player.id === track.player} aria-label={`${player.name}, ${player.playing ? "en lecture" : "en pause"}`} onClick={() => choosePlayer(player.id)}>
              {player.name}
            </button>
          ))}
        </div>
      )}
    </>
  );
}

const NO_MACROS: Macro[] = [];

function Shortcuts() {
  const macros = useStore(state => state.server?.macros) ?? NO_MACROS;
  const chosen = useStore(state => state.shortcuts);
  const shown = shortcutMacros(macros, chosen);
  if (shown.length === 0) return null;
  return (
    <div id="shortcuts" className="shortcuts" role="group" aria-label="Raccourcis">
      {shown.map(macro => <MacroButton key={macro.id} macro={macro} />)}
    </div>
  );
}

export function PlayerStrip() {
  const track = useStore(state => state.playing);
  const blocked = useStore(state => state.stale || state.locked);
  return (
    <footer id="player-strip" className="player-strip" inert={blocked}>
      {track?.found
        ? <Player track={track} />
        : <p className="strip-idle"><Glyph name="music" outline />Rien en lecture sur le PC</p>}
      <Shortcuts />
    </footer>
  );
}
