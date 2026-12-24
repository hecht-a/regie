import { useEffect, useRef } from "react";
import { post } from "../api";
import { classes, displayName, formatGain, originalName } from "../lib/format";
import { nudgeGain, toggle, toggleRoute } from "../mixer";
import { useStore } from "../store";
import { TARGETS } from "../types";
import { closeSheet, report } from "../ui";
import { Dialog } from "./Dialog";
import { Swatches } from "./Swatches";

const GAIN_STEP = 0.5;
const COLOR_SEND_DELAY_MS = 200;   // le sélecteur de couleur émet en continu pendant qu'on y glisse

// Panneau de détail d'une voie : réglage fin du gain, couleur, mute, solo et envois.
export function ChannelSheet() {
  const sheet = useStore(state => state.sheet);
  const channel = useStore(state => (state.sheet ? state.view[state.sheet.bank][state.sheet.index] : undefined));
  const hidden = useStore(state => (state.sheet ? state.server?.[state.sheet.bank][state.sheet.index]?.hidden : false));
  const buses = useStore(state => state.view.buses);
  const routes = useStore(state => state.server?.routes) ?? [];
  const sendTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // Une voie masquée depuis un autre appareil n'a plus de panneau.
  useEffect(() => {
    if (hidden) closeSheet();
  }, [hidden]);

  const isStrip = sheet?.bank === "strips";
  const pickColor = (color: string, sliding: boolean) => {
    if (!sheet) return;
    const { bank, index } = sheet;
    // Seule la teinte où le sélecteur s'arrête part vers le serveur. La couleur est
    // partagée par tous les appareils : elle s'affiche au retour du serveur.
    clearTimeout(sendTimer.current);
    sendTimer.current = setTimeout(() => {
      post("/api/color", { target: TARGETS[bank], index, color }).catch(report);
    }, sliding ? COLOR_SEND_DELAY_MS : 0);
  };

  return (
    <Dialog id="sheet" className="sheet" labelledBy="sheet-title" open={Boolean(sheet && channel)} onClose={closeSheet}>
      <header className="sheet-head">
        <div>
          <h2 id="sheet-title">{channel && displayName(channel)}</h2>
          <p id="sheet-name">{channel && originalName(channel)}</p>
        </div>
        <button type="button" id="sheet-close" className="sheet-close" aria-label="Fermer" onClick={closeSheet}>Fermer</button>
      </header>
      {sheet && channel && (
        <>
          <div className="sheet-gain">
            <button type="button" data-step={-GAIN_STEP} aria-label="Baisser de 0,5 dB" onClick={() => nudgeGain(sheet.bank, sheet.index, channel.gain - GAIN_STEP)}>−</button>
            <output id="sheet-gain">{formatGain(channel.gain)}</output>
            <button type="button" data-step={GAIN_STEP} aria-label="Monter de 0,5 dB" onClick={() => nudgeGain(sheet.bank, sheet.index, channel.gain + GAIN_STEP)}>+</button>
          </div>
          <button type="button" id="sheet-zero" className="sheet-zero" onClick={() => nudgeGain(sheet.bank, sheet.index, 0)}>Remettre à 0 dB</button>
          <Swatches id="sheet-swatches" label="Couleur de la voie" value={channel.color ?? ""} onPick={pickColor} />
          <div className="sheet-toggles">
            <button type="button" id="sheet-mute" className="toggle mute" aria-pressed={channel.mute} onClick={() => toggle(sheet.bank, sheet.index, "mute")}>Mute</button>
            {isStrip && (
              <button type="button" id="sheet-solo" className="toggle solo" aria-pressed={channel.solo} onClick={() => toggle(sheet.bank, sheet.index, "solo")}>Solo</button>
            )}
          </div>
          {isStrip && (
            <section id="sheet-routing" aria-labelledby="sheet-routing-title">
              <h3 id="sheet-routing-title">Envoyer vers</h3>
              <div id="sheet-routes" className="sheet-routes">
                {routes.map((route, routeIndex) => {
                  const enabled = Boolean(channel.routes?.[routeIndex]);
                  return (
                    <button
                      key={route}
                      type="button"
                      className={classes("toggle route", route.startsWith("B") && "is-virtual")}
                      aria-pressed={enabled}
                      // Une sortie masquée n'est proposée que si la voie y est déjà envoyée.
                      hidden={Boolean(buses[routeIndex]?.hidden) && !enabled}
                      onClick={() => toggleRoute(sheet.index, routeIndex)}
                    >
                      <strong>{route}</strong>
                      <span>{buses[routeIndex]?.label ?? ""}</span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}
        </>
      )}
    </Dialog>
  );
}
