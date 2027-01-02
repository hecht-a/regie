import { useState } from "react";
import { errorMessage, post, postForJSON } from "../../api";
import { useSecondTap } from "../../hooks/useSecondTap";
import { displayName } from "../../lib/format";
import { useStore } from "../../store";
import type { LightsState, MicLight } from "../../types";
import { report, showToast } from "../../ui";

// Couleurs du témoin : des teintes franches, que toutes les lampes de couleur savent rendre.
const WITNESS_COLORS: readonly (readonly [value: string, caption: string])[] = [
  ["#ff0000", "Rouge"],
  ["#ff8000", "Orange"],
  ["#00ff00", "Vert"],
  ["#0050ff", "Bleu"],
  ["#a000ff", "Violet"],
  ["#ffffff", "Blanc"],
  ["", "Éteinte"],
];
// Le serveur commence ses refus par cette mention ; ici, c'est une étape attendue, pas une faute.
const REFUSAL_PREFIX = "demande invalide : ";
const plain = (error: unknown) => errorMessage(error).trim().replace(REFUSAL_PREFIX, "").replace(/^./, first => first.toUpperCase());

const DEFAULT_WITNESS: Omit<MicLight, "light"> = { strip: 0, muted: "#ff0000", open: "#00ff00" };

// Relier le pont : son adresse, puis un appui sur son bouton, qui seul l'autorise à donner un accès.
function Pairing() {
  const [host, setHost] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const find = () => {
    setBusy(true);
    postForJSON<{ hosts: string[] }>("/api/lights/find")
      .then(({ hosts }) => {
        if (hosts.length === 0) {
          setStatus("Aucun pont trouvé. Son adresse est dans l'application Hue : Réglages › Mes ponts Hue.");
          return;
        }
        setHost(hosts[0]);
        setStatus(hosts.length > 1 ? `${hosts.length} ponts trouvés : ${hosts.join(", ")}. Garde le bon, appuie sur son bouton, puis touche « Relier ».` : "Pont trouvé. Appuie sur son bouton rond, puis touche « Relier ».");
      })
      .catch(error => setStatus(plain(error)))
      .finally(() => setBusy(false));
  };
  const pair = () => {
    setBusy(true);
    post("/api/lights/pair", { host: host.trim() })
      .then(() => showToast("Pont Hue relié"))
      .catch(error => setStatus(plain(error)))
      .finally(() => setBusy(false));
  };
  return (
    <>
      <p className="settings-hint">Relie le pont Hue pour allumer tes lumières, rappeler une scène ou régler une luminosité depuis le pavé.</p>
      <div className="field-row lights-pairing">
        <label className="field">
          <span>Adresse du pont</span>
          <input id="lights-host" type="text" inputMode="decimal" autoComplete="off" placeholder="192.168.1.20" value={host} onChange={event => setHost(event.target.value)} />
        </label>
        <button type="button" id="lights-find" className="sheet-action" disabled={busy} onClick={find}>Chercher</button>
        <button type="button" id="lights-pair" className="sheet-action" disabled={busy || host.trim() === ""} onClick={pair}>Relier</button>
      </div>
      <p id="lights-status" className="settings-hint" role="status">
        {status || "Appuie sur le bouton rond du pont, puis touche « Relier » dans les 30 secondes. « Chercher » demande l'adresse au service de Philips, sur Internet."}
      </p>
    </>
  );
}

function Bridge({ lights }: { lights: LightsState }) {
  const [armed, press] = useSecondTap();
  const forget = () => {
    post("/api/lights/forget").then(() => showToast("Pont Hue oublié")).catch(report);
  };
  const lamps = lights.targets.filter(target => target.kind === "light").length;
  return (
    <>
      <p id="lights-status" className="settings-hint" role="status" data-problem={Boolean(lights.problem)}>
        {lights.problem
          ? `Le pont (${lights.bridge}) ne répond pas : ${lights.problem}`
          : `Pont relié (${lights.bridge}) : ${lamps} lampe${lamps > 1 ? "s" : ""}, ${lights.scenes.length} scène${lights.scenes.length > 1 ? "s" : ""}. Les boutons se créent sur le pavé : « Ajouter », puis « Lumière » ou « Scène de lumières ».`}
      </p>
      <button type="button" id="lights-forget" className="sheet-action" data-armed={armed} onClick={() => { if (press()) forget(); }}>
        {armed ? "Oublier ce pont ?" : "Oublier le pont"}
      </button>
    </>
  );
}

// Lampe témoin du micro : elle change de couleur quand l'entrée choisie est coupée.
function MicWitness({ lights }: { lights: LightsState }) {
  const witness = useStore(state => state.server?.micLight);
  const strips = useStore(state => state.server?.strips);
  if (!witness || !strips) return null;
  const save = (next: MicLight) => {
    post("/api/lights/indicator", next).catch(report);
  };
  // Une lampe blanche ne sait pas changer de couleur : seules les autres sont proposées.
  const colored = lights.targets.filter(target => target.color || target.ref === witness.light);
  const chosen = witness.light !== "";
  return (
    <>
      <h3 id="witness-title">Lampe témoin du micro</h3>
      <p className="settings-hint">Une lampe qui change de couleur quand ton micro est coupé : un coup d'œil suffit, même casque sur les oreilles.</p>
      <div className="field-pair">
        <label className="field">
          <span>Lampe</span>
          <select id="witness-light" value={witness.light} onChange={event => save(event.target.value ? { ...(chosen ? witness : DEFAULT_WITNESS), light: event.target.value } : { strip: 0, light: "", muted: "", open: "" })}>
            <option value="">Aucune</option>
            {colored.map(target => <option key={target.ref} value={target.ref}>{target.name}</option>)}
          </select>
        </label>
        <label className="field">
          <span>Micro</span>
          <select id="witness-strip" value={witness.strip} disabled={!chosen} onChange={event => save({ ...witness, strip: Number(event.target.value) })}>
            {strips.map((strip, index) => <option key={index} value={index}>{displayName(strip)}</option>)}
          </select>
        </label>
        <label className="field">
          <span>Micro coupé</span>
          <select id="witness-muted" value={witness.muted} disabled={!chosen} onChange={event => save({ ...witness, muted: event.target.value })}>
            {WITNESS_COLORS.map(([value, caption]) => <option key={value} value={value} disabled={value === witness.open}>{caption}</option>)}
          </select>
        </label>
        <label className="field">
          <span>Micro ouvert</span>
          <select id="witness-open" value={witness.open} disabled={!chosen} onChange={event => save({ ...witness, open: event.target.value })}>
            {WITNESS_COLORS.map(([value, caption]) => <option key={value} value={value} disabled={value === witness.muted}>{caption}</option>)}
          </select>
        </label>
      </div>
    </>
  );
}

// Rubrique des lumières : relier le pont Hue, puis choisir la lampe témoin du micro.
export function LightsPanel() {
  const lights = useStore(state => state.lights);
  return (
    <>
      <h3 id="lights-title">Pont Philips Hue</h3>
      {lights.paired ? <Bridge lights={lights} /> : <Pairing />}
      {lights.paired && <MicWitness lights={lights} />}
    </>
  );
}
