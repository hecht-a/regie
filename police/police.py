"""« Régie » — police en trait, de la famille des icônes. DONNÉES PURES : aucun effet à l'import.

CONTRAT (il ne change plus ; seuls le contenu de GLYPHS, BORDS et KERN s'enrichit)
===============================================================================

Unités et axes
--------------
- Unité : celle de la grille des icônes (une icône fait 24 unités, son trait 2).
- Toutes les coordonnées sont celles de l'AXE du trait, jamais de son bord. L'encre déborde donc de
  graisse / 2 de chaque côté de ce qui est écrit (1 unité au trait normal de 2).
- Repère SVG : x vers la droite, **y vers le bas**. Pour une police (y vers le haut) :
  y_police = LIGNE_DE_BASE − y_svg.

Lignes (valeurs de y, axe du trait)
-----------------------------------
- ligne de base ............ y = 14   (LIGNE_DE_BASE)
- sommet des capitales ..... y = 0    (CAP = 14 au-dessus de la ligne de base) ; chiffres : même hauteur
- sommet des bas de casse .. y = 4,5  (X_HAUT = 9,5)
- ascendantes b d f h k l .. y = −1   (ASCENDANTE = 15 au-dessus de la ligne de base)
- descendantes g j p q y ... y = 18   (DESCENDANTE = 4 sous la ligne de base)
- accents des capitales : jusqu'à y ≈ −6 (axe). Rien ne monte plus haut que y = −6,5, rien ne descend
  plus bas que y = 18,5 (axes) ; ajouter graisse / 2 pour l'encre.
- Pas de dépassement optique des rondes : les courbes touchent exactement les lignes.
- Cadratin conseillé : EM = 22 unités (capitale visible 16 / 22 = 0,727 du corps, hauteur d'x visible
  11,5 / 22 = 0,52). Métriques verticales conseillées pour le fichier : montante 21,5 (y = −7,5),
  descendante 6 (y = 20), soit une ligne de 27,5 unités = 1,25 corps, interligne supplémentaire 0.

Glyphes
-------
GLYPHS[caractère] = (chasse, tracé)
- `tracé` : données de chemin SVG (commandes M L H V C S A Z, absolues ou relatives, arcs elliptiques
  compris), à tracer SANS remplissage, bouts ronds (round cap), jonctions rondes (round join), à
  l'épaisseur `graisse`. Un sous-chemin fermé par z est un contour fermé. Chaîne vide : pas d'encre
  (espaces). Le dictionnaire est À PLAT ET COMPLET : une lettre accentuée y a son tracé entier.
- `chasse` : largeur de la boîte des axes du glyphe. Les axes du dessin tiennent entre x = 0 et
  x = chasse, à trois débords près, assumés : la queue du Q (jusqu'à x = 10,6 pour une chasse de 10)
  et les accents des I et des i (Î Ï Í Ì î ï í ì : jusqu'à 2,75 de part et d'autre du fût).
- Graisses : la même donnée sert à toutes ; seule l'épaisseur du trait change.
  Fin 1,5 · Normal 2 (TRAIT) · Appuyé 2,5 · Gras 3.
- Points (deux-points, point, point du i, tréma…) : faits par `_pt(x, y, r)`, deux traits minuscules
  en croix de demi-longueur r (0,5 pour la ponctuation et les points des i et j, 0,35 pour le tréma).
  Une fois épaissis, ils donnent une pastille presque ronde de diamètre graisse + 2 r. On peut les
  remplacer à la fabrication par un disque de ce diamètre centré en (x, y) : c'est l'intention.
  La puce « • » est un cercle de rayon 1,6 dont une croix bouche le centre : un disque plein de
  diamètre graisse + 3,2.
- Deux deux-points : « : » (U+003A) est celui du texte, posé sur la ligne de base ; « ∶ » (U+2236)
  est celui des heures et des durées, centré sur la hauteur des chiffres (17∶30). Une fonction
  OpenType peut remplacer le premier par le second entre deux chiffres.
- Espaces : « » (U+0020) et l'insécable (U+00A0) ont une chasse de 0,8, donc une avance de INTER + 0,8 ;
  la fine insécable (U+202F) est plus étroite par ses BORDS.

Approches (blancs latéraux) et avance
-------------------------------------
- INTER = 4 : blanc par défaut entre la boîte d'axes d'un glyphe et celle du suivant (donc 2 de blanc
  visible au trait de 2).
- BORDS[caractère] = (gauche, droite) : retouche de l'approche de ce glyphe, en unités, ajoutée au
  blanc par défaut de ce côté (négatif = plus serré). Absent = (0, 0). Les chiffres n'y figurent
  jamais : leur chasse reste fixe.
- Pour un fichier de police, chaque glyphe a donc :
      approche gauche (de l'origine à l'axe x = 0) = INTER / 2 + BORDS.gauche
      approche droite (de l'axe x = chasse à l'avance) = INTER / 2 + BORDS.droite
      avance = chasse + INTER + BORDS.gauche + BORDS.droite
  (l'encre commence graisse / 2 avant l'axe : approche d'encre = approche − graisse / 2).
- KERN[(gauche, droite)] = valeur : crénage de la paire, en unités, ajouté entre les deux glyphes
  (négatif = plus serré).
- Distance composée entre l'axe x = chasse d'un glyphe a et l'axe x = 0 du suivant b :
      INTER + BORDS[a].droite + BORDS[b].gauche + KERN[(a, b)]
- Graisses et approches (ajout facultatif, qui ne modifie rien de ce qui précède) : un trait plus
  épais mange le blanc entre les lettres. `supplement_inter(graisse)` = 0,7 × (graisse − 2) donne ce
  qu'il est conseillé d'ajouter à INTER, donc à l'avance de CHAQUE glyphe, pour cette graisse
  (−0,35 au trait de 1,5 ; 0 à 2 ; +0,35 à 2,5 ; +0,7 à 3). `texte()` l'applique. Sans lui, les
  fichiers restent justes mais le Gras est serré.
- `texte()` cale la ligne sans approche extérieure : le premier glyphe commence à son axe x = 0, le
  dernier finit à son axe x = chasse.
"""

