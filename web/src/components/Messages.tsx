import { useEffect, useRef, useState } from "react";
import { getJSON } from "../api";
import { readFlag, STORAGE_KEYS, storeFlag } from "../lib/storage";
import { useStore } from "../store";
import type { PairingLink } from "../types";
import { openSettings, setReordering } from "../ui";

const QR_QUIET_ZONE = 4;   // marge blanche réglementaire, en modules
const PAIRING_HASH = "#appairage";   // l'icône de Régie, sur le PC, ouvre la page sur le QR code en grand

// Bandeau des états durables (Voicemeeter arrêté, PC injoignable).
function Notice() {
  const notice = useStore(state => state.notice);
  return <p id="notice" className="notice" role="alert" hidden={!notice}>{notice}</p>;
}

// Le message d'accueil ne s'affiche que sur une installation encore vierge (ni scène ni
// bouton macro), et plus jamais sur cet appareil une fois refermé.
function Welcome() {
  const [dismissed, setDismissed] = useState(() => readFlag(STORAGE_KEYS.welcomeDismissed));
  const pristine = useStore(state => state.server !== null && state.server.scenes.length === 0 && state.server.macros.length === 0);
  const dismiss = () => {
    // Stockage indisponible : le message est au moins masqué jusqu'au rechargement.
    storeFlag(STORAGE_KEYS.welcomeDismissed, true);
    setDismissed(true);
  };
  return (
    <section id="welcome" className="welcome" hidden={dismissed || !pristine} aria-labelledby="welcome-title">
      <div>
        <h2 id="welcome-title">Bienvenue dans Régie</h2>
        <p>Glisse un fader pour régler une voie, touche son nom pour la colorer ou choisir ses sorties. Les scènes et les boutons macro se créent dans les réglages.</p>
      </div>
      <div className="welcome-actions">
        <button
          type="button"
          id="welcome-help"
          onClick={() => {
            dismiss();
            openSettings("help");
          }}
        >
          Voir les gestes
        </button>
        <button type="button" id="welcome-dismiss" onClick={dismiss}>Compris</button>
      </div>
    </section>
  );
}

// Dessine un QR code (lignes de '0' et '1') : fond blanc et marge, quel que soit le thème.
function QRCode({ rows }: { rows: string[] }) {
  if (rows.length === 0) return null;
  const size = rows.length + 2 * QR_QUIET_ZONE;
  const modules = rows.flatMap((row, y) => [...row].flatMap((module, x) => (module === "1" ? [`M${x} ${y}h1v1h-1z`] : [])));
  return (
    <svg
      className="qr"
      role="img"
      aria-label="QR code du lien"
      shapeRendering="crispEdges"
      viewBox={`${-QR_QUIET_ZONE} ${-QR_QUIET_ZONE} ${size} ${size}`}
    >
      <rect fill="#fff" x={-QR_QUIET_ZONE} y={-QR_QUIET_ZONE} width={size} height={size} />
      <path fill="#000" d={modules.join("")} />
    </svg>
  );
}

function PairingItem({ link }: { link: PairingLink }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link.url);
      setCopied(true);
    } catch {
      // Copie refusée par le navigateur : le bouton reste sur « Copier », et le lien
      // affiché à côté se sélectionne à la main.
    }
  };
  return (
    <li>
      <QRCode rows={link.qr ?? []} />
      <code>{link.url}</code>
      <button type="button" onClick={copy}>{copied ? "Copié" : "Copier"}</button>
    </li>
  );
}

// Le QR code en grand, par-dessus la page : demandé depuis l'icône de Régie sur le PC.
function LargePairing({ links, onClose }: { links: PairingLink[]; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  return (
    <dialog ref={ref} id="pairing-large" className="pairing-large" aria-labelledby="pairing-large-title" onClose={onClose}>
      <h2 id="pairing-large-title">Relier une tablette ou un téléphone</h2>
      <p>Scanne ce QR code avec l'appareil photo, sur le même réseau que ce PC, puis ajoute la page à l'écran d'accueil.</p>
      {links.map(link => (
        <div key={link.url} className="pairing-large-link">
          <QRCode rows={link.qr ?? []} />
          <code>{link.url}</code>
        </div>
      ))}
      <button type="button" id="pairing-large-close" onClick={() => ref.current?.close()}>Fermer</button>
    </dialog>
  );
}

// Sur le PC uniquement : affiche les liens à ouvrir sur la tablette ou le téléphone.
function Pairing() {
  const [links, setLinks] = useState<PairingLink[]>([]);
  const [large, setLarge] = useState(() => location.hash === PAIRING_HASH);
  useEffect(() => {
    const read = () => setLarge(location.hash === PAIRING_HASH);
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  // Refermé, le QR code ne revient pas au rechargement de la page.
  const closeLarge = () => {
    history.replaceState(null, "", location.pathname + location.search);
    setLarge(false);
  };
  useEffect(() => {
    let cancelled = false;
    getJSON<{ links?: PairingLink[] | null }>("/api/info")
      .then(info => {
        if (!cancelled) setLinks(info.links ?? []);
      })
      .catch(() => {
        // Sans liens, la section reste masquée : ce n'est qu'une aide à l'installation,
        // la console fonctionne sans elle et n'a pas à signaler cet échec.
      });
    return () => { cancelled = true; };
  }, []);
  return (
    <>
    <section id="pairing" className="pairing" hidden={links.length === 0} aria-labelledby="pairing-title">
      <div>
        <h2 id="pairing-title">Sur la tablette ou le téléphone</h2>
        <p>Scanne le QR code ou ouvre le lien, puis ajoute la page à l'écran d'accueil.</p>
      </div>
      <ul id="pairing-links">
        {links.map(link => <PairingItem key={link.url} link={link} />)}
      </ul>
    </section>
    {/* Hors de la section : elle se montre même quand les liens du haut de page sont masqués. */}
    {large && links.length > 0 && <LargePairing links={links} onClose={closeLarge} />}
    </>
  );
}

export function Messages() {
  return (
    <div className="messages">
      <Notice />
      <Welcome />
      <Pairing />
    </div>
  );
}

// Barre affichée pendant la réorganisation des voies.
export function ReorderBar() {
  const reordering = useStore(state => state.reordering);
  return (
    <div id="reorder-bar" className="reorder-bar" hidden={!reordering}>
      <span>Glisse une voie pour la déplacer.</span>
      <button type="button" id="reorder-done" onClick={() => setReordering(false)}>Terminé</button>
    </div>
  );
}
