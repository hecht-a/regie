import { useCallback, useEffect, useState } from "react";
import { errorMessage, getJSON, post, postForJSON } from "../../api";
import { useSecondTap } from "../../hooks/useSecondTap";
import { useStore } from "../../store";
import type { UpdateStatus } from "../../types";
import { report, showToast } from "../../ui";

function describeUpdate(update: UpdateStatus) {
  const current = `Version ${update.current}`;
  if (!update.enabled) return `${current}. Mise à jour automatique indisponible : ${update.reason}.`;
  if (update.error) return `${current}. Vérification impossible : ${update.error}`;
  if (update.available) return `${current}. La version ${update.latest} est disponible.`;
  return `${current}, à jour.`;
}

// Rubrique « Régie » : version installée, mise à jour, relance du moteur audio.
export function AboutPanel() {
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
    </>
  );
}
