# Police « Regie »

La police de l'interface, dessinée au même trait que les icônes : 204 caractères (français et
Europe de l'Ouest, chiffres à chasse fixe, signes), 151 paires de crénage, quatre graisses.

| Fichier | Rôle |
| --- | --- |
| `police.py` | Le dessin : pour chaque caractère, sa chasse et le tracé de l'axe de son trait, sur la grille des icônes ; approches et crénage. Sa docstring fixe les unités et les lignes. |
| `build.py` | La fabrication : épaissit chaque tracé (bouts et jonctions ronds), fusionne, contrôle l'encre obtenue, et monte quatre fichiers (`dist/`). Ne retouche aucun dessin. |
| `controle.py` | Recharge les fichiers produits et les vérifie : caractères présents, avances, encre, sens des contours. |

Les fichiers embarqués par l'application sont dans `web/src/fonts/` (les quatre `woff2`) ; leurs
`@font-face` sont en tête de `web/src/style.css`.

## Modifier la police

Changer une forme ou un espacement se fait dans `police.py`, puis :

```sh
python3 -m venv .venv && .venv/bin/pip install fonttools brotli skia-pathops   # une fois
.venv/bin/python police/build.py          # ≈ 11 s ; code 1 si un caractère n'a pas pu être embarqué
.venv/bin/python police/controle.py
cp police/dist/*.woff2 web/src/fonts/
```

`build.py` écrit `police/dist/` (woff2 et ttf) et `police/specimen.html`, une page d'essai en vrai
texte ; ni l'un ni l'autre ne sont versionnés.

## Ce que fait la fabrication

- Graisses : Light (trait de 1,5, poids 300), Regular (2, 400), SemiBold (2,5, 600), Bold (3, 700).
  La même donnée sert aux quatre, seule l'épaisseur du trait change ; l'espacement s'élargit un peu
  avec la graisse.
- Le « : » placé entre deux chiffres se centre sur eux (fonction OpenType `calt`) : `17:30` est
  centré, `Scène : Jeu` reste sur la ligne de base.
- Les points (deux-points, i, j, tréma) sont rendus en disques ; `--points-en-croix` les garde tels
  que dessinés.
- Pas d'instructions de rendu : la police vise des écrans à haute densité.

## Limites connues

- En Bold, les petites contre-formes (a, e, s, ®, ³) se referment presque : le trait grossit sans
  que la forme change.
- En Light, le trait fait moins d'un pixel sous 14 px : à réserver aux grands corps.
- Crénage réglé à l'œil sur les paires les plus visibles ; pas de correction optique des rondes.
