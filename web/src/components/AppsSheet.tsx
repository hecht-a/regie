import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { errorMessage, getJSON, post } from "../api";
import { useConsoleLayout } from "../hooks/useMediaQuery";
import { displayName, formatGain, GAIN_MAX, GAIN_MIN } from "../lib/format";
import { createLatestSender } from "../lib/latest";
import { meterRef } from "../meters";
import { flushGain, holdChannel, releaseChannel, setGain, toggle, visibleOrder } from "../mixer";
import { useStore } from "../store";
import type { AppSound } from "../types";
import { closeApps, report } from "../ui";
import { Glyph } from "./Glyph";
import { Surface } from "./Surface";

// Volume des applications du PC : la liste du mélangeur de volume de Windows, détectée
// toute seule. Elle est relue plusieurs fois par seconde tant que la fenêtre est ouverte :
// une application y entre quand elle commence à jouer du son, son volume peut changer sur
// le PC, et chaque ligne montre le niveau de ce qu'elle joue. Sur tablette c'est une page,
// qui commence par la sortie d'écoute : le volume d'ensemble, à côté de celui de chacune.

const REFRESH_MS = 300;
const LEVEL_FLOOR_DB = -60;   // en dessous, la barre de niveau est vide
const VOLUME_STEP = 5;      // pas du curseur, en pour cent
const ECHO_MS = 1500;       // après un réglage, la valeur du doigt l'emporte sur celle relue
const MONITOR_STEP_DB = 0.5;

interface VolumeRequest {
  id: string;
  volume: number;
  mute: boolean;
}

// Un curseur qui glisse n'inonde pas le PC : seul le dernier réglage d'une application attend.
const sendVolume = createLatestSender<VolumeRequest>(request => post("/api/appvolume", request), report);
const iconUrl = (id: string) => `/api/appvolumes/icon?id=${encodeURIComponent(id)}`;

// Icône du programme. Windows n'en donne pas toujours : le nom suffit alors.
function Icon({ id }: { id: string }) {
  const [missing, setMissing] = useState(false);
  if (missing) return <span className="apps-icon" />;
  return <img className="apps-icon" alt="" loading="lazy" draggable={false} src={iconUrl(id)} onError={() => setMissing(true)} />;
}

// Le niveau arrive en amplitude, de 0 à 1 : la barre le montre en décibels, comme les
// vumètres des voies.
function levelShare(peak: number) {
  if (peak <= 0) return 0;
  return Math.min(1, Math.max(0, 1 - (20 * Math.log10(peak)) / LEVEL_FLOOR_DB));
}

function AppLine({ app, onChange }: { app: AppSound; onChange: (next: AppSound) => void }) {
  const percent = Math.round(app.volume * 100);
  return (
    <li className="apps-line" data-app={app.id} data-muted={app.mute} data-active={app.active}>
      <Icon id={app.id} />
      <span className="apps-name">
        <strong>{app.name}</strong>
        {!app.active && <small>en pause</small>}
      </span>
      <span className="apps-slider">
        <input
          type="range"
          min={0}
          max={100}
          step={VOLUME_STEP}
          aria-label={`Volume de ${app.name}`}
          value={percent}
          onChange={event => onChange({ ...app, volume: Number(event.target.value) / 100 })}
        />
        {/* Ce que l'application joue en ce moment. */}
        <span className="apps-level" aria-hidden="true" style={{ "--level": levelShare(app.peak) } as CSSProperties} />
      </span>
      <output>{percent} %</output>
      <button type="button" className="toggle mute" aria-pressed={app.mute} aria-label={`Couper ${app.name}`} onClick={() => onChange({ ...app, mute: !app.mute })}>Mute</button>
    </li>
  );
}

