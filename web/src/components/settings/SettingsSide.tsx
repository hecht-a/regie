import { useLayoutEffect, useRef, type ReactNode } from "react";
import { SIDE_TABS, isSideTab, useStore, type SettingsTab } from "../../store";
import { closeSettings } from "../../ui";
import { Glyph } from "../Glyph";
import { ChannelsPanel } from "./ChannelsPanel";
import { InterfacePanel } from "./InterfacePanel";
import { MacrosPanel } from "./MacrosPanel";

// Sur tablette, trois rubriques des réglages s'ouvrent à côté de la page, là où l'on s'en sert :
// l'apparence (par le pinceau, on voit le résultat à côté), les voies affichées (près de la
// console) et les boutons (près du pavé, éditeur compris). La page reste affichée et utilisable.

const SIDES: Partial<Record<SettingsTab, { title: string; about: string; panel: ReactNode }>> = {
  interface: { title: "Apparence", about: "Sur cet appareil", panel: <InterfacePanel /> },
  channels: { title: "Voies affichées", about: "Lesquelles, et dans quel ordre", panel: <ChannelsPanel /> },
  macros: { title: "Boutons", about: "Créer, modifier, supprimer", panel: <MacrosPanel /> },
};

export function SettingsSide() {
  const tab = useStore(state => state.settings.tab);
  const open = useStore(state => state.settings.open);
  // Chaque rubrique s'ouvre en haut : elles partagent la même zone de défilement.
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (open && body.current) body.current.scrollTop = 0; }, [tab, open]);
  // Une rubrique de la page « Régie » : ce panneau n'a rien à montrer, et lui laisse son identifiant.
  if (!isSideTab(tab)) return null;
  const shown = SIDES[tab];
  return (
    <aside id="settings" className="sheet side settings-side" aria-labelledby="settings-title" data-side={tab} hidden={!open}>
      <header className="side-head">
        <div className="side-title">
          <h2 id="settings-title">{shown?.title}</h2>
          <p>{shown?.about}</p>
        </div>
        <button type="button" id="settings-close" className="side-close" aria-label="Fermer" onClick={closeSettings}><Glyph name="x" /></button>
      </header>
      <div ref={body} className="settings-body">
        {/* Les rubriques restent montées : celle qu'on quitte garde sa saisie en cours. */}
        {SIDE_TABS.map(id => (
          <section key={id} data-settings-panel={id} role="tabpanel" hidden={id !== tab}>
            {SIDES[id]?.panel}
          </section>
        ))}
      </div>
    </aside>
  );
}
