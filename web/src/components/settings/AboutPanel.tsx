import { useCallback, useEffect, useState } from "react";
import { errorMessage, getJSON, post, postForJSON } from "../../api";
import { useConsoleLayout } from "../../hooks/useMediaQuery";
import { useSecondTap } from "../../hooks/useSecondTap";
import { useStore } from "../../store";
import type { AutostartState, Check, UpdateStatus } from "../../types";
import { report, showToast } from "../../ui";
import { Toggle } from "../Controls";
import { LightsPanel } from "./LightsPanel";
import { SecureAccess } from "./SecureAccess";

function describeUpdate(update: UpdateStatus) {
  const current = `Version ${update.current}`;
  if (!update.enabled) return `${current}. Mise à jour automatique indisponible : ${update.reason}.`;
  if (update.error) return `${current}. Vérification impossible : ${update.error}`;
  if (update.available) return `${current}. La version ${update.latest} est disponible.`;
  return `${current}, à jour.`;
}

const CHECK_MARKS: Record<Check["status"], string> = { ok: "✓", warn: "!", fail: "✕" };
const CHECK_LABELS: Record<Check["status"], string> = { ok: "réussi", warn: "à savoir", fail: "en échec" };

// Diagnostic : ce que le Voicemeeter et le PC acceptent réellement, essai par essai, et
// le journal du serveur.
function Diagnostic() {
  const [checks, setChecks] = useState<Check[] | null>(null);
  const [running, setRunning] = useState(false);
  const [log, setLog] = useState<string | null>(null);
  const run = async () => {
    setRunning(true);
    try {
      const { checks: results } = await postForJSON<{ checks: Check[] }>("/api/diagnostic");
      setChecks(results);
    } catch (error) {
      report(error);
    } finally {
      setRunning(false);
    }
  };
  const showLog = () => {
    fetch("/api/log")
      .then(async response => {
        if (!response.ok) throw new Error(await response.text());
        return response.text();
      })
      .then(setLog)
      .catch(report);
  };
  const count = (status: Check["status"]) => (checks ?? []).filter(check => check.status === status).length;
  const groups = [...new Set((checks ?? []).map(check => check.group))];
  return (
    <>
      <h3>Diagnostic</h3>
      <p className="settings-hint">Essaie chaque fonction de Régie sur ton Voicemeeter et ton PC. Les essais d'écriture relisent un réglage et le réécrivent à l'identique : rien ne change dans ton mixage.</p>
      <div className="settings-actions">
        <button type="button" id="diagnostic-run" className="sheet-action" disabled={running} onClick={() => void run()}>
          {running ? "Essais en cours…" : checks ? "Relancer le diagnostic" : "Lancer le diagnostic"}
        </button>
        <button type="button" id="log-show" className="sheet-action" onClick={log === null ? showLog : () => setLog(null)}>
          {log === null ? "Voir le journal" : "Masquer le journal"}
        </button>
      </div>
      {checks && (
        <>
          <p id="diagnostic-summary" className="settings-hint" role="status">
            {count("ok")} réussis, {count("warn")} à savoir, {count("fail")} en échec.
          </p>
          <div id="diagnostic-list" className="diagnostic">
            {groups.map(group => (
              <section key={group}>
                <h4>{group}</h4>
                <ul>
                  {checks.filter(check => check.group === group).map(check => (
                    <li key={check.name} data-status={check.status}>
                      <span className="diagnostic-mark" role="img" aria-label={CHECK_LABELS[check.status]}>{CHECK_MARKS[check.status]}</span>
                      <strong>{check.name}</strong>
                      <span className="diagnostic-detail">{check.detail}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </>
      )}
      {log !== null && <pre id="log-text" className="log-text" tabIndex={0}>{log || "Le journal est vide."}</pre>}
    </>
  );
}

const AUTOSTART_TEXTS: Record<AutostartState, string> = {
  on: "Régie démarre avec le PC, sans fenêtre.",
  off: "Régie ne démarre pas toute seule : il faut la lancer à la main.",
  disabled: "Windows l'a désactivé (Gestionnaire des tâches, onglet Démarrage) : rallume l'interrupteur pour le réactiver.",
  elsewhere: "L'inscription vise un autre fichier que celui qui tourne : rallume l'interrupteur pour la corriger.",
  unknown: "Disponible sous Windows seulement.",
};

// Lancement à l'ouverture de session Windows : son état, relu à chaque ouverture des
// réglages, et l'interrupteur qui l'active ou le retire.
function Autostart() {
  const open = useStore(state => state.settings.open);
  const [state, setState] = useState<AutostartState | null>(null);
  const read = useCallback(() => {
    getJSON<{ state: AutostartState }>("/api/autostart").then(({ state: found }) => setState(found)).catch(report);
  }, []);
  useEffect(() => {
    if (open) read();
  }, [open, read]);
  const change = (enabled: boolean) => {
    post("/api/autostart", { enabled })
      .then(() => showToast(enabled ? "Régie démarrera avec le PC" : "Régie ne démarrera plus avec le PC"))
      .catch(report)
      .finally(read);
  };
  return (
    <>
      <h3>Démarrage</h3>
      <label className="editor-line switch-line">
        <span className="editor-line-text">
          <b>Lancer Régie à l'ouverture de session Windows</b>
          <small id="autostart-status" role="status">{state === null ? "Lecture en cours…" : AUTOSTART_TEXTS[state]}</small>
        </span>
        <Toggle id="autostart" label="Lancer Régie à l'ouverture de session Windows" checked={state === "on"} disabled={state === null || state === "unknown"} onChange={change} />
      </label>
    </>
  );
}

// Rubrique « Régie » : version installée, mise à jour, démarrage, relance du moteur audio, diagnostic.
export function AboutPanel() {
  const wide = useConsoleLayout();
  const open = useStore(state => state.settings.open);
  const [status, setStatus] = useState("Vérification de la version…");
  const [checking, setChecking] = useState(false);
  const [available, setAvailable] = useState(false);
  const [applyArmed, pressApply] = useSecondTap();
  const [restartArmed, pressRestart] = useSecondTap();

  // Interroge le PC, qui demande lui-même à GitHub s'il existe une version plus récente.
  // Le PC garde la réponse quelques minutes ; `force` lui fait reposer la question.
  const refreshUpdate = useCallback(async (force: boolean) => {
    setAvailable(false);
    setChecking(true);
    if (force) setStatus("Vérification en cours…");
    try {
      const update = force
        ? await postForJSON<UpdateStatus>("/api/update/check")
        : await getJSON<UpdateStatus>("/api/update");
      setStatus(describeUpdate(update));
      setAvailable(update.enabled && !update.error && update.available);
    } catch (error) {
      setStatus(`Vérification impossible : ${errorMessage(error)}`);
    } finally {
      setChecking(false);
    }
  }, []);

  // Chaque ouverture des réglages repose la question au PC.
  useEffect(() => {
    if (open) void refreshUpdate(false);
  }, [open, refreshUpdate]);

  const applyUpdate = async () => {
    setAvailable(false);
    setStatus("Téléchargement et installation en cours…");
    try {
      const { version } = await postForJSON<{ version: string }>("/api/update/apply");
      // Le PC relance Régie : la connexion se coupe un instant puis revient d'elle-même.
      setStatus(`Version ${version} installée. Régie redémarre…`);
    } catch (error) {
      setStatus(`Mise à jour impossible : ${errorMessage(error)}`);
    }
  };

  const restartEngine = () => {
    post("/api/engine/restart", {}).then(() => showToast("Redémarrage du moteur audio demandé")).catch(report);
  };

  return (
    <>
      <h3>Version</h3>
      <p id="update-status" className="settings-hint" role="status">{status}</p>
      <div className="settings-actions">
        <button type="button" id="update-check" className="sheet-action" disabled={checking} onClick={() => void refreshUpdate(true)}>
          Vérifier les mises à jour
        </button>
        <button
          type="button"
          id="update-apply"
          className="sheet-action"
          hidden={!available}
          data-armed={applyArmed}
          onClick={() => { if (pressApply()) void applyUpdate(); }}
        >
          {applyArmed ? "Redémarrer Régie ?" : "Installer la mise à jour"}
        </button>
      </div>
      <Autostart />
      <SecureAccess />
      {!wide && <LightsPanel />}
      <h3>Voicemeeter</h3>
      <p className="settings-hint">À utiliser quand un périphérique audio a décroché. Le son se coupe un instant.</p>
      <button
        type="button"
        id="engine-restart"
        className="sheet-action"
        data-armed={restartArmed}
        onClick={() => { if (pressRestart()) restartEngine(); }}
      >
        {restartArmed ? "Couper le son un instant ?" : "Redémarrer le moteur audio"}
      </button>
      <Diagnostic />
    </>
  );
}
