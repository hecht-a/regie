import type { ReactNode } from "react";
import { useStore, type Screen } from "../store";
import { openApps, openSettings, setScreen } from "../ui";
import { Glyph } from "./Glyph";

// Rail de navigation, à gauche de l'écran sur tablette : une entrée par page. Console,
// Boutons et Liens se partagent l'écran ; Applications, Scènes et Réglages ouvrent leur fenêtre.

interface ItemProps {
  id: string;
  icon: string;
  current?: boolean;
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
  const screen = useStore(state => state.screen);
  const title = useStore(state => state.server?.title);
  const hasMacros = useStore(state => (state.server?.macros.length ?? 0) > 0);
  const blocked = useStore(state => state.stale || state.locked);
  // Un second appui sur la page affichée ramène à la console.
  const show = (target: Screen) => () => setScreen(screen === target ? "console" : target);
  return (
    <nav className="rail" aria-label="Pages">
      <p className="rail-brand">Régie <span id="title" className="edition">{title}</span></p>
      <div className="rail-items">
        <Item id="nav-console" icon="sliders" current={screen === "console"} onClick={() => setScreen("console")}>Console</Item>
        <Item id="pad-toggle" icon="grid" current={screen === "pad"} pressed={screen === "pad"} hidden={!hasMacros} onClick={show("pad")}>Boutons</Item>
        <Item id="patch-toggle" icon="link" current={screen === "patch"} pressed={screen === "patch"} onClick={show("patch")}>Liens</Item>
        <Item id="apps-open" icon="volume" disabled={blocked} onClick={openApps}>Applications</Item>
        <Item id="scenes-open" icon="layers" disabled={blocked} onClick={() => openSettings("scenes")}>Scènes</Item>
      </div>
      <Item id="settings-open" icon="settings" disabled={blocked} onClick={() => openSettings()}>Réglages</Item>
    </nav>
  );
}
