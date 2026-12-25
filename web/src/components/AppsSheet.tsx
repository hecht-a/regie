import { useEffect, useRef, useState } from "react";
import { errorMessage, getJSON, post } from "../api";
import { createLatestSender } from "../lib/latest";
import { useStore } from "../store";
import type { AppSound } from "../types";
import { closeApps, report } from "../ui";
import { Dialog } from "./Dialog";

// Volume des applications du PC : la liste du mélangeur de volume de Windows, détectée
// toute seule. Elle est relue tant que la fenêtre est ouverte, car une application y
// entre quand elle commence à jouer du son, et son volume peut changer sur le PC.

const REFRESH_MS = 2000;
const VOLUME_STEP = 5;      // pas du curseur, en pour cent
const ECHO_MS = 1500;       // après un réglage, la valeur du doigt l'emporte sur celle relue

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

function AppLine({ app, onChange }: { app: AppSound; onChange: (next: AppSound) => void }) {
  const percent = Math.round(app.volume * 100);
  return (
    <li className="apps-line" data-app={app.id} data-muted={app.mute} data-active={app.active}>
      <Icon id={app.id} />
      <span className="apps-name">
        <strong>{app.name}</strong>
        {!app.active && <small>en pause</small>}
      </span>
      <input
        type="range"
        min={0}
        max={100}
        step={VOLUME_STEP}
        aria-label={`Volume de ${app.name}`}
        value={percent}
        onChange={event => onChange({ ...app, volume: Number(event.target.value) / 100 })}
      />
      <output>{percent} %</output>
      <button type="button" className="toggle mute" aria-pressed={app.mute} aria-label={`Couper ${app.name}`} onClick={() => onChange({ ...app, mute: !app.mute })}>Mute</button>
    </li>
  );
}

export function AppsSheet() {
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
    <Dialog id="apps" className="sheet apps-sheet" labelledBy="apps-title" open={open} onClose={closeApps}>
      <header className="sheet-head">
        <div>
          <h2 id="apps-title">Applications du PC</h2>
          <p>Le volume de chacune, sans toucher aux autres.</p>
        </div>
        <button type="button" id="apps-close" className="sheet-close" aria-label="Fermer" onClick={closeApps}>Fermer</button>
      </header>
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
      <p className="sheet-hint">C'est le mélangeur de volume de Windows : une application y apparaît quand elle commence à jouer du son. Son volume est réglé avant d'arriver dans Voicemeeter.</p>
    </Dialog>
  );
}
