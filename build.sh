#!/bin/sh
# Construit l'interface web (web/dist), puis dist/regie.exe (Windows 64 bits) qui
# l'embarque, et son empreinte SHA-256.
#
#   ./build.sh [version] [dépôt GitHub]
#
# La version s'affiche dans les réglages ; le dépôt (« propriétaire/nom ») est celui où
# l'exécutable ira chercher ses mises à jour. Sans dépôt, la mise à jour est désactivée.
set -eu

cd "$(dirname "$0")"
version="${1:-dev}"
repository="${2:-}"

# L'interface d'abord : l'exécutable embarque web/dist.
[ -d web/node_modules ] || npm --prefix web ci
npm --prefix web run build

mkdir -p dist
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath \
  -ldflags "-H=windowsgui -s -w -X main.version=${version} -X main.updateRepository=${repository}" \
  -o dist/regie.exe .
(cd dist && sha256sum regie.exe > regie.exe.sha256)
echo "dist/regie.exe construit (version ${version})"
