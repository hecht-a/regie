import type { ReactNode } from "react";
import { useConsoleLayout } from "../../hooks/useMediaQuery";
import { isSideTab, useStore, type SettingsTab } from "../../store";
import { closeSettings, openSettings } from "../../ui";
import { Glyph } from "../Glyph";
import { Surface } from "../Surface";
import { AboutPanel } from "./AboutPanel";
import { ChannelsPanel } from "./ChannelsPanel";
import { HelpPanel } from "./HelpPanel";
import { InterfacePanel } from "./InterfacePanel";
import { LightsPanel } from "./LightsPanel";
import { MacrosPanel } from "./MacrosPanel";
import { ScenesPanel } from "./ScenesPanel";

interface Rubric {
  id: SettingsTab;
  caption: string;
  title?: string;    // sur tablette, quand il diffère : la page y parle de « boutons »
  icon: string;
  about: string;
  panel: ReactNode;
}

const RUBRICS: Rubric[] = [
  { id: "channels", caption: "Voies", icon: "fader", about: "Voies affichées, ordre", panel: <ChannelsPanel /> },
  { id: "scenes", caption: "Scènes", icon: "layers", about: "États enregistrés de la console", panel: <ScenesPanel /> },
  { id: "macros", caption: "Macros", title: "Boutons", icon: "grid", about: "Créer, modifier, supprimer", panel: <MacrosPanel /> },
  { id: "interface", caption: "Interface", icon: "monitor", about: "Thème, police, icônes", panel: <InterfacePanel /> },
  { id: "help", caption: "Aide", icon: "help", about: "Gestes et prise en main", panel: <HelpPanel /> },
  { id: "app", caption: "Régie", icon: "laptop", about: "Appairage, mise à jour, diagnostic", panel: <AboutPanel /> },
];
// Sur tablette, la page ne garde que ce qui concerne Régie lui-même : les scènes ont leur
// bibliothèque, et les boutons, les voies et l'apparence s'ouvrent à côté de la page (SettingsSide).
// Les lumières y ont leur rubrique ; sur téléphone, où une rubrique de plus ne tient pas, elles
// restent dans « Régie » (AboutPanel).
const LIGHTS_RUBRIC: Rubric = { id: "lights", caption: "Lumières", icon: "bulb", about: "Philips Hue, lampe témoin du micro", panel: <LightsPanel /> };
const byId = (id: SettingsTab) => RUBRICS.find(rubric => rubric.id === id)!;
const PAGE_RUBRICS = [byId("app"), LIGHTS_RUBRIC, byId("help")];

// Réglages : une rubrique affichée à la fois. Sur téléphone, une fenêtre à onglets ; sur
// tablette, une page « Régie », la liste des rubriques à gauche et la rubrique choisie à droite.
export function Settings() {
  const wide = useConsoleLayout();
  const open = useStore(state => state.settings.open);
  const asked = useStore(state => state.settings.tab);
  const wanted = !wide && asked === "lights" ? "app" : asked;
  const rubrics = wide ? PAGE_RUBRICS : RUBRICS;
  const shown = rubrics.find(rubric => rubric.id === wanted) ?? rubrics[0];
  // La rubrique demandée s'ouvre à côté de la page : c'est le panneau de côté qui la montre.
  if (wide && isSideTab(wanted)) return null;
  return (
    <Surface id="settings" className="sheet settings" labelledBy="settings-title" open={open} onClose={closeSettings} wide="page">
      {!wide && (
        <header className="sheet-head">
          <h2 id="settings-title">Réglages</h2>
          <button type="button" id="settings-close" className="sheet-close" onClick={closeSettings}>Fermer</button>
        </header>
      )}
      <div className="settings-tabs" role="tablist" aria-label="Rubriques des réglages">
        {rubrics.map(({ id, caption, title, icon, about }) => (
          <button key={id} type="button" role="tab" data-settings-tab={id} aria-selected={id === shown.id} onClick={() => openSettings(id)}>
            {wide ? (
              <>
                <Glyph name={icon} outline={id !== shown.id} />
                <span><strong>{title ?? caption}</strong><small>{about}</small></span>
              </>
            ) : caption}
          </button>
        ))}
      </div>
      <div className="settings-body">
        {wide && <h2 id="settings-title" className="page-heading">{shown.title ?? shown.caption}</h2>}
        {/* Les rubriques restent toutes dans la page : celle qu'on quitte garde sa saisie en cours. */}
        {rubrics.map(({ id, panel }) => (
          <section key={id} data-settings-panel={id} role="tabpanel" hidden={id !== shown.id}>
            {panel}
          </section>
        ))}
      </div>
    </Surface>
  );
}
