// Relais TCP entre le navigateur et Régie, que l'on peut « geler » : les connexions
// restent ouvertes mais plus rien ne passe, comme un Wi-Fi qui décroche sans prévenir.
//
//   node e2e/proxy.mjs            écoute sur 8788, relaie vers 127.0.0.1:8787
//   GET http://127.0.0.1:8789/freeze   gèle le trafic
//   GET http://127.0.0.1:8789/thaw     le rétablit

import http from "node:http";
import net from "node:net";

const LISTEN_PORT = 8788;
const CONTROL_PORT = 8789;
const UPSTREAM_PORT = 8787;

const pairs = new Set();
let frozen = false;

function applyFreeze() {
  for (const pair of pairs) {
    for (const socket of pair) frozen ? socket.pause() : socket.resume();
  }
}

net.createServer(client => {
  const upstream = net.connect(UPSTREAM_PORT, "127.0.0.1");
  const pair = [client, upstream];
  pairs.add(pair);
  client.pipe(upstream);
  upstream.pipe(client);
  if (frozen) pair.forEach(socket => socket.pause());
  const close = () => {
    pairs.delete(pair);
    pair.forEach(socket => socket.destroy());
  };
  for (const socket of pair) {
    socket.on("error", close);
    socket.on("close", close);
  }
}).listen(LISTEN_PORT, "0.0.0.0");

http.createServer((request, response) => {
  frozen = request.url === "/freeze";
  applyFreeze();
  response.end(frozen ? "gelé" : "rétabli");
}).listen(CONTROL_PORT, "127.0.0.1");