import re as _re
import unicodedata as _ud
from html import escape as _esc

LIGNE_DE_BASE = 14   # y de la ligne de base
CAP = 14             # hauteur de capitale, d'axe à axe
X_HAUT = 9.5         # hauteur d'x
ASCENDANTE = 15      # au-dessus de la ligne de base
DESCENDANTE = 4      # sous la ligne de base
EM = 22              # cadratin conseillé
TRAIT = 2            # graisse normale
INTER = 4            # blanc entre deux chasses, d'axe à axe (2 de blanc visible au trait de 2)


# ------------------------------------------------------------------ outils de dessin (purs)

def _pt(x, y, r=.4):
    """Un point : deux traits minuscules en croix, pour qu'il pèse un peu plus que le bout rond seul
    (diamètre = trait + 2 r). Un cercle plus petit que le trait laisse un trou au rendu."""
    return f"M{x - r:g} {y:g}h{2 * r:g}M{x:g} {y - r:g}v{2 * r:g}"


_ARITE = {"M": 2, "L": 2, "T": 2, "H": 1, "V": 1, "C": 6, "S": 4, "Q": 4, "A": 7, "Z": 0}
_JETON = _re.compile(r"([MmLlHhVvCcSsQqTtAaZz])|([-+]?(?:\d*\.\d+|\d+\.?))")


def _g(v):
    s = ("%.3f" % v).rstrip("0").rstrip(".")
    return "0" if s in ("-0", "") else s


def _tf(d, sx=1, sy=1, dx=0, dy=0):
    """Le tracé d, mis à l'échelle (sx, sy ; négatif = miroir) puis déplacé de (dx, dy)."""
    out = []

    def vide(cmd, args):
        haut, n = cmd.upper(), _ARITE[cmd.upper()]
        if n == 0:
            out.append(cmd)
            return
        ox, oy = (dx, dy) if cmd.isupper() else (0, 0)
        for k in range(0, len(args), n):
            a = args[k:k + n]
            if haut == "H":
                b = [a[0] * sx + ox]
            elif haut == "V":
                b = [a[0] * sy + oy]
            elif haut == "A":
                sens = a[4] if sx * sy > 0 else 1 - a[4]
                b = [a[0] * abs(sx), a[1] * abs(sy), a[2], a[3], sens, a[5] * sx + ox, a[6] * sy + oy]
            else:
                b = [v * (sy if i % 2 else sx) + (oy if i % 2 else ox) for i, v in enumerate(a)]
            out.append(cmd + " ".join(_g(v) for v in b))

    cmd, args = None, []
    for m in _JETON.finditer(d):
        if m.group(1):
            if cmd:
                vide(cmd, args)
            cmd, args = m.group(1), []
        else:
            args.append(float(m.group(2)))
    if cmd:
        vide(cmd, args)
    return "".join(out)


def _miroir(d, chasse):
    """Symétrie gauche-droite dans la chasse."""
    return _tf(d, -1, 1, chasse, 0)


# ------------------------------------------------------------------ formes partagées

_C = "M9.3 2.4A5 5 0 0 0 0 5v4a5 5 0 0 0 9.3 2.6"
_E = "M7 0H0v14h7M0 7h6"
_A = "M0 14L5 0l5 14M1.6 9.5h6.8"
_O = "M0 5a5 5 0 0 1 10 0v4a5 5 0 0 1-10 0z"
_P = "M0 14V0h4.2a3.8 3.8 0 0 1 0 7.6H0"
_S = "M7.4 2.7C6.8 1 5.6 0 4 0C1.9 0 .4 1.4 .4 3.5C.4 5.6 2 6.3 4 7C6.1 7.7 7.7 8.5 7.7 10.4C7.7 12.6 6.1 14 4 14C2.2 14 .8 13 .3 11.2"
_Y = "M0 0l4.5 7.5L9 0M4.5 7.5V14"

