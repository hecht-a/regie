import type { ReactNode } from "react";
import { currentPage, useStore, type Screen } from "../store";
import { leavePages, openApps, openScenes, openSettings, showScreen } from "../ui";
import { glide } from "../lib/transition";
import { Glyph } from "./Glyph";
import { glassHost, Lens, useGlassSkin } from "./Lens";

// Rail de navigation, à gauche de l'écran sur tablette : une entrée par page. Un second
// appui sur la page affichée ramène à la vue du dessous (la console, le plus souvent).

interface ItemProps {
  id: string;
  icon: string;
  current: boolean;
  pressed?: boolean;
  hidden?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}

function Item({ id, icon, current, pressed, hidden, disabled, onClick, children }: ItemProps) {
  return (
    <button type="button" id={id} className="rail-item" aria-current={current ? "page" : undefined} aria-pressed={pressed} hidden={hidden} disabled={disabled} onClick={onClick}>
      <Glyph name={icon} outline={!current} />
      <span>{children}</span>
    </button>
  );
}

export function Rail() {
  const page = useStore(currentPage);
  const title = useStore(state => state.server?.title);
  const hasMacros = useStore(state => (state.server?.macros.length ?? 0) > 0);
  const blocked = useStore(state => state.stale || state.locked);
  // Console, Boutons et Liens se partagent l'écran ; les trois autres pages s'y posent par-dessus.
  // Chaque changement de page glisse dans le sens du rail.
  const show = (target: Screen) => () => glide(() => showScreen(page === target ? "console" : target));
  const toggle = (shown: boolean, open: () => void) => () => glide(shown ? leavePages : open);
  const glass = useGlassSkin();
  return (
    <nav className="rail" aria-label="Pages" {...glassHost(glass)}>
      <Lens floating />
      <p className="rail-brand">Régie <span id="title" className="edition">{title}</span></p>
      <div className="rail-items">
        <Item id="nav-console" icon="sliders" current={page === "console"} onClick={show("console")}>Console</Item>
        <Item id="pad-toggle" icon="grid" current={page === "pad"} pressed={page === "pad"} hidden={!hasMacros} onClick={show("pad")}>Boutons</Item>
        <Item id="patch-toggle" icon="link" current={page === "patch"} pressed={page === "patch"} onClick={show("patch")}>Liens</Item>
        <Item id="apps-open" icon="volume" current={page === "apps"} disabled={blocked} onClick={toggle(page === "apps", openApps)}>Applications</Item>
        <Item id="scenes-open" icon="layers" current={page === "scenes"} disabled={blocked} onClick={toggle(page === "scenes", openScenes)}>Scènes</Item>
      </div>
      <Item id="settings-open" icon="settings" current={page === "settings"} disabled={blocked} onClick={toggle(page === "settings", () => openSettings())}>Réglages</Item>
    </nav>
  );
}