// La sortie d'écoute : la première sortie affichée de la console (A1, d'ordinaire). Son
// fader et son mute sont ceux de la console, à portée sans quitter la page.
function MonitorLine() {
  const index = useStore(state => (state.server ? visibleOrder(state.server, "buses")[0] ?? -1 : -1));
  const bus = useStore(state => (index >= 0 ? state.view.buses[index] : undefined));
  const route = useStore(state => (index >= 0 ? state.server?.routes[index] : undefined));
  const meter = useMemo(() => meterRef("buses", index), [index]);
  if (!bus) return null;
  const settle = () => {
    flushGain("buses", index);
    releaseChannel("buses", index);
  };
  return (
    <div id="apps-monitor" className="apps-line apps-monitor" data-muted={bus.mute}>
      <span className="apps-icon"><Glyph name="headphones" /></span>
      <span className="apps-name">
        <strong>{displayName(bus)}</strong>
        <small>{route} · sortie d'écoute</small>
      </span>
      <span className="apps-slider">
        <input
          type="range"
          min={GAIN_MIN}
          max={GAIN_MAX}
          step={MONITOR_STEP_DB}
          aria-label={`Niveau de ${displayName(bus)}`}
          value={bus.gain}
          onChange={event => {
            // Pendant le glissé, la voie n'écoute plus le serveur : sa valeur est celle du doigt.
            holdChannel("buses", index);
            setGain("buses", index, Number(event.target.value));
          }}
          onPointerUp={settle}
          onPointerCancel={settle}
          onKeyUp={settle}
          onBlur={settle}
        />
        <span ref={meter} className="apps-level" aria-hidden="true" />
      </span>
      <output>{formatGain(bus.gain)}</output>
      <button type="button" className="toggle mute" aria-pressed={bus.mute} aria-label={`Couper ${displayName(bus)}`} onClick={() => toggle("buses", index, "mute")}>Mute</button>
    </div>
  );
}

export function AppsSheet() {
  const wide = useConsoleLayout();
  const open = useStore(state => state.apps);
  const [apps, setApps] = useState<AppSound[] | null>(null);   // null : pas encore lues
  const [failure, setFailure] = useState("");
  const touched = useRef(new Map<string, number>());           // dernier réglage au doigt, par application

  useEffect(() => {
    if (!open) return;
    let current = true;
    const refresh = () => {
      getJSON<{ apps: AppSound[] }>("/api/appvolumes")
        .then(({ apps: read }) => {
          if (!current) return;
          setFailure("");
          // Une application qu'on vient de régler garde la valeur du doigt : la liste relue
          // a pu partir du PC avant que le réglage n'y arrive.
          setApps(shown => read.map(app => {
            const mine = shown?.find(other => other.id === app.id);
            const recent = performance.now() - (touched.current.get(app.id) ?? -Infinity) < ECHO_MS;
            return mine && recent ? { ...app, volume: mine.volume, mute: mine.mute } : app;
          }));
        })
        .catch((error: unknown) => { if (current) setFailure(errorMessage(error)); });
    };
    refresh();
    const timer = setInterval(refresh, REFRESH_MS);
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [open]);

  const change = (next: AppSound) => {
    touched.current.set(next.id, performance.now());
    setApps(shown => (shown ?? []).map(app => (app.id === next.id ? next : app)));
    sendVolume(next.id, { id: next.id, volume: next.volume, mute: next.mute });
  };

  return (
    <Surface id="apps" className="sheet apps-sheet" labelledBy="apps-title" open={open} onClose={closeApps} wide="page">
      {wide ? (
        <>
          <h2 className="group-caption">Écoute</h2>
          <MonitorLine />
          <header className="page-caption">
            <h2 id="apps-title" className="group-caption">Applications du PC</h2>
            <p>Le volume de chacune, sans toucher aux autres.</p>
          </header>
        </>
      ) : (
        <header className="sheet-head">
          <div>
            <h2 id="apps-title">Applications du PC</h2>
            <p>Le volume de chacune, sans toucher aux autres.</p>
          </div>
          <button type="button" id="apps-close" className="sheet-close" aria-label="Fermer" onClick={closeApps}>Fermer</button>
        </header>
      )}
      {failure && <p id="apps-failure" className="sheet-hint" role="alert">Liste indisponible : {failure}</p>}
      {!failure && apps === null && <p className="sheet-hint" role="status">Lecture du mélangeur de Windows…</p>}
      {!failure && apps?.length === 0 && (
        <p id="apps-empty" className="sheet-hint">Aucune application ne joue de son sur le PC pour l'instant. Lance une musique ou un jeu : elle apparaîtra ici.</p>
      )}
      {apps && apps.length > 0 && (
        <ul id="apps-list" className="apps-list">
          {apps.map(app => <AppLine key={app.id} app={app} onChange={change} />)}
        </ul>
      )}
      <p className="sheet-hint">C'est le mélangeur de volume de Windows : une application y apparaît quand elle commence à jouer du son. Son volume est réglé avant d'arriver dans Voicemeeter. La barre sous chaque curseur montre ce que l'application joue.</p>
    </Surface>
  );
}