# bas de casse : hauteur d'x de y = 4,5 à 14, panse de 7,5 de large, arche de 7
_PANSE_D = "a3.75 3.75 0 0 1 7.5 0v2a3.75 3.75 0 0 1-7.5 0"      # depuis (0, 8.25), vers la droite
_PANSE_G = "a3.75 3.75 0 0 0-7.5 0v2a3.75 3.75 0 0 0 7.5 0"      # depuis (7.5, 8.25), vers la gauche
_a = "M.6 6.3A3.4 3.4 0 0 1 7 7.9V14M7 9.3H2.6a2.35 2.35 0 0 0 0 4.7h1.8A2.6 2.6 0 0 0 7 11.4"
_c = "M7 6.4A3.75 3.75 0 0 0 0 8.25v2a3.75 3.75 0 0 0 7 1.85"
_e = "M0 9.4h7.5V8.25a3.75 3.75 0 0 0-7.5 0v2a3.75 3.75 0 0 0 6.9 2.05"
_o = "M0 8.25" + _PANSE_D + "z"
_u = "M0 4.5v6a3.5 3.5 0 0 0 7 0M7 4.5v9.5"
_arche = "M0 4.5v9.5M0 8a3.5 3.5 0 0 1 7 0v6"
_y = "M0 4.5l3.6 9.5M7.2 4.5L2.6 16.6c-.4 1-1.1 1.4-2.2 1.4"
_i_sans_point = "M.5 4.5v9.5"

_VIRGULE = _pt(.7, 13.5, .5) + "M1.1 13.8L.2 16.6"
_APOSTROPHE = _pt(.7, 0, .5) + "M1.1 .3L.2 3.1"                    # ’ : une virgule en l'air
_APOSTROPHE_OUVRANTE = _tf(_APOSTROPHE, -1, -1, 1.2, 3.1)          # ‘ : la même, retournée
_CHEVRON = "M2.8 6L0 9.25l2.8 3.25"                                # ‹
_POUR_CENT = "M9 0L2 14M0 3a2 2 0 0 1 4 0a2 2 0 0 1-4 0zM7 11a2 2 0 0 1 4 0a2 2 0 0 1-4 0z"
_CERCLE_12 = "M0 7a6 6 0 0 1 12 0a6 6 0 0 1-12 0z"
_INTERROGATION = "M.1 3.4A3.4 3.4 0 0 1 6.9 3.4C6.9 5 6 5.9 5 6.6S3.5 8.3 3.5 9.8" + _pt(3.5, 13.5, .5)
_EXCLAMATION = "M.5 0v9.4" + _pt(.5, 13.5, .5)

