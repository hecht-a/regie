import type { ReactNode } from "react";
import { useStore, type SettingsTab } from "../../store";
import { closeSettings, openSettings } from "../../ui";
import { Dialog } from "../Dialog";
import { AboutPanel } from "./AboutPanel";
import { ChannelsPanel } from "./ChannelsPanel";
import { HelpPanel } from "./HelpPanel";
import { InterfacePanel } from "./InterfacePanel";
import { MacrosPanel } from "./MacrosPanel";
import { ScenesPanel } from "./ScenesPanel";

const TABS: { id: SettingsTab; caption: string; panel: ReactNode }[] = [
  { id: "channels", caption: "Voies", panel: <ChannelsPanel /> },
  { id: "scenes", caption: "Scènes", panel: <ScenesPanel /> },
  { id: "macros", caption: "Macros", panel: <MacrosPanel /> },
  { id: "interface", caption: "Interface", panel: <InterfacePanel /> },
  { id: "help", caption: "Aide", panel: <HelpPanel /> },
  { id: "app", caption: "Régie", panel: <AboutPanel /> },
];

// Fenêtre des réglages : six rubriques, dont une seule est affichée à la fois.
export function Settings() {
  const open = useStore(state => state.settings.open);
  const shown = useStore(state => state.settings.tab);
  return (
    <Dialog id="settings" className="sheet settings" labelledBy="settings-title" open={open} onClose={closeSettings}>
      <header className="sheet-head">
        <h2 id="settings-title">Réglages</h2>
        <button type="button" id="settings-close" className="sheet-close" onClick={closeSettings}>Fermer</button>
      </header>
      <div className="settings-tabs" role="tablist" aria-label="Rubriques des réglages">
        {TABS.map(({ id, caption }) => (
          <button key={id} type="button" role="tab" data-settings-tab={id} aria-selected={id === shown} onClick={() => openSettings(id)}>
            {caption}
          </button>
        ))}
      </div>
      <div className="settings-body">
        {/* Les rubriques restent toutes dans la page : celle qu'on quitte garde sa saisie en cours. */}
        {TABS.map(({ id, panel }) => (
          <section key={id} data-settings-panel={id} role="tabpanel" hidden={id !== shown}>
            {panel}
          </section>
        ))}
      </div>
    </Dialog>
  );
}
