import type { ReactNode } from "react";
import { glide } from "../lib/transition";
import { currentPage, useStore, type Page } from "../store";
import { openMix, openScenes, showScreen } from "../ui";
import { Glyph } from "./Glyph";

// Les trois destinations de Régie sur tablette, dans le bandeau du bas, à côté du lecteur :
// le pavé de boutons, le mixage (console, liens, applications) et la bibliothèque (scènes).
// L'apparence et les réglages de Régie s'ouvrent par la barre du haut.

const MIX_PAGES: readonly Page[] = ["console", "patch", "apps"];
export const isMixPage = (page: Page) => MIX_PAGES.includes(page);

interface TabProps {
  id: string;
  icon: string;
  current: boolean;
  hidden?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}

// L'onglet de la page affichée ne fait rien de plus : on y est déjà.
function Tab({ id, icon, current, hidden, disabled, onClick, children }: TabProps) {
  return (
    <button type="button" id={id} className="nav-tab" aria-current={current ? "page" : undefined} aria-pressed={current} hidden={hidden} disabled={disabled} onClick={current ? undefined : () => glide(onClick)}>
      <Glyph name={icon} outline={!current} />
      <span>{children}</span>
    </button>
  );
}

export function NavTabs() {
  const page = useStore(currentPage);
  const hasMacros = useStore(state => (state.server?.macros.length ?? 0) > 0);
  const blocked = useStore(state => state.stale || state.locked);
  return (
    <nav className="nav-tabs" aria-label="Pages">
      <Tab id="pad-toggle" icon="grid" current={page === "pad"} hidden={!hasMacros} onClick={() => showScreen("pad")}>Pavé</Tab>
      <Tab id="mix-toggle" icon="sliders" current={isMixPage(page)} onClick={openMix}>Mixage</Tab>
      <Tab id="scenes-open" icon="book" current={page === "scenes"} disabled={blocked} onClick={openScenes}>Bibliothèque</Tab>
    </nav>
  );
}