GLYPHS = {
    # --- chiffres, chasse fixe de 8 ---
    "0": (8, "M0 4a4 4 0 0 1 8 0v6a4 4 0 0 1-8 0z"),
    "1": (8, "M2 3.5L5.5 0v14"),
    "2": (8, "M.1 3.1A4 4 0 0 1 8 4c0 2.1-1.5 3.5-3 5L0 14h8"),
    "3": (8, "M.8 2.5A3.3 3.3 0 0 1 4 0a3.3 3.3 0 0 1 0 6.6H3M4 6.6a3.7 3.7 0 0 1 0 7.4A3.7 3.7 0 0 1 .4 11.1"),
    "4": (8, "M6 14V0L0 9.8h8"),
    "5": (8, "M7.4 0H1.5L1 6.3C1.9 5.8 2.8 5.6 3.8 5.6a4.2 4.2 0 0 1 0 8.4A4.2 4.2 0 0 1 .1 11.8"),
    "6": (8, "M6.2 0C2.8 2.8 0 6.2 0 10a4 4 0 0 0 8 0a4 4 0 0 0-8 0"),
    "7": (8, "M0 0h8L3.2 14"),
    "8": (8, "M4 6.6a3.3 3.3 0 0 1 0-6.6a3.3 3.3 0 0 1 0 6.6a3.7 3.7 0 0 1 0 7.4a3.7 3.7 0 0 1 0-7.4z"),
    "9": (8, "M1.8 14C5.2 11.2 8 7.8 8 4a4 4 0 0 0-8 0a4 4 0 0 0 8 0"),
    # --- capitales ---
    "A": (10, _A),
    "B": (8, "M0 0h4a3.3 3.3 0 0 1 0 6.6M0 6.6h4.3a3.7 3.7 0 0 1 0 7.4H0V0"),
    "C": (9.3, _C),
    "D": (9, "M0 0h3.5a5.5 5.5 0 0 1 5.5 5.5v3a5.5 5.5 0 0 1-5.5 5.5H0z"),
    "E": (7, _E),
    "F": (7, "M7 0H0v14M0 7h6"),
    "G": (9.6, "M9.3 2.4A5 5 0 0 0 0 5v4a5 5 0 0 0 5 5a4.6 4.6 0 0 0 4.6-4.6V7.4H5.2"),
    "H": (9, "M0 0v14M9 0v14M0 7h9"),
    "I": (0, "M0 0v14"),
    "J": (6.2, "M6.2 0v10.8a3.2 3.2 0 0 1-6.2 1.1"),
    "K": (8.5, "M0 0v14M8.2 0L0 8.8M3.3 5.3L8.5 14"),
    "L": (6.5, "M0 0v14h6.5"),
    "M": (11, "M0 14V0l5.5 9.5L11 0v14"),
    "N": (9, "M0 14V0l9 14V0"),
    "O": (10, _O),
    "P": (8, _P),
    "Q": (10, _O + "M5.8 9.8l4.8 5.4"),
    "R": (8, _P + "M4.4 7.6L8 14"),
    "S": (8, _S),
    "T": (9, "M0 0h9M4.5 0v14"),
    "U": (9, "M0 0v9.5a4.5 4.5 0 0 0 9 0V0"),
    "V": (10, "M0 0l5 14L10 0"),
    "W": (14, "M0 0l3.5 14L7 2.5l3.5 11.5L14 0"),
    "X": (9, "M0 0l9 14M9 0L0 14"),
    "Y": (9, _Y),
    "Z": (8.5, "M0 0h8.5L0 14h8.5"),
    "Æ": (13, "M0 14L6.4 0v14M6.4 0h6.6M6.4 7h5.6M6.4 14h6.6M2.1 9.5h4.3"),
    "Œ": (13.6, "M7 0H5a5 5 0 0 0-5 5v4a5 5 0 0 0 5 5h2M7 0v14M7 0h6.6M7 7h5.6M7 14h6.6"),
    "Ø": (10, _O + "M9.4-.4L.6 14.4"),
    # --- bas de casse ---
    "a": (7, _a),
    "b": (7.5, "M0-1v15M0 8.25" + _PANSE_D),
    "c": (7, _c),
    "d": (7.5, "M7.5-1v15M7.5 8.25" + _PANSE_G),
    "e": (7.5, _e),
    "f": (5.2, "M5.2-1h-.8a2.6 2.6 0 0 0-2.6 2.6V14M0 4.5h4.6"),
    "g": (7.5, "M7.5 4.5v10.1a3.4 3.4 0 0 1-6.4 1.6M7.5 8.25" + _PANSE_G),
    "h": (7, "M0-1v15M0 8a3.5 3.5 0 0 1 7 0v6"),
    "i": (1, _i_sans_point + _pt(.5, .6, .5)),
    "ı": (1, _i_sans_point),
    "j": (4, "M3.5 4.5v10.7a2.8 2.8 0 0 1-2.8 2.8H0" + _pt(3.5, .6, .5)),
    "k": (7, "M0-1v15M6.6 4.5L0 10.6M2.6 8.2L7 14"),
    "l": (3.2, "M0-1v12.2a2.8 2.8 0 0 0 2.8 2.8h.4"),
    "m": (12, "M0 4.5v9.5M0 7.5a3 3 0 0 1 6 0V14M6 7.5a3 3 0 0 1 6 0V14"),
    "n": (7, _arche),
    "o": (7.5, _o),
    "p": (7.5, "M0 4.5V18M0 8.25" + _PANSE_D),
    "q": (7.5, "M7.5 4.5V18M7.5 8.25" + _PANSE_G),
    "r": (4.4, "M0 4.5v9.5M0 8a3.5 3.5 0 0 1 3.5-3.5h.9"),
    "s": (6.5, "M6.1 6.5C5.6 5.2 4.6 4.5 3.3 4.5C1.6 4.5 .4 5.5 .4 6.9C.4 8.4 1.7 8.8 3.3 9.2C5 9.7 6.3 10.2 6.3 11.7C6.3 13.1 5 14 3.3 14C1.8 14 .7 13.3 .2 12"),
    "t": (5.4, "M2 1v10.2a2.8 2.8 0 0 0 2.8 2.8h.6M0 4.5h5"),
    "u": (7, _u),
    "v": (7, "M0 4.5l3.5 9.5L7 4.5"),
    "w": (11, "M0 4.5l2.8 9.5L5.5 5.8l2.7 8.2L11 4.5"),
    "x": (6.6, "M0 4.5l6.6 9.5M6.6 4.5L0 14"),
    "y": (7.2, _y),
    "z": (6.5, "M0 4.5h6.5L0 14h6.5"),
    "ß": (7.4, "M0 14V2.4a3.4 3.4 0 0 1 6.8 0c0 1.6-1 2.6-2.6 3.3c2 .5 3.2 2 3.2 4.1A4 4.2 0 0 1 3.4 14H2.4"),
    "æ": (14.5, _a + _tf(_e, dx=7)),
    "œ": (15, _o + _tf(_e, dx=7.5)),
    "ø": (7.5, _o + "M7 4.2L.5 14.3"),
    "µ": (7, "M0 4.5V18M0 10.5a3.5 3.5 0 0 0 7 0M7 4.5v9.5"),
    # --- ponctuation ---
    ".": (1, _pt(.5, 13.5, .5)),
    ",": (1.2, _VIRGULE),
    ":": (1, _pt(.5, 6, .5) + _pt(.5, 13.5, .5)),
    "∶": (1, _pt(.5, 3.8, .5) + _pt(.5, 10.2, .5)),
    ";": (1.2, _pt(.7, 6, .5) + _VIRGULE),
    "!": (1, _EXCLAMATION),
    "¡": (1, _tf(_EXCLAMATION, -1, -1, 1, 18.5)),
    "?": (7, _INTERROGATION),
    "¿": (7, _tf(_INTERROGATION, -1, -1, 7, 18.5)),
    "'": (0, "M0-.5v3.6"),
    '"': (3, "M0-.5v3.6M3-.5v3.6"),
    "’": (1.2, _APOSTROPHE),
    "‘": (1.2, _APOSTROPHE_OUVRANTE),
    "”": (4.4, _APOSTROPHE + _tf(_APOSTROPHE, dx=3.2)),
    "“": (4.4, _APOSTROPHE_OUVRANTE + _tf(_APOSTROPHE_OUVRANTE, dx=3.2)),
    "‹": (2.8, _CHEVRON),
    "›": (2.8, _miroir(_CHEVRON, 2.8)),
    "«": (6.2, _CHEVRON + _tf(_CHEVRON, dx=3.4)),
    "»": (6.2, _miroir(_CHEVRON + _tf(_CHEVRON, dx=3.4), 6.2)),
    "(": (3, "M3-1.5C.9 1.4 0 4.6 0 8S.9 14.6 3 17.5"),
    ")": (3, _miroir("M3-1.5C.9 1.4 0 4.6 0 8S.9 14.6 3 17.5", 3)),
    "[": (2.6, "M2.6-1.5H0v19h2.6"),
    "]": (2.6, "M0-1.5h2.6v19H0"),
    "{": (4, "M4-1.5h-.4a1.8 1.8 0 0 0-1.8 1.8v5.5C1.8 7.2 1 8 0 8c1 0 1.8.8 1.8 2.2v5.5a1.8 1.8 0 0 0 1.8 1.8H4"),
    "-": (4.5, "M0 9h4.5"),
    "–": (8, "M0 9h8"),
    "—": (14, "M0 9h14"),
    "_": (8, "M0 16.5h8"),
    "/": (6, "M6 0L0 14"),
    "\\": (6, "M0 0l6 14"),
    "|": (0, "M0-1.5v19"),
    "·": (1, _pt(.5, 8.5, .5)),
    "•": (3.2, "M0 8.5a1.6 1.6 0 0 1 3.2 0a1.6 1.6 0 0 1-3.2 0z" + _pt(1.6, 8.5, .8)),
    "…": (7.4, _pt(.5, 13.5, .5) + _pt(3.7, 13.5, .5) + _pt(6.9, 13.5, .5)),
    # --- signes ---
    "&": (9.2, "M9.2 14L2.6 5.6C1.4 4.1 1.7 2.1 3 .8C4.4-.6 6.3-.1 6.9 1.9C7.4 3.5 6.2 4.9 4.6 5.9C2.4 7.3 .4 8.5 .4 10.6C.4 12.6 1.9 14 3.9 14C6.4 14 8.4 11.6 9 8.4"),
    "@": (13, "M9.1 8.5a2.6 2.6 0 1 0-5.2 0a2.6 2.6 0 0 0 5.2 0M9.1 5.9v3.4a1.95 1.95 0 0 0 3.9 0V8.5a6.5 6.5 0 1 0-3 5.5"),
    "#": (9.4, "M3.4 0L2 14M7.8 0L6.4 14M.6 4.6h8.8M0 9.4h8.8"),
    "*": (6, "M3 0v6M.4 1.5l5.2 3M5.6 1.5L.4 4.5"),
    "+": (7, "M0 7h7M3.5 3.5v7"),
    "−": (7, "M0 7h7"),
    "=": (7, "M0 5h7M0 9h7"),
    "<": (7, "M7 2.5L0 7l7 4.5"),
    ">": (7, "M0 2.5L7 7l-7 4.5"),
    "≤": (7, "M7 .8L0 4.8l7 4M0 12.6h7"),
    "≥": (7, "M0 .8l7 4l-7 4M0 12.6h7"),
    "≠": (7, "M0 5h7M0 9h7M5.3 1.8L1.7 12.2"),
    "≈": (7, "M0 5.8c1-1.7 2.2-1.7 3.5-.7s2.5 1 3.5-.7M0 9.8c1-1.7 2.2-1.7 3.5-.7s2.5 1 3.5-.7"),
    "±": (7, "M0 5.5h7M3.5 2v7M0 12.5h7"),
    "×": (6, "M0 4l6 6M6 4l-6 6"),
    "÷": (7, "M0 7h7" + _pt(3.5, 3.3, .5) + _pt(3.5, 10.7, .5)),
    "%": (11, _POUR_CENT),
    "‰": (16.5, _POUR_CENT + "M12.5 11a2 2 0 0 1 4 0a2 2 0 0 1-4 0z"),
    "°": (4, "M0 2a2 2 0 0 1 4 0a2 2 0 0 1-4 0z"),
    "^": (6, "M0 5L3 0l3 5"),
    "~": (7, "M0 8.2c1-1.7 2.2-1.7 3.5-.7s2.5 1 3.5-.7"),
    "`": (2.2, "M0-.6l2.2 2.8"),
    "§": (7, "M6.2 1.8C5.8 .7 4.8 0 3.5 0C1.9 0 .7 1 .7 2.4C.7 3.6 1.5 4.3 2.8 5L4.6 6C6 6.8 6.8 7.6 6.8 8.9C6.8 10 6 10.9 4.8 11.3"
              "M.8 13.2C1.2 14.3 2.2 15 3.5 15C5.1 15 6.3 14 6.3 12.6C6.3 11.4 5.5 10.7 4.2 10L2.4 9C1 8.2 .2 7.4 .2 6.1C.2 5 1 4.1 2.2 3.7"),
    "©": (12, _CERCLE_12 + "M7.9 5.2A2.6 2.6 0 1 0 7.9 8.8"),
    "®": (12, _CERCLE_12 + "M4.6 9.9V4.1h1.8a1.6 1.6 0 0 1 0 3.2H4.6M6.4 7.3l1.6 2.6"),
    "™": (11, "M0 0h4.4M2.2 0v5.6M6.4 5.6V0l2.3 3.6L11 0v5.6"),
    "€": (10.7, "M10.7 2.4A5 5 0 0 0 1.4 5v4a5 5 0 0 0 9.3 2.6M0 5.6h6.6M0 8.6h6"),
    "$": (8, _S + "M4-1.8V0M4 14v1.8"),
    "£": (8, "M7.7 2.3A3 3 0 0 0 1.8 3v6.5c0 2-.6 3.4-1.8 4.5h8M0 7.4h5.4"),
    "¥": (9, "M0 0l4.5 7L9 0M4.5 7v7M1.2 7.6h6.6M1.2 10.8h6.6"),
    "¢": (7, _c + "M3.7 2.6v1.9M3.7 14v1.9"),
    "←": (12, "M12 7H0M4.5 2.5L0 7l4.5 4.5"),
    "→": (12, "M0 7h12M7.5 2.5L12 7l-4.5 4.5"),
    "↑": (9, "M4.5 14V1M0 5.5L4.5 1L9 5.5"),
    "↓": (9, "M4.5 0v13M0 8.5L4.5 13L9 8.5"),
    # --- espaces ---
    " ": (.8, ""),
    "\u00a0": (.8, ""),
    "\u202f": (0, ""),
}
GLYPHS["}"] = (4, _miroir(GLYPHS["{"][1], 4))

