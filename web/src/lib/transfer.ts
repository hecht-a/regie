import { STORAGE_KEYS } from "./storage";

// Passage en connexion sécurisée. Pour le navigateur, la page en HTTPS est un autre site : elle
// ne voit pas les réglages retenus par la page en HTTP (thème, raccourcis, habillage…). Le lien
// qui y mène les emporte donc dans son ancre, que le serveur ne reçoit jamais, et la page
// d'arrivée les reprend à son ouverture.

const ANCHOR = "#reglages=";
const KNOWN: readonly string[] = Object.values(STORAGE_KEYS);
const ANCHOR_MAX = 8000;   // au-delà, ce n'est pas un lien fabriqué par Régie

// Le lien vers la page sécurisée, avec les réglages de cet appareil.
export function transferLink(url: string): string {
  const settings: Record<string, string> = {};
  try {
    for (const name of KNOWN) {
      const value = localStorage.getItem(name);
      if (value !== null) settings[name] = value;
    }
  } catch {
    // Stockage indisponible : le lien part sans réglages, la page d'arrivée garde ceux d'origine.
  }
  return `${url}${ANCHOR}${encodeURIComponent(JSON.stringify(settings))}`;
}

// Ce que l'ancre apporte, réduit aux réglages que Régie connaît.
export function readTransferred(hash: string): Record<string, string> {
  if (!hash.startsWith(ANCHOR) || hash.length > ANCHOR_MAX) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(decodeURIComponent(hash.slice(ANCHOR.length)));
  } catch {
    return {};   // ancre abîmée : rien à reprendre
  }
  if (typeof parsed !== "object" || parsed === null) return {};
  const settings: Record<string, string> = {};
  for (const [name, value] of Object.entries(parsed)) {
    if (KNOWN.includes(name) && typeof value === "string") settings[name] = value;
  }
  return settings;
}

// À appeler avant tout le reste : les réglages doivent être en place quand l'appli les lit.
export function importTransferred() {
  if (!location.hash.startsWith(ANCHOR)) return;
  const settings = readTransferred(location.hash);
  try {
    for (const [name, value] of Object.entries(settings)) localStorage.setItem(name, value);
  } catch {
    // Stockage indisponible : la page s'ouvre avec les réglages d'origine.
  }
  history.replaceState(null, "", location.pathname + location.search);
}
