import { useEffect, useState } from "react";
import { getJSON } from "../../api";
import { transferLink } from "../../lib/transfer";
import { useStore } from "../../store";
import { report } from "../../ui";

interface HttpsState {
  available: boolean;
  secure: boolean;
  url?: string;
  certificate?: string;
}

// Connexion sécurisée (HTTPS) : ce qu'il faut faire, une fois, sur une tablette ou un téléphone
// pour qu'il se fie au certificat de Régie. La page s'y rouvre alors en HTTPS, ce qui débloque
// ce que le navigateur réserve aux pages sécurisées, comme garder l'écran allumé.
export function SecureAccess() {
  const open = useStore(state => state.settings.open);
  const [state, setState] = useState<HttpsState | null>(null);
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    getJSON<HttpsState>("/api/https").then(found => { if (!cancelled) setState(found); }).catch(report);
    return () => { cancelled = true; };
  }, [open]);

  const onThisComputer = !state?.secure && window.isSecureContext;
  return (
    <>
      <h3 id="https-title">Connexion sécurisée</h3>
      {state === null && <p className="settings-hint">Lecture en cours…</p>}
      {state && !state.available && <p id="https-status" className="settings-hint" data-https="off">Indisponible sur ce PC : le journal de Régie dit pourquoi.</p>}
      {state?.available && state.secure && (
        <p id="https-status" className="settings-hint" data-https="on" role="status">Cette page est ouverte en connexion sécurisée (HTTPS).</p>
      )}
      {state?.available && onThisComputer && (
        <p id="https-status" className="settings-hint" data-https="local" role="status">
          Sur le PC lui-même, rien à faire. La connexion sécurisée sert aux tablettes et aux téléphones : ouvre cette rubrique sur l'appareil à préparer.
        </p>
      )}
      {state?.available && !state.secure && !onThisComputer && (
        <>
          <p id="https-status" className="settings-hint" data-https="steps" role="status">
            À faire une fois sur cet appareil. Certaines fonctions, comme garder l'écran allumé, ne marchent que sur une page sécurisée.
          </p>
          <ol id="https-steps" className="settings-steps">
            <li>
              <a id="https-certificate" className="sheet-action" href={state.certificate}>Télécharger le certificat</a>
              <small>Dans Safari. Depuis l'icône de l'écran d'accueil, si rien ne se passe, ouvre cette adresse dans Safari : <code>{`${location.origin}${state.certificate ?? ""}`}</code></small>
            </li>
            <li>Dans l'appli Réglages : « Profil téléchargé », puis « Installer ». <small>Dans les minutes qui suivent : l'appareil oublie vite un profil laissé en attente.</small></li>
            <li>Toujours dans Réglages : Général › Informations › Réglages de confiance des certificats, et active la confiance totale pour « Régie ».</li>
            <li>
              <a id="https-open" className="sheet-action" href={state.url ? transferLink(state.url) : undefined}>Ouvrir Régie en connexion sécurisée</a>
              <small>Tes réglages de cet appareil (thème, raccourcis, habillage…) suivent.</small>
            </li>
            <li>Dans Safari, ajoute cette nouvelle page à l'écran d'accueil, puis supprime l'ancienne icône.</li>
          </ol>
          <p className="settings-hint">Le certificat ne vaut que pour ce PC sur ton réseau : il ne peut servir pour aucun site d'Internet.</p>
        </>
      )}
    </>
  );
}