# exposants et fractions : les chiffres réduits (le trait, lui, ne réduit pas)
for _k, _ch in enumerate("¹²³", 1):
    GLYPHS[_ch] = (4.8, _tf(GLYPHS[str(_k)][1], .6, .6))
for _ch, (_num, _den) in {"¼": ("1", "4"), "½": ("1", "2"), "¾": ("3", "4")}.items():
    GLYPHS[_ch] = (15.6, _tf(GLYPHS[_num][1], .55, .55) + "M11.5 0L4.5 14" + _tf(GLYPHS[_den][1], .55, .55, 11.2, 6.3))


# ------------------------------------------------------------------ accents

_HAUT_CAP, _HAUT_BDC = -6, -1.8        # sommet de la bande des accents (haute de 2,8) : capitales, bas de casse


def _aigu(cx, y):
    return f"M{cx - 1.1:g} {y + 2.8:g}L{cx + 1.3:g} {y:g}"


def _grave(cx, y):
    return f"M{cx - 1.3:g} {y:g}L{cx + 1.1:g} {y + 2.8:g}"


def _circonflexe(cx, y):
    return f"M{cx - 2.1:g} {y + 2.8:g}L{cx:g} {y + .3:g}L{cx + 2.1:g} {y + 2.8:g}"


def _trema(cx, y):
    return _pt(cx - 1.9, y + 1.6, .35) + _pt(cx + 1.9, y + 1.6, .35)


