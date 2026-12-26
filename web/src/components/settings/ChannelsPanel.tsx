import { displayName, originalName } from "../../lib/format";
import { ChannelName } from "../Glyph";
import { setHidden } from "../../mixer";
import { useStore } from "../../store";
import type { Bank, Channel } from "../../types";
import { startReordering } from "../../ui";

const BANKS: Bank[] = ["strips", "buses"];
const GROUP_CAPTIONS: Record<string, string> = {
  "in": "Entrées",
  "virtual-in": "Entrées virtuelles",
  "out": "Sorties",
  "virtual-out": "Sorties virtuelles",
};

interface ChannelGroup {
  name: string;
  first: number;   // position, dans la banque, de la première voie du groupe
  channels: Channel[];
}

// Regroupe les voies qui se suivent et partagent le même groupe (entrées physiques,
// entrées virtuelles…), sans changer leur ordre.
function groupChannels(channels: Channel[]): ChannelGroup[] {
  const groups: ChannelGroup[] = [];
  channels.forEach((channel, index) => {
    const current = groups.at(-1);
    if (current && current.name === channel.group) current.channels.push(channel);
    else groups.push({ name: channel.group, first: index, channels: [channel] });
  });
  return groups;
}

// Rubrique « Voies » : choisir les voies affichées, puis lancer leur réorganisation.
export function ChannelsPanel() {
  const layoutLock = useStore(state => state.layoutLock);
  // L'état du serveur, pas l'affichage : une voie masquée doit rester proposée ici.
  const strips = useStore(state => state.server?.strips);
  const buses = useStore(state => state.server?.buses);
  const banks: Record<Bank, Channel[]> = { strips: strips ?? [], buses: buses ?? [] };
  return (
    <>
      <p className="settings-hint">Touche une voie pour l'afficher ou la masquer.</p>
      <div id="settings-channels" className="settings-channels">
        {BANKS.flatMap(bank => groupChannels(banks[bank]).map(group => (
          <div key={`${bank}:${group.first}`} className="settings-group" data-group={group.name}>
            <div className="settings-group-caption">{GROUP_CAPTIONS[group.name] ?? ""}</div>
            {group.channels.map((channel, offset) => {
              const index = group.first + offset;
              return (
                <button
                  key={index}
                  type="button"
                  className="toggle visibility"
                  aria-pressed={!channel.hidden}
                  aria-label={`Afficher ${displayName(channel)}`}
                  onClick={() => setHidden(bank, index, !channel.hidden)}
                >
                  <span><ChannelName channel={channel} /></span>
                  <small>{originalName(channel)}</small>
                </button>
              );
            })}
          </div>
        )))}
      </div>
      {layoutLock
        ? <p id="reorder-locked" className="settings-hint">La disposition est verrouillée sur cet appareil : pour réorganiser les voies, lève le verrou dans Réglages › Interface.</p>
        : <button type="button" id="reorder-start" className="sheet-action" onClick={startReordering}>Réorganiser les voies</button>}
    </>
  );
}
