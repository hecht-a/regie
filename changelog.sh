#!/bin/sh
# Tient CHANGELOG.md à partir des messages de commit (« type: message », en anglais).
#
#   ./changelog.sh <version>          écrit la section de la version en tête du fichier,
#                                     avec les commits faits depuis l'étiquette précédente
#   ./changelog.sh --notes <version>  affiche la section d'une version (notes de publication)
#
# Seuls les commits feat, fix, perf et refactor y figurent : ce qui change pour qui se sert
# de Régie. À lancer avant de poser l'étiquette : la section fait partie du commit étiqueté. La
# relancer pour la même version remplace sa section.
set -eu

cd "$(dirname "$0")"
file=CHANGELOG.md
marker='<!-- releases -->'   # les sections des versions suivent ce repère, la plus récente d'abord

# La section d'une version, sans son titre.
notes() {
  awk -v title="## [$1]" '
    index($0, title) == 1 { found = 1; next }
    found && /^## / { exit }
    found { print }
  ' "$file"
}

if [ "${1:-}" = "--notes" ]; then
  notes "${2#v}"
  exit 0
fi

version="${1:?usage : ./changelog.sh <version>}"
version="${version#v}"
previous="$(git describe --tags --abbrev=0 --match 'v[0-9]*' 2>/dev/null || true)"
range="${previous:+$previous..}HEAD"

# Les commits de certains types (« perf|refactor »), en liste ; la première lettre en majuscule.
entries() {
  git log --reverse --format=%s "$range" | awk -v types="$1" '
    $0 ~ "^(" types ")(\\([^)]*\\))?: " {
      sub(/^[a-z]+(\([^)]*\))?: /, "")
      print "- " toupper(substr($0, 1, 1)) substr($0, 2)
    }'
}

section() {
  printf '## [%s] - %s\n' "$version" "$(date +%Y-%m-%d)"
  for pair in "feat:Added" "fix:Fixed" "perf|refactor:Changed"; do
    lines="$(entries "${pair%%:*}")"
    [ -n "$lines" ] || continue
    printf '\n### %s\n\n%s\n' "${pair#*:}" "$lines"
  done
}

[ -f "$file" ] || printf '# Changelog\n\nWhat changes in each version of Régie. The sections are written by `changelog.sh`\nfrom the commit messages.\n\n%s\n' "$marker" > "$file"

# La section déjà écrite pour cette version est remplacée.
kept="$(mktemp)"
awk -v title="## [$version]" '
  index($0, title) == 1 { skipping = 1; next }
  skipping && /^## / { skipping = 0 }
  !skipping { print }
' "$file" > "$kept"

fresh="$(mktemp)"
section > "$fresh"
awk -v marker="$marker" -v fresh="$fresh" '
  { print }
  $0 == marker { print ""; while ((getline line < fresh) > 0) print line }
' "$kept" | cat -s > "$file"
rm -f "$kept" "$fresh"
echo "CHANGELOG.md : section $version écrite (${previous:-début}..HEAD)"