def _tilde(cx, y):
    return (f"M{cx - 2.6:g} {y + 2.2:g}C{cx - 2.2:g} {y + .9:g} {cx - 1.2:g} {y + .7:g} {cx:g} {y + 1.5:g}"
            f"S{cx + 2.2:g} {y + 2.1:g} {cx + 2.6:g} {y + .8:g}")


def _rond(cx, y):
    return f"M{cx - 1.4:g} {y + 1.4:g}a1.4 1.4 0 0 1 2.8 0a1.4 1.4 0 0 1-2.8 0z"


def _cedille(cx):
    return f"M{cx:g} 14v1.5a1.5 1.5 0 0 1 0 3h-1.6"


_SIGNE = {"\u0300": _grave, "\u0301": _aigu, "\u0302": _circonflexe, "\u0308": _trema, "\u0303": _tilde, "\u030a": _rond}
_AXE = {"A": 5, "E": 3.6, "I": 0, "O": 5, "U": 4.5, "N": 4.5, "Y": 4.5,
        "a": 3.7, "e": 3.75, "i": .5, "o": 3.75, "u": 3.5, "n": 3.5, "y": 3.6}
_BASE = {}                              # lettre accentuée → lettre de base (sert aux approches et au crénage)

for _ch in "ÀÂÄÁÃÅÉÈÊËÎÏÍÌÔÖÓÒÕÙÛÜÚÑŸÝàâäáãåéèêëîïíìôöóòõùûüúñÿý":
    _lettre, _marque = _ud.normalize("NFD", _ch)
    _w, _d = GLYPHS["ı" if _lettre == "i" else _lettre]
    GLYPHS[_ch] = (_w, _d + _SIGNE[_marque](_AXE[_lettre], _HAUT_CAP if _lettre.isupper() else _HAUT_BDC))
    _BASE[_ch] = _lettre
