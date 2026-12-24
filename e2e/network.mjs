// Test de la coupure réseau silencieuse : la page passe par le relais gelable.
//
// Préparation : Régie en mode démo et Chrome comme pour test.mjs, plus le relais :
//   node e2e/proxy.mjs &
//   node e2e/network.mjs "http://localhost:8788/?k=<code d'accès>"

import { createChecks, openPage, sleep } from "./harness.mjs";

const pageUrl = process.argv[2];
if (!pageUrl) {
  console.error("usage : node e2e/network.mjs <lien de Régie à travers le relais>");
  process.exit(2);
}

const CONTROL = "http://127.0.0.1:8789";
const page = await openPage();
const { check, section, summary } = createChecks();
const { evaluate, pressed } = page;

const snapshot = async () => ({
  stale: await evaluate(`document.body.dataset.stale`),
  inert: await evaluate(`document.querySelector("main").inert`),
  status: await evaluate(`document.getElementById("status").textContent`),
});
const levelsMove = async () => {
  const read = () => evaluate(`[...document.querySelectorAll("#strips .fader")].map(f => f.style.getPropertyValue("--level")).join(",")`);
  const before = await read();
  await sleep(500);
  return before !== await read();
};

await page.device(1080, 810);
await page.navigate(pageUrl);
await evaluate(`localStorage.clear(); document.getElementById("pairing").hidden = true`);

section("Coupure réseau silencieuse");
check("au départ, les niveaux bougent", await levelsMove());

await fetch(`${CONTROL}/freeze`);
await sleep(3600);
const frozen = await snapshot();
check("la coupure est détectée et l'affichage bloqué", frozen.stale === "true" && frozen.inert === true && frozen.status === "Reconnexion…", frozen);
check("les niveaux sont figés", !(await levelsMove()));
await page.tap("#strips .mute").catch(() => {});
check("un appui pendant la coupure est ignoré", await pressed("#strips .mute") === "false");

await fetch(`${CONTROL}/thaw`);
const thawedAt = Date.now();
for (let attempt = 0; attempt < 40 && (await evaluate(`document.body.dataset.stale`)) === "true"; attempt++) await sleep(250);
const recovery = Date.now() - thawedAt;
await sleep(600);
const thawed = await snapshot();
check("au retour du réseau, tout repart en moins de 5 s", thawed.stale === "false" && thawed.inert === false && thawed.status === "Connecté" && recovery < 5000, { ...thawed, recovery });
check("les niveaux bougent de nouveau", await levelsMove());

const exitCode = summary();
await page.close();
process.exit(exitCode);
