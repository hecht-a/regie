import { displayName, originalName } from "../lib/format";
import { iconName } from "../lib/icons";
import { useStore } from "../store";
import { BANK_CAPTIONS, type Bank, type Channel } from "../types";
import { openSheet, showScreen } from "../ui";
import { glide } from "../lib/transition";
import { DeviceField, isPhysical } from "./ChannelSheet";
import { Glyph } from "./Glyph";

// Volet « Périphériques » de la bibliothèque : toutes les voies matérielles, avec ce qui y est
// branché, et de quoi en changer sans ouvrir chaque voie. Le choix est celui du détail d'une
// voie : la liste vient de Voicemeeter, lue sur le PC à la demande.

const BANKS: Bank[] = ["strips", "buses"];
const SIDE: Record<Bank, string> = { strips: "Entrées matérielles", buses: "Sorties matérielles" };
const NO_CHANNELS: Channel[] = [];

function DeviceCard({ bank, index, channel }: { bank: Bank; index: number; channel: Channel }) {
  const original = originalName(channel);
  const showChannel = () => glide(() => {
    showScreen("console");
    openSheet(bank, index);
  });
  return (
    <li className="scene-card library-card device-card" data-device-card={`${bank}-${index}`} data-plugged={Boolean(channel.device)}>
      <div className="scene-card-head">
        <span className="scene-card-icon"><Glyph name={iconName(channel.icon) || (bank === "strips" ? "mic" : "volume")} outline /></span>
        <span className="library-badge">{original || BANK_CAPTIONS[bank]}</span>
      </div>
      <h3>{displayName(channel)}</h3>
      <DeviceField bank={bank} index={index} channel={channel} idPrefix={`device-${bank}-${index}`} />
      <div className="scene-card-actions library-actions">
        <button type="button" data-action="show" onClick={showChannel}>Voir la voie</button>
      </div>
    </li>
  );
}

export function LibraryDevices() {
  const strips = useStore(state => state.server?.strips) ?? NO_CHANNELS;
  const buses = useStore(state => state.server?.buses) ?? NO_CHANNELS;
  const banks: Record<Bank, Channel[]> = { strips, buses };
  const any = BANKS.some(bank => banks[bank].some(isPhysical));
  return (
    <>
      <header className="page-caption">
        <h2 id="scenes-title" className="group-caption">Périphériques</h2>
        <p>Ce qui est branché sur chaque voie matérielle. Le son de la voie se coupe un instant au changement.</p>
      </header>
      {BANKS.map(bank => {
        const physical = banks[bank].flatMap((channel, index) => (isPhysical(channel) ? [{ channel, index }] : []));
        if (physical.length === 0) return null;
        return (
          <section key={bank} className="library-section" data-devices-for={bank} aria-label={SIDE[bank]}>
            <h3 className="library-caption">{SIDE[bank]}</h3>
            <ul className="scene-cards">
              {physical.map(({ channel, index }) => <DeviceCard key={index} bank={bank} index={index} channel={channel} />)}
            </ul>
          </section>
        );
      })}
      {!any && <p id="devices-empty" className="sheet-hint">Aucune voie matérielle.</p>}
    </>
  );
}