GLYPHS["Ç"] = (9.3, _C + _cedille(5))
GLYPHS["ç"] = (7, _c + _cedille(3.8))
_BASE.update({"Ç": "C", "ç": "c"})


# ------------------------------------------------------------------ approches

# Retouches d'approche (gauche, droite). Les chiffres n'en ont pas : leur chasse reste fixe.
BORDS = {
    # capitales
    "A": (-.6, -.6), "V": (-.5, -.5), "W": (-.4, -.4), "Y": (-.5, -.5), "T": (-.5, -.5),
    "L": (0, -1.2), "J": (-.5, 0), "O": (-.4, -.4), "Q": (-.4, -.4), "C": (-.4, -.6),
    "G": (-.4, -.2), "D": (0, -.4), "S": (-.3, -.3), "X": (-.3, -.3), "Z": (-.3, -.3), "K": (0, -.8),
    "F": (0, -1), "E": (0, -.6), "P": (0, -.8), "R": (0, -.4), "B": (0, -.4),
    "Æ": (-.6, -.6), "Œ": (-.4, -.6), "Ø": (-.4, -.4),
    # bas de casse : un peu plus d'air entre les fûts droits, pour le texte en petit
    "a": (-.1, .25), "b": (.25, -.15), "c": (-.15, -.5), "d": (-.15, .25), "e": (-.15, -.3), "f": (-.3, -1),
    "g": (-.15, .25), "h": (.25, .25), "i": (-.25, -.25), "ı": (-.25, -.25), "j": (-2.8, -.25), "k": (.25, -.6),
    "l": (.25, -.6), "m": (.25, .25), "n": (.25, .25), "o": (-.15, -.15), "p": (.25, -.15), "q": (-.15, .25),
    "r": (.25, -.5), "s": (-.1, -.1), "t": (-.6, -.7), "u": (.25, .25), "v": (-.6, -.6), "w": (-.5, -.5),
    "x": (-.4, -.4), "y": (-.6, -.6), "z": (-.2, -.2), "ß": (.25, -.15), "æ": (-.1, -.3), "œ": (-.15, -.3),
    "ø": (-.15, -.15), "µ": (.25, .25),
    # ponctuation et signes
    ".": (-.4, -.4), ",": (-.6, -.4), ":": (-.2, -.4), ";": (-.4, -.4), "∶": (-.8, -.8), "!": (0, -.4),
    "?": (-.3, -.3), "¿": (-.3, -.3), "…": (-.2, -.2),
    "'": (-.8, -.8), '"': (-.5, -.5), "’": (-.9, -.9), "‘": (-.9, -.9), "”": (-.5, -.5), "“": (-.5, -.5),
    "«": (-.3, -.6), "»": (-.6, -.3), "‹": (-.3, -.6), "›": (-.6, -.3),
    "(": (-.2, -1), ")": (-1, -.2), "[": (0, -.8), "]": (-.8, 0), "{": (-.3, -.8), "}": (-.8, -.3),
    "-": (-.5, -.5), "–": (-.3, -.3), "—": (-.3, -.3), "/": (-.8, -.8), "\\": (-.8, -.8),
    "−": (0, -.8), "+": (0, -.8), "*": (-.4, -.4), "°": (-.4, -.4), "^": (-.4, -.4), "`": (-.4, -.4),
    "\u202f": (-.9, -.9),
}
for _ch, _lettre in _BASE.items():
    _g_, _d_ = BORDS.get(_lettre, (0, 0))
    if _lettre in "iI" and _ch not in "íìÍÌ":        # circonflexe et tréma débordent du fût
        _g_, _d_ = _g_ + .9, _d_ + .9
    BORDS[_ch] = (_g_, _d_)


