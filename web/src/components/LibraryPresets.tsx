import { useState, type FormEvent } from "react";
import { post } from "../api";
import { useSecondTap } from "../hooks/useSecondTap";
import { displayName } from "../lib/format";
import { INSERTS } from "../lib/inserts";
import { useStore } from "../store";
import { BANK_CAPTIONS, TARGETS, type Bank, type Channel, type MixerState, type PresetInfo } from "../types";
import { notify, report, showToast } from "../ui";
import { Glyph } from "./Glyph";

// Volet « Effets préfaits » de la bibliothèque : tous les effets au même endroit, ceux fournis
// et ceux enregistrés. On y applique un effet à une voie, on en supprime, on en enregistre un
// depuis une voie. Le détail d'une voie garde ses propres pastilles : c'est le même jeu.

export const PRESET_NAME_MAX = 24;
const TREATMENTS_SHOWN = 3;   // au-delà, la carte dit seulement combien il en reste

const BANKS: Bank[] = ["strips", "buses"];
const SIDE: Record<Bank, string> = { strips: "Pour les entrées", buses: "Pour les sorties" };

// Les voies qui possèdent au moins un des traitements que règle l'effet.
const fits = (preset: PresetInfo, channel: Channel) => preset.keys.some(name => channel.controls?.[name] !== undefined);

// Ce que règle un effet, en clair : le nom des traitements concernés.
function treatments(preset: PresetInfo): string {
  const names = [...new Set(INSERTS
    .filter(insert => insert.target === preset.target && (preset.keys.includes(insert.main) || insert.controls.some(control => preset.keys.includes(control.key))))
    .map(insert => insert.name))];
  if (names.length === 0) return "Réglages de la voie";
  const shown = names.slice(0, TREATMENTS_SHOWN).join(", ");
  const rest = names.length - TREATMENTS_SHOWN;
  return rest > 0 ? `${shown} et ${rest} autre${rest > 1 ? "s" : ""}` : shown;
}

function PresetCard({ preset, bank, channels }: { preset: PresetInfo; bank: Bank; channels: readonly Channel[] }) {
  const [choosing, setChoosing] = useState(false);
  const [deleting, confirmDelete] = useSecondTap();
  const apply = (index: number) => {
    setChoosing(false);
    post("/api/presets/apply", { target: preset.target, index, name: preset.name }).then(notify(`« ${preset.name} » appliqué à ${displayName(channels[index])}`)).catch(report);
  };
  const remove = () => {
    post("/api/presets/delete", { target: preset.target, name: preset.name }).then(notify(`Effet « ${preset.name} » supprimé`)).catch(report);
  };
  const candidates = channels.flatMap((channel, index) => (fits(preset, channel) ? [{ channel, index }] : []));
  return (
    <li className="scene-card library-card" data-preset-card={preset.name} data-bank={bank} data-builtin={preset.builtIn}>
      <div className="scene-card-head">
        <span className="scene-card-icon"><Glyph name="sliders" outline /></span>
        <span className="library-badge">{preset.builtIn ? "Fourni avec Régie" : "Enregistré"}</span>
      </div>
      <h3>{preset.name}</h3>
      <p>{treatments(preset)}</p>
      {choosing && (
        <div className="library-targets" role="group" aria-label={`Appliquer ${preset.name} à`}>
          {candidates.map(({ channel, index }) => <button key={index} type="button" data-apply-to={index} onClick={() => apply(index)}>{displayName(channel)}</button>)}
        </div>
      )}
      <button type="button" className="scene-recall" data-action="apply" aria-expanded={choosing} disabled={candidates.length === 0} onClick={() => setChoosing(!choosing)}>
        {candidates.length === 0 ? "Aucune voie ne s'y prête" : choosing ? "Annuler" : "Appliquer à une voie…"}
      </button>
      {!preset.builtIn && (
        <div className="scene-card-actions library-actions">
          <button type="button" data-action="delete" data-armed={deleting} aria-label={`Supprimer l'effet ${preset.name}`} onClick={() => { if (confirmDelete()) remove(); }}>
            {deleting ? "Supprimer ?" : <Glyph name="trash" outline />}
          </button>
        </div>
      )}
    </li>
  );
}

// Enregistrer les traitements d'une voie sous un nom : ce que fait « + Enregistrer ces
// réglages » dans le détail de la voie, sans avoir à l'ouvrir.
function NewPresetCard({ server }: { server: MixerState }) {
  const sources = BANKS.flatMap(bank => server[bank].flatMap((channel, index) => (channel.controls ? [{ bank, index, channel }] : [])));
  const [source, setSource] = useState("");
  const [name, setName] = useState("");
  const chosen = sources.find(({ bank, index }) => `${bank}:${index}` === source) ?? sources[0];
  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const wanted = name.trim();
    if (!wanted || !chosen) return;
    post("/api/presets/save", { target: TARGETS[chosen.bank], index: chosen.index, name: wanted }).then(() => {
      setName("");
      showToast(`Réglages de ${displayName(chosen.channel)} enregistrés sous « ${wanted} »`);
    }).catch(report);
  };
  if (sources.length === 0) return null;
  return (
    <li className="scene-card scene-card-new library-card">
      <span className="scene-card-icon"><Glyph name="plus" /></span>
      <h3>Nouvel effet</h3>
      <p>Enregistre les traitements d'une voie, tels qu'ils sont réglés.</p>
      <form id="preset-form" className="scene-form library-form" onSubmit={save}>
        <select id="preset-source" aria-label="Voie dont enregistrer les réglages" value={chosen ? `${chosen.bank}:${chosen.index}` : ""} onChange={event => setSource(event.target.value)}>
          {BANKS.map(bank => (
            <optgroup key={bank} label={BANK_CAPTIONS[bank]}>
              {sources.filter(item => item.bank === bank).map(({ index, channel }) => <option key={index} value={`${bank}:${index}`}>{displayName(channel)}</option>)}
            </optgroup>
          ))}
        </select>
        <input
          id="preset-name"
          type="text"
          maxLength={PRESET_NAME_MAX}
          placeholder="Nom de l'effet"
          aria-label="Nom de l'effet"
          autoComplete="off"
          required
          value={name}
          onChange={event => setName(event.target.value)}
        />
        <button type="submit" className="primary">Enregistrer</button>
      </form>
    </li>
  );
}

export function LibraryPresets() {
  const server = useStore(state => state.server);
  if (!server) return null;
  return (
    <>
      <header className="page-caption">
        <h2 id="scenes-title" className="group-caption">Effets préfaits</h2>
        <p>Un effet règle d'un coup les traitements d'une voie : égaliseur, compresseur, porte…</p>
      </header>
      {BANKS.map(bank => {
        const presets = server.presets.filter(preset => preset.target === TARGETS[bank]);
        if (presets.length === 0) return null;
        return (
          <section key={bank} className="library-section" data-presets-for={bank} aria-label={SIDE[bank]}>
            <h3 className="library-caption">{SIDE[bank]}</h3>
            <ul className="scene-cards">
              {presets.map(preset => <PresetCard key={preset.name} preset={preset} bank={bank} channels={server[bank]} />)}
            </ul>
          </section>
        );
      })}
      <ul className="scene-cards library-new">
        <NewPresetCard server={server} />
      </ul>
    </>
  );
}