# ------------------------------------------------------------------ crénage

# Crénage par paires, en unités de grille (négatif = plus serré).
KERN = {}


def _paires(gauches, droites, valeur):
    for _a_ in gauches:
        for _b_ in droites:
            KERN[(_a_, _b_)] = valeur


_RONDES = "acdegoqs"
_RONDES_ACC = "àâéèêëôçœæ"
_paires("AÀÂ", "V", -1.6); _paires("V", "AÀÂ", -1.6)
_paires("AÀÂ", "W", -1.2); _paires("W", "AÀÂ", -1.2)
_paires("AÀÂ", "Y", -1.8); _paires("Y", "AÀÂ", -1.8)
_paires("AÀÂ", "T", -1.6); _paires("T", "AÀÂ", -1.6)
_paires("L", "TVY", -1.8); _paires("L", "W", -1.2); _paires("L", "’'", -2)
_paires("PF", "A", -1.3); _paires("PFTVY", ",.", -2); _paires("W", ",.", -1.4)
_paires("T", _RONDES, -2); _paires("T", _RONDES_ACC, -1.6); _paires("T", "rnmpuvwyxz", -1.4); _paires("T", "-–", -1.2)
_paires("V", "aeo", -1.2); _paires("V", "éèêàâô", -1); _paires("Y", "aeo", -1.8); _paires("Y", "éèêàâôu", -1.4)
_paires("W", "aeo", -.8); _paires("F", "aeo", -.6); _paires("P", "aeo", -.4)
_paires("r", ",.", -1.6); _paires("r", "acdegoq", -.4); _paires("r", "nm", .4)
_paires("f", _RONDES, -.5); _paires("f", ",.", -1); _paires("f", "f", -.3); _paires("f", "’'”)]}", .8); _paires("f", "ïî", .6)
_paires("vwy", ",.", -1.2)
_paires("«", "\u00a0\u202f", -.5); _paires("\u00a0\u202f", "»", -.5)
_paires("−+-–", "1", -1.2)
_paires("A", "1", -1.6); _paires("B", "1", -1.2)        # A1, B1 : les noms des sorties
_paires("([{", "j", 1.4)


# ------------------------------------------------------------------ composition

def _n(v):
    return ("%.2f" % v).rstrip("0").rstrip(".")


def supplement_inter(graisse):
    """Ce qu'il est conseillé d'ajouter à INTER pour une graisse donnée (voir le contrat en tête)."""
    return .7 * (graisse - TRAIT)


def _pose(chaine, inter):
    x, out, last = 0.0, [], len(chaine) - 1
    for k, ch in enumerate(chaine):
        w, d = GLYPHS[ch]
        left, right = BORDS.get(ch, (0, 0))
        if k:
            x += left + KERN.get((chaine[k - 1], ch), 0)
        if d:
            out.append((x, d))
        x += w
        if k < last:
            x += right + inter
    return x, out


def largeur(chaine, taille, inter=INTER):
    """Largeur en pixels de la ligne composée (bords du trait normal compris)."""
    return (_pose(chaine, inter)[0] + 2) * taille / 16


def texte(chaine, taille, graisse=TRAIT, couleur="currentColor", inter=None, style=""):
    """Compose une ligne.

    taille : hauteur visible d'une capitale en pixels (14 d'axe à axe + un trait de 2 = 16 unités).
             Pour un corps donné en pixels : taille = corps × 16 / EM.
    graisse : épaisseur du trait en unités de la grille (1,5 fin, 2 normal, 2,5 appuyé, 3 gras).
    La boîte du <svg> est calée sur la capitale : le bas de la boîte est le bas des lettres ; accents,
    ascendantes, descendantes, virgule et cédille dépassent (overflow visible).
    """
    if inter is None:
        inter = INTER + supplement_inter(graisse)
    total, glyphes = _pose(chaine, inter)
    w = (total + 2) * taille / 16
    corps = "".join(f'<path transform="translate({_n(x)} 0)" d="{d}"/>' for x, d in glyphes)
    return (f'<svg viewBox="-1 -1 {_n(total + 2)} 16" width="{_n(w)}" height="{_n(taille)}" fill="none" stroke="{couleur}" '
            f'stroke-width="{_n(graisse)}" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="{_esc(chaine, quote=True)}" '
            f'style="display: block; overflow: visible; flex: none; {style}">{corps}</svg>')
