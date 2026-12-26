#!/usr/bin/env python3
"""Fabrique les fichiers de la police « Regie » à partir des squelettes en trait de police.py.

    python build.py [chemin/vers/police.py] [--sortie DOSSIER] [--sans-controle]

Pour chaque graisse : épaissit chaque squelette (bouts ronds, jonctions rondes), fusionne les
recouvrements, oriente les contours, convertit en courbes quadratiques et monte une police TrueType
(fontTools.fontBuilder). Écrit dist/Regie-<Graisse>.ttf et .woff2, dist/regie.css et specimen.html.

Les données (GLYPHS, BORDS, KERN, INTER, EM…) sont relues à chaque exécution : aucune liste de
glyphes n'est figée ici. Ce script ne dessine ni ne retouche aucun glyphe.
"""
from __future__ import annotations

import argparse
import html
import importlib.util
import math
import sys
import time
import unicodedata
from pathlib import Path as Chemin

import pathops
from fontTools.agl import UV2AGL
from fontTools.fontBuilder import FontBuilder
from fontTools.otlLib.maxContextCalc import maxCtxFont
from fontTools.pens.basePen import decomposeQuadraticSegment
from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools.pens.recordingPen import RecordingPen
from fontTools.pens.reverseContourPen import ReverseContourPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.svgLib.path import parse_path
from fontTools.ttLib import TTFont, newTable
from fontTools.ttLib.tables._g_a_s_p import GASP_DOGRAY, GASP_SYMMETRIC_SMOOTHING

ICI = Chemin(__file__).resolve().parent
DONNEES_PAR_DEFAUT = ICI / "police.py"   # le dessin, à côté de ce script

FAMILLE = "Regie"
VERSION = "1.000"
UPM = 1000
# (sous-famille, épaisseur du trait en unités de grille, poids CSS)
GRAISSES = (("Light", 1.5, 300), ("Regular", 2.0, 400), ("SemiBold", 2.5, 600), ("Bold", 3.0, 700))

# Métriques verticales, en unités de grille comptées depuis la ligne de base : 21,75 + 5,75 =
# 27,5 unités, soit 1,25 corps pour un cadratin de 22. Leur partage centre une capitale normale
# (encre de 0 à 16) dans sa ligne : un libellé tombe au milieu de son bouton. Les accents des
# capitales dépassent la montante, comme dans la plupart des polices ; rien n'est rogné pour autant.
MONTANTE = 21.75
DESCENDANTE = 5.75
EM_DE_REPLI = 16 / 0.7            # sans EM dans les données : capitale normale visible = 0,7 corps
CHASSE_NOTDEF = 8                 # .notdef : un cadre de la taille d'un chiffre
SOULIGNE = 2.5                    # axe du souligné, en unités sous la ligne de base

TOLERANCE = 0.25                  # écart admis (unités de police) en passant des coniques aux quadratiques
PAS_DU_CONTROLE = 25              # maille (unités de police) du contrôle de l'encre de chaque glyphe
PAS_FIN_DU_CONTROLE = 9           # maille fine, là où le glyphe final diffère du trait brut
MARGE_DU_CONTROLE = 3             # bande non jugée de part et d'autre du bord du trait
CHIFFRES = "0123456789"
DEUX_POINTS, DEUX_POINTS_DES_HEURES = 0x003A, 0x2236     # « : » du texte, « ∶ » centré sur les chiffres
ESPACES_AJOUTEES = (0x00A0, 0x202F)   # créées à partir de l'espace si les données ne les donnent pas


class Echec(Exception):
    """L'épaississement d'un squelette n'a pas donné un contour fiable."""


# ------------------------------------------------------------------ lecture des données

def charger(chemin: Chemin):
    """Importe police.py sans rien écrire à côté (pas de __pycache__). Le fichier peut être en cours
    d'écriture : on réessaie quelques fois avant d'abandonner."""
    sys.dont_write_bytecode = True
    derniere = None
    for _ in range(5):
        try:
            spec = importlib.util.spec_from_file_location("police_regie_donnees", chemin)
            module = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(module)
            if getattr(module, "GLYPHS", None):
                return module
            derniere = ValueError("GLYPHS absent ou vide")
        except Exception as erreur:  # noqa: BLE001 — fichier peut-être à moitié écrit : on réessaie
            derniere = erreur
        time.sleep(1.5)
    raise SystemExit(f"Impossible de lire {chemin} : {derniere}")


def inter_de_la_graisse(donnees, trait: float) -> float:
    """Le blanc entre deux chasses pour cette graisse : INTER, plus le supplément que les données
    conseillent (supplement_inter) et que texte() applique. Il s'ajoute à l'avance de chaque glyphe,
    moitié à gauche, moitié à droite."""
    supplement = getattr(donnees, "supplement_inter", None)
    return donnees.INTER + (supplement(trait) if supplement else 0)


def nom_de_glyphe(code: int) -> str:
    if code in UV2AGL:
        return UV2AGL[code]
    return f"uni{code:04X}" if code <= 0xFFFF else f"u{code:05X}"


def est_un_blanc(caractere: str) -> bool:
    return unicodedata.category(caractere) in ("Zs", "Zl", "Zp", "Cf", "Cc")


# ------------------------------------------------------------------ du squelette au contour

def assise(donnees, trait: float) -> float:
    """Ordonnée (repère du dessin, y vers le bas) qui devient la ligne de base de la police.

    Le dessin place l'AXE du trait sur sa ligne de base : l'encre en déborde d'un demi-trait, plus
    ou moins selon la graisse. Dans la police, c'est le BAS de l'encre qui se pose sur la ligne de
    base : le pied des lettres tombe alors sur une rangée de pixels au lieu d'être à cheval sur
    deux (texte moins flou), et au même endroit dans les quatre graisses.
    """
    return getattr(donnees, "LIGNE_DE_BASE", donnees.CAP) + trait / 2


def squelette(trace: str, decalage_x: float, base: float, echelle: float) -> pathops.Path:
    """Le tracé SVG (axe du trait, y vers le bas) en unités de police (y vers le haut)."""
    chemin = pathops.Path()
    transforme = TransformPen(chemin.getPen(), (echelle, 0, 0, -echelle, decalage_x * echelle, base * echelle))
    parse_path(trace, transforme)
    return chemin


def _copie(chemin: pathops.Path) -> pathops.Path:
    double = pathops.Path()
    double.addPath(chemin)
    return double


def _trait(chemin: pathops.Path, largeur: float) -> pathops.Path:
    epaissi = _copie(chemin)
    epaissi.stroke(largeur, pathops.LineCap.ROUND_CAP, pathops.LineJoin.ROUND_JOIN, 4)
    return epaissi


def _sous_chemins(chemin: pathops.Path):
    for contour in chemin.contours:
        seul = pathops.Path()
        seul.addPath(contour)
        yield seul


# Les stratégies de fusion : (squelette, largeur du trait, disques à réunir au trait) → contours fusionnés.
# Aucune n'est sûre à elle seule (la fusion de courbes qui se frôlent a ses ratés) ; epaissir() les
# essaie dans l'ordre et contrôle le résultat de chacune.

def _fusion_directe(axe, largeur, disques=()):
    epaissi = _trait(axe, largeur)
    for disque in disques:
        epaissi.addPath(disque)
    return pathops.simplify(epaissi, fix_winding=False, keep_starting_points=False)


def _fusion_en_quadratiques(axe, largeur, disques=()):
    epaissi = _trait(axe, largeur)
    for disque in disques:
        epaissi.addPath(disque)
    epaissi.convertConicsToQuads(TOLERANCE)
    return pathops.simplify(epaissi, fix_winding=False, keep_starting_points=False)


def _reunion(morceaux):
    reunion = pathops.OpBuilder(fix_winding=False, keep_starting_points=False)
    for morceau in morceaux:
        reunion.add(pathops.simplify(morceau, fix_winding=False, keep_starting_points=False), pathops.PathOp.UNION)
    return reunion.resolve()


def _fusion_par_morceaux(axe, largeur, disques=()):
    return _reunion([_trait(morceau, largeur) for morceau in _sous_chemins(axe)] + list(disques))


def _fusion_par_segments(axe, largeur, disques=()):
    """Avec des bouts et des jonctions ronds, le trait d'un tracé est exactement la réunion des traits
    de chacun de ses segments : c'est la décomposition la plus simple à fusionner."""
    morceaux = []
    for contour in axe.contours:
        courant = depart = None
        for nom, points in contour.segments:
            if nom == "moveTo":
                courant = depart = points[0]
                continue
            segment = pathops.Path()
            segment.moveTo(*courant)
            if nom == "lineTo":
                segment.lineTo(*points[0])
            elif nom == "curveTo":
                segment.cubicTo(*points[0], *points[1], *points[2])
            elif nom == "qCurveTo":
                for controle, arrivee in decomposeQuadraticSegment(points):
                    segment.quadTo(*controle, *arrivee)
            elif nom == "closePath" and courant != depart:
                segment.lineTo(*depart)
            else:
                continue
            courant = depart if nom == "closePath" else points[-1]
            morceaux.append(_trait(segment, largeur))
    return _reunion(morceaux + list(disques))


def _fusion_en_deux_temps(axe, largeur, disques=()):
    """Le trait d'abord, les disques ensuite."""
    return _reunion([_fusion_directe(axe, largeur), *disques])


STRATEGIES = (_fusion_directe, _fusion_en_quadratiques, _fusion_par_morceaux, _fusion_par_segments,
              _fusion_en_deux_temps)


def _aplatir(operations, pas=4):
    """Un contour enregistré → polygone approché (assez pour une aire et un test d'inclusion)."""
    points, courant = [], None
    for nom, args in operations:
        if nom == "moveTo":
            courant = args[0]
            points.append(courant)
        elif nom == "lineTo":
            courant = args[0]
            points.append(courant)
        elif nom == "qCurveTo":
            if args[-1] is None:     # contour TrueType sans point sur la courbe : le départ est implicite
                (ax, ay), (bx, by) = args[-2], args[0]
                courant = ((ax + bx) / 2, (ay + by) / 2)
                points.append(courant)
                args = args[:-1] + (courant,)
            for (cx, cy), (x, y) in decomposeQuadraticSegment(args):
                x0, y0 = courant
                for k in range(1, pas + 1):
                    t = k / pas
                    points.append(((1 - t) ** 2 * x0 + 2 * t * (1 - t) * cx + t * t * x,
                                   (1 - t) ** 2 * y0 + 2 * t * (1 - t) * cy + t * t * y))
                courant = (x, y)
        elif nom == "curveTo":
            (ax, ay), (bx, by), (x, y) = args
            x0, y0 = courant
            for k in range(1, pas + 1):
                t = k / pas
                u = 1 - t
                points.append((u ** 3 * x0 + 3 * u * u * t * ax + 3 * u * t * t * bx + t ** 3 * x,
                               u ** 3 * y0 + 3 * u * u * t * ay + 3 * u * t * t * by + t ** 3 * y))
            courant = (x, y)
    return points


def _aire(polygone) -> float:
    """Aire signée, y vers le haut : positive = sens inverse des aiguilles d'une montre."""
    total = 0.0
    for (x0, y0), (x1, y1) in zip(polygone, polygone[1:] + polygone[:1]):
        total += x0 * y1 - x1 * y0
    return total / 2


def _dedans(point, polygone) -> bool:
    x, y = point
    dedans = False
    for (x0, y0), (x1, y1) in zip(polygone, polygone[1:] + polygone[:1]):
        if (y0 > y) != (y1 > y) and x < x0 + (y - y0) * (x1 - x0) / (y1 - y0):
            dedans = not dedans
    return dedans


def _contours(chemin: pathops.Path):
    """Découpe un chemin fusionné en contours fermés (listes d'opérations de « pen »)."""
    enregistre = RecordingPen()
    chemin.draw(enregistre)
    contours, courant = [], []
    for nom, args in enregistre.value:
        courant.append(("closePath" if nom == "endPath" else nom, args))
        if nom in ("closePath", "endPath"):
            contours.append(courant)
            courant = []
    return [c for c in contours if len(c) >= 2]


def _segments_de_l_axe(axe: pathops.Path):
    """Le squelette (unités de police) en petits segments de droite, pour mesurer des distances."""
    enregistre = RecordingPen()
    axe.draw(enregistre)
    segments, courant = [], []
    for nom, args in enregistre.value:
        courant.append((nom, args))
        if nom in ("closePath", "endPath"):
            points = _aplatir(courant, pas=12)
            if nom == "closePath" and points and points[0] != points[-1]:
                points.append(points[0])
            segments += list(zip(points, points[1:])) or [(points[0], points[0])]
            courant = []
    return segments


def _distance(point, segments) -> float:
    px, py = point
    meilleure = math.inf
    for (x0, y0), (x1, y1) in segments:
        dx, dy = x1 - x0, y1 - y0
        norme = dx * dx + dy * dy
        t = 0.0 if norme == 0 else max(0.0, min(1.0, ((px - x0) * dx + (py - y0) * dy) / norme))
        ex, ey = px - (x0 + t * dx), py - (y0 + t * dy)
        carre = ex * ex + ey * ey
        if carre < meilleure:
            meilleure = carre
    return math.sqrt(meilleure)


def _points_du_vide(i: int, polygones):
    """Des points du blanc que borde le contour i (un vide) : sur quelques horizontales, les milieux
    des intervalles hors encre (règle pair-impair sur tous les contours) qui touchent ce contour.
    Les îlots d'encre posés dans le vide (le R d'un ®) sont ainsi évités."""
    ys = [p[1] for p in polygones[i]]
    bas, haut = min(ys), max(ys)
    points = []
    for part in (0.5, 0.25, 0.75):
        y = bas + (haut - bas) * part + 0.137
        coupes = sorted(
            (x0 + (y - y0) * (x1 - x0) / (y1 - y0), j)
            for j, polygone in enumerate(polygones)
            for (x0, y0), (x1, y1) in zip(polygone, polygone[1:] + polygone[:1]) if (y0 > y) != (y1 > y))
        for k in range(1, len(coupes) - 1, 2):       # après un nombre pair de bords : hors encre
            (xa, ja), (xb, jb) = coupes[k], coupes[k + 1]
            if i in (ja, jb) and xb - xa > 0.5:
                points.append(((xa + xb) / 2, y))
    return points


def points_en_croix(axe: pathops.Path, demi_bras_max: float):
    """Sépare du squelette les points dessinés « en croix » (deux traits minuscules, l'un horizontal,
    l'autre vertical, de même longueur et de même milieu : deux-points, point du i, tréma…).
    Rend (le reste du squelette, [(x, y, demi-longueur du bras)]). Un vrai signe plus a des bras bien
    plus longs que le demi-trait : il n'est pas pris pour un point."""
    contours = list(axe.contours)
    traits = []
    for contour in contours:
        morceaux = list(contour.segments)
        simple = [nom for nom, _ in morceaux] == ["moveTo", "lineTo", "endPath"]
        traits.append((*morceaux[0][1][0], *morceaux[1][1][0]) if simple else None)

    def croix(p, q):
        if p is None or q is None:
            return None
        (ax, ay, bx, by), (cx, cy, dx, dy) = p, q
        tolerance = 0.02
        horizontal_puis_vertical = abs(ay - by) < tolerance and abs(cx - dx) < tolerance
        vertical_puis_horizontal = abs(ax - bx) < tolerance and abs(cy - dy) < tolerance
        if not (horizontal_puis_vertical or vertical_puis_horizontal):
            return None
        bras_p, bras_q = math.hypot(bx - ax, by - ay) / 2, math.hypot(dx - cx, dy - cy) / 2
        milieu_p, milieu_q = ((ax + bx) / 2, (ay + by) / 2), ((cx + dx) / 2, (cy + dy) / 2)
        if (abs(bras_p - bras_q) > tolerance or math.dist(milieu_p, milieu_q) > tolerance
                or not 0 < bras_p <= demi_bras_max):
            return None
        return (*milieu_p, bras_p)

    reste, pastilles, i = pathops.Path(), [], 0
    while i < len(contours):
        trouve = croix(traits[i], traits[i + 1]) if i + 1 < len(contours) else None
        if trouve:
            pastilles.append(trouve)
            i += 2
        else:
            reste.addPath(contours[i])
            i += 1
    return reste, pastilles


def _disque(x: float, y: float, rayon: float) -> pathops.Path:
    disque = pathops.Path()
    disque.moveTo(x, y)
    disque.lineTo(x, y)
    disque.stroke(2 * rayon, pathops.LineCap.ROUND_CAP, pathops.LineJoin.ROUND_JOIN, 4)
    return disque


class Encre:
    """L'encre idéale d'un glyphe, sans se fier à l'outil qui épaissit : tout ce qui est à moins d'un
    demi-trait du squelette, plus les pastilles (disques) qui remplacent les points en croix."""

    def __init__(self, axe: pathops.Path, rayon: float, pastilles=()):
        self.segments = _segments_de_l_axe(axe)
        self.rayon = rayon
        self.pastilles = [(x, y, rayon + bras) for x, y, bras in pastilles]     # (centre, rayon du disque)
        # Le trait brut, avant fusion : sert seulement à repérer où une fusion a pu se tromper.
        self.bruts = ([_trait(axe, 2 * rayon)] if self.segments else []) + [_disque(*p) for p in self.pastilles]

    def ecart(self, point) -> float:
        """Distance au bord de l'encre idéale ; négative à l'intérieur."""
        ecart = _distance(point, self.segments) - self.rayon if self.segments else math.inf
        for x, y, rayon in self.pastilles:
            ecart = min(ecart, math.hypot(point[0] - x, point[1] - y) - rayon)
        return ecart

    def dans_le_brut(self, point) -> bool:
        return any(brut.contains(point) for brut in self.bruts)

    def boite(self):
        xs = [p[0] for s in self.segments for p in s] + [x + k * r for x, _, r in self.pastilles for k in (-1, 1)]
        ys = [p[1] for s in self.segments for p in s] + [y + k * r for _, y, r in self.pastilles for k in (-1, 1)]
        return min(xs) - self.rayon, min(ys) - self.rayon, max(xs) + self.rayon, max(ys) + self.rayon


def _glyphe(chemin: pathops.Path, encre: Encre):
    """Chemin fusionné → (glyphe TrueType, nombre de faux vides rebouchés). Contours extérieurs dans le
    sens des aiguilles d'une montre, vides dans l'autre sens (la profondeur d'emboîtement est
    recalculée ici, sans se fier à l'orientation rendue par la fusion).

    Un vide dont l'intérieur est à moins d'un demi-trait du squelette n'en est pas un : c'est le
    défaut connu des épaississeurs quand une courbe est plus serrée que le demi-trait (petit cercle
    au trait gras). Il est rebouché, puisque l'encre est par définition tout ce qui est à moins d'un
    demi-trait de l'axe."""
    contours = _contours(chemin)
    polygones = [_aplatir(c) for c in contours]
    plume = TTGlyphPen(None)
    quadratique = Cu2QuPen(plume, max_err=0.5)
    rebouches = 0
    for i, (contour, polygone) in enumerate(zip(contours, polygones)):
        aire = _aire(polygone)
        if abs(aire) < 1:            # éclat sans surface laissé par la fusion
            continue
        temoins = polygone[:: max(1, len(polygone) // 3)][:3]
        profondeurs = sorted(
            sum(1 for j, autre in enumerate(polygones) if j != i and _dedans(t, autre)) for t in temoins)
        est_un_vide = profondeurs[len(profondeurs) // 2] % 2 == 1
        if est_un_vide:
            blancs = _points_du_vide(i, polygones)
            if blancs and all(encre.ecart(p) < -1 for p in blancs):
                rebouches += 1       # faux vide : rebouché
                continue
        a_inverser = (aire > 0) != est_un_vide
        enregistre = RecordingPen()
        enregistre.value = contour
        enregistre.replay(ReverseContourPen(quadratique) if a_inverser else quadratique)
    return plume.glyph(), rebouches


def _defauts(glyphe, encre: Encre) -> int:
    """Contrôle l'encre du glyphe final contre l'encre idéale. Les points trop près du bord (arrondi
    des coordonnées, courbes approchées) ne sont pas jugés.

    Deux mailles : une large, où chaque point est jugé à la distance ; une fine, où la distance n'est
    calculée que là où le glyphe final et le trait brut (avant fusion) ne sont pas d'accord — c'est là
    que se logent les ratés d'une fusion. Rend le nombre de points fautifs : vide bouché, trou à tort,
    morceau perdu, contour mal orienté."""
    final = pathops.Path()           # remplissage non nul, comme un moteur de rendu de polices
    glyphe.draw(final.getPen(), None)
    gauche, bas, droite, haut = encre.boite()
    gauche, bas = gauche - PAS_DU_CONTROLE, bas - PAS_DU_CONTROLE
    droite, haut = droite + PAS_DU_CONTROLE, haut + PAS_DU_CONTROLE

    def fautif(point) -> bool:
        ecart = encre.ecart(point)
        return abs(ecart) > MARGE_DU_CONTROLE and final.contains(point) != (ecart < 0)

    defauts = 0
    y = bas + 3.7
    while y < haut:
        x = gauche + 3.3
        while x < droite:
            defauts += fautif((x, y))
            x += PAS_DU_CONTROLE
        y += PAS_DU_CONTROLE
    y = bas + 1.9
    while y < haut:
        x = gauche + 1.3
        while x < droite:
            if final.contains((x, y)) != encre.dans_le_brut((x, y)):
                defauts += fautif((x, y))
            x += PAS_FIN_DU_CONTROLE
        y += PAS_FIN_DU_CONTROLE
    return defauts


def epaissir(axe: pathops.Path, largeur: float, controle: bool, pastilles=()):
    """Squelette → (glyphe TrueType, nom de la stratégie retenue, faux vides rebouchés).

    `pastilles` : points en croix déjà retirés de `axe` (voir points_en_croix), rendus en disques de
    diamètre trait + 2 × demi-bras. Essaie les stratégies de fusion dans l'ordre et garde la première
    dont l'encre est bien l'encre idéale."""
    encre = Encre(axe, largeur / 2, pastilles)
    if not encre.segments and not encre.pastilles:
        raise Echec("tracé sans aucun segment")
    raisons = []
    for strategie in STRATEGIES:
        try:
            fusionne = strategie(axe, largeur, [_disque(*p) for p in encre.pastilles])
            fusionne.convertConicsToQuads(TOLERANCE)
            glyphe, rebouches = _glyphe(fusionne, encre)
            if glyphe.numberOfContours <= 0:
                raise Echec("aucun contour")
            if controle:
                defauts = _defauts(glyphe, encre)
                if defauts:
                    raise Echec(f"{defauts} points d'encre en désaccord avec le trait")
            return glyphe, strategie.__name__, rebouches
        except (pathops.PathOpsError, Echec, ValueError, ZeroDivisionError) as erreur:
            raisons.append(f"{strategie.__name__} : {erreur}")
    raise Echec(" ; ".join(raisons))


# ------------------------------------------------------------------ une graisse

def construire(donnees, sous_famille: str, trait: float, poids: int, verticales: dict, controle: bool,
               en_croix: bool = False):
    """Monte la police d'une graisse. Rend (TTFont, bilan)."""
    glyphes_source = donnees.GLYPHS
    bords = getattr(donnees, "BORDS", {})
    crenage = getattr(donnees, "KERN", {}) or {}
    inter = inter_de_la_graisse(donnees, trait)
    base = assise(donnees, trait)
    echelle = UPM / getattr(donnees, "EM", EM_DE_REPLI)
    largeur = trait * echelle

    bilan = {"sans_trace": [], "echecs": [], "ignores": [], "chasses_nulles": [], "replis": [],
             "espaces_ajoutees": [], "paires": 0, "paires_ignorees": [], "calt": False, "rebouches": [], "pastilles": 0}
    noms, glyphes, mesures, table_cmap = [".notdef"], {}, {}, {}

    # .notdef : un simple cadre, épaissi comme le reste.
    approche = inter / 2
    cadre = squelette(f"M0 0h{CHASSE_NOTDEF}v{donnees.CAP}h-{CHASSE_NOTDEF}z", approche, base, echelle)
    glyphes[".notdef"] = epaissir(cadre, largeur, controle)[0]
    mesures[".notdef"] = round((CHASSE_NOTDEF + inter) * echelle)

    for caractere in sorted(glyphes_source, key=lambda c: (len(c), c)):
        if len(caractere) != 1:
            bilan["ignores"].append(caractere)          # une clé qui n'est pas un caractère seul
            continue
        chasse, trace = glyphes_source[caractere]
        gauche, droite = bords.get(caractere, (0, 0))
        avance = round((chasse + inter + gauche + droite) * echelle)
        nom = nom_de_glyphe(ord(caractere))
        if avance < 0:
            bilan["echecs"].append((caractere, f"chasse d'avance négative ({avance})"))
            continue
        if not trace.strip():
            if not est_un_blanc(caractere):
                bilan["sans_trace"].append(caractere)
                continue
            glyphe = TTGlyphPen(None).glyph()
        else:
            try:
                axe = squelette(trace, inter / 2 + gauche, base, echelle)
                pastilles = []
                if not en_croix:
                    axe, pastilles = points_en_croix(axe, getattr(donnees, "TRAIT", 2) / 2 * echelle)
                glyphe, strategie, rebouches = epaissir(axe, largeur, controle, pastilles)
                bilan["pastilles"] += len(pastilles)
            except Exception as erreur:  # noqa: BLE001 — un glyphe raté ne doit pas arrêter la chaîne
                bilan["echecs"].append((caractere, f"{type(erreur).__name__} : {erreur}"))
                continue
            if strategie != STRATEGIES[0].__name__:
                bilan["replis"].append((caractere, strategie))
            if rebouches:
                bilan["rebouches"].append(caractere)
        if avance == 0:
            bilan["chasses_nulles"].append(caractere)
        noms.append(nom)
        glyphes[nom] = glyphe
        mesures[nom] = avance
        table_cmap[ord(caractere)] = nom

    # Espaces insécables : à défaut de dessin propre, elles renvoient au glyphe de l'espace.
    if 0x20 in table_cmap:
        for code in ESPACES_AJOUTEES:
            if code not in table_cmap:
                table_cmap[code] = table_cmap[0x20]
                bilan["espaces_ajoutees"].append(code)

    constructeur = FontBuilder(unitsPerEm=UPM, isTTF=True)
    constructeur.setupGlyphOrder(noms)
    constructeur.setupCharacterMap(table_cmap)
    constructeur.setupGlyf(glyphes)
    table_glyf = constructeur.font["glyf"]
    constructeur.setupHorizontalMetrics(
        {nom: (mesures[nom], getattr(table_glyf[nom], "xMin", 0) if glyphes[nom].numberOfContours else 0)
         for nom in noms})
    constructeur.setupHorizontalHeader(ascent=verticales["montante"], descent=-verticales["descendante"], lineGap=0)

    complet = f"{FAMILLE} {sous_famille}"
    lie = sous_famille in ("Regular", "Bold")       # seules ces deux-là partagent la famille de base
    noms_de_la_police = {
        "familyName": FAMILLE if lie else complet,
        "styleName": sous_famille if lie else "Regular",
        "uniqueFontIdentifier": f"{FAMILLE}-{sous_famille};{VERSION}",
        "fullName": complet,
        "psName": f"{FAMILLE}-{sous_famille}",
        "version": f"Version {VERSION}",
    }
    if not lie:
        noms_de_la_police["typographicFamily"] = FAMILLE
        noms_de_la_police["typographicSubfamily"] = sous_famille
    constructeur.setupNameTable(noms_de_la_police)

    gras = sous_famille == "Bold"
    cap_visible = round((donnees.CAP + trait) * echelle)
    x_visible = round((getattr(donnees, "X_HAUT", donnees.CAP * 0.68) + trait) * echelle)
    constructeur.setupOS2(
        version=4,
        usWeightClass=poids,
        usWidthClass=5,
        fsType=0,
        fsSelection=(0x20 if gras else 0x40) | 0x80,          # gras ou normal, + USE_TYPO_METRICS
        achVendID="NONE",
        sTypoAscender=verticales["montante"],
        sTypoDescender=-verticales["descendante"],
        sTypoLineGap=0,
        usWinAscent=verticales["encre_haut"],
        usWinDescent=verticales["encre_bas"],
        sxHeight=x_visible,
        sCapHeight=cap_visible,
        yStrikeoutPosition=round(x_visible / 2),
        yStrikeoutSize=round(largeur),
        usDefaultChar=0,
        usBreakChar=0x20,
    )
    constructeur.setupPost(underlinePosition=round(-SOULIGNE * echelle), underlineThickness=round(largeur))
    police = constructeur.font
    police["head"].macStyle = 1 if gras else 0
    police["head"].fontRevision = float(VERSION)
    police["OS/2"].recalcUnicodeRanges(police)
    police["OS/2"].recalcCodePageRanges(police)
    police["OS/2"].recalcAvgCharWidth(police)

    # Pas d'instructions de rendu : on demande seulement le lissage à toutes les tailles.
    gasp = newTable("gasp")
    gasp.version = 1
    gasp.gaspRange = {0xFFFF: GASP_DOGRAY | GASP_SYMMETRIC_SMOOTHING}
    police["gasp"] = gasp

    # Deux-points des heures : un « : » entre deux chiffres prend le glyphe de U+2236 (fonction « calt »,
    # active par défaut dans les navigateurs). L'application écrit des « : » ordinaires partout.
    fonctions = []
    chiffres_presents = [table_cmap[ord(c)] for c in CHIFFRES if ord(c) in table_cmap]
    if chiffres_presents and DEUX_POINTS in table_cmap and DEUX_POINTS_DES_HEURES in table_cmap:
        classe = " ".join("\\" + nom for nom in chiffres_presents)
        fonctions.append(
            f"@chiffres = [{classe}];\n"
            "feature calt {\n"
            f"    sub @chiffres \\{table_cmap[DEUX_POINTS]}' @chiffres by \\{table_cmap[DEUX_POINTS_DES_HEURES]};\n"
            "} calt;\n")
        bilan["calt"] = True

    # Crénage : KERN → GPOS, fonction « kern ».
    regles = []
    for (a, b), valeur in sorted(crenage.items()):
        connus = len(a) == 1 and len(b) == 1 and ord(a) in table_cmap and ord(b) in table_cmap
        decalage = round(valeur * echelle)
        if not connus:
            bilan["paires_ignorees"].append((a, b))
        elif decalage:
            regles.append(f"    pos \\{table_cmap[ord(a)]} \\{table_cmap[ord(b)]} {decalage};")
    if regles:
        fonctions.append("feature kern {\n" + "\n".join(regles) + "\n} kern;\n")
    if fonctions:
        constructeur.addOpenTypeFeatures("languagesystem DFLT dflt;\nlanguagesystem latn dflt;\n" + "".join(fonctions))
        police["OS/2"].usMaxContext = maxCtxFont(police)
    bilan["paires"] = len(regles)

    encres = {nom: g for nom, g in glyphes.items() if g.numberOfContours}
    haut = max((g.yMax for g in encres.values()), default=0)
    bas = min((g.yMin for g in encres.values()), default=0)
    inverse = {nom: chr(code) for code, nom in table_cmap.items()}
    bilan["plus_hauts"] = sorted(inverse.get(nom, nom) for nom, g in encres.items() if g.yMax == haut)
    bilan["plus_bas"] = sorted(inverse.get(nom, nom) for nom, g in encres.items() if g.yMin == bas)
    chiffres = {c: mesures[table_cmap[ord(c)]] for c in CHIFFRES if ord(c) in table_cmap}
    bilan.update(glyphes=len(noms), caracteres=len(table_cmap), encre_haut=haut, encre_bas=-bas,
                 chiffres=chiffres, cap=cap_visible, x=x_visible,
                 points=sum(len(g.coordinates) for g in glyphes.values() if g.numberOfContours))
    return police, bilan


# ------------------------------------------------------------------ feuille de style et spécimen

def feuille_css() -> str:
    blocs = []
    for sous_famille, _, poids in GRAISSES:
        blocs.append(
            "@font-face {\n"
            f'  font-family: "{FAMILLE}";\n'
            "  font-style: normal;\n"
            f"  font-weight: {poids};\n"
            "  font-display: swap;\n"
            f'  src: url("{FAMILLE}-{sous_famille}.woff2") format("woff2");\n'
            "}\n")
    return "/* Police « Regie » — fichier produit par build.py, ne pas modifier à la main. */\n" + "\n".join(blocs)


PARAGRAPHE = ("Dès Noël, où un zéphyr haï me vêt de glaçons würmiens, je dîne d’exquis rôtis de bœuf au kir, "
              "à l’aÿ d’âge mûr, & cætera. Portez ce vieux whisky au juge blond qui fume : « Voilà ! » "
              "Scène : Jeu — Écoute à 48 % (−18,5 dB), sorties A1 et B1, 17:30, durée 1:23 / 3:34. "
              "L’Œuvre de l’Île, ÉTÉ COMME HIVER, ÇA Où ? l’été à Besançon… n° 1/2, 3 × 4 = 12, café@régie.fr")


def specimen(caracteres: list[str]) -> str:
    """Page de contrôle en vrai texte HTML. Le repli « serif » fait sauter aux yeux une police refusée
    ou un caractère absent."""
    present = set(caracteres)

    def dispo(texte: str) -> str:
        return html.escape(texte)

    alphabet = dispo("".join(c for c in caracteres if not est_un_blanc(c)))
    chiffres = CHIFFRES
    console = "IN 1  A1 B1  −18,5 dB  17:30  48 %"
    essais = ["RÉGIE", chiffres, "17:30", "−18,5 dB", "1:23 / 3:34", "Scène : Jeu", console, PARAGRAPHE]
    manquants = sorted({c for e in essais for c in e if c not in present})
    ligne = " &nbsp; ".join(dispo(e) for e in essais[:6])
    loupe = ("ij:;∶ïëü •·… aesæ aesg ½¼¾ ¹²³ &@§ ®© ÉÇgQ",
             "17:30 1:23 / 3:34 12:00:59 Scène : Jeu 7:5 a:1 1:b")

    def rangee(poids: int, taille: int, contenu: str, classe: str = "l") -> str:
        return (f'<div class="r"><span class="e">{poids}&nbsp;·&nbsp;{taille}</span>'
                f'<div class="{classe}" style="font-weight: {poids}; font-size: {taille}px">{contenu}</div></div>')

    blocs = ['<h2>96 px</h2>']
    blocs += [rangee(p, 96, "RÉGIE 17:30") for _, _, p in GRAISSES]
    for taille in (24, 15, 13):
        blocs.append(f"<h2>{taille} px</h2>")
        blocs += [rangee(p, taille, ligne) for _, _, p in GRAISSES]
    blocs.append("<h2>Console : 24, 15 et 13 px</h2>")
    for taille in (24, 15, 13):
        blocs += [rangee(p, taille, dispo(console), "l pre") for _, _, p in GRAISSES]
    blocs.append("<h2>Texte français : 18, 15 et 13 px</h2>")
    for taille in (18, 15, 13):
        blocs += [rangee(p, taille, dispo(PARAGRAPHE), "l w p") for _, _, p in GRAISSES]
    blocs.append("<h2>À la loupe, 96 px : points, puce, contre-formes, fractions, exposants, deux-points des heures</h2>")
    for _, _, p in GRAISSES:
        blocs.append(rangee(p, 96, "<br>".join(dispo(l) for l in loupe), "l w"))
    blocs.append("<h2>Chiffres et mesures, 96 px</h2>")
    for _, _, p in GRAISSES:
        blocs.append(rangee(p, 96, f"{chiffres}<br>−18,5 dB &nbsp;1:23 / 3:34", "l w"))
    for taille in (24, 15, 13, 96):
        blocs.append(f"<h2>Alphabet disponible ({len(caracteres)} caractères), {taille} px</h2>")
        blocs += [rangee(p, taille, alphabet, "l w") for _, _, p in GRAISSES]
    alerte = (f'<p class="alerte">Caractères d\'essai absents des données : {dispo(" ".join(manquants))}</p>'
              if manquants else "")
    poids_js = ", ".join(str(p) for _, _, p in GRAISSES)
    return f"""<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<title>Regie — spécimen</title>
<link rel="stylesheet" href="dist/regie.css">
<style>
  body {{ margin: 0; padding: 24px 28px 60px; background: #0e1114; color: #e9edf2; font-family: {FAMILLE}, serif; }}
  h1, h2, .e, #etat, .alerte {{ font-family: system-ui, -apple-system, "Segoe UI", sans-serif; }}
  h1 {{ margin: 0; font-size: 15px; font-weight: 650; }}
  #etat {{ margin: 4px 0 0; font-size: 12px; color: #8793a2; }}
  .alerte {{ margin: 4px 0 0; font-size: 12px; color: #f5a524; }}
  h2 {{ margin: 22px 0 6px; padding-bottom: 5px; border-bottom: 1px solid #2a323c; font-size: 11px;
       font-weight: 650; letter-spacing: .6px; text-transform: uppercase; color: #8793a2; }}
  .r {{ display: flex; align-items: baseline; gap: 14px; }}
  .e {{ flex: none; width: 56px; font-size: 11px; color: #8793a2; }}
  .l {{ min-width: 0; white-space: nowrap; }}
  .l.w {{ white-space: normal; overflow-wrap: anywhere; }}
  .l.pre {{ white-space: pre; }}
  .l.p {{ max-width: 62em; margin-bottom: .5em; overflow-wrap: normal; }}
</style>
</head>
<body>
<h1>Regie — spécimen ({len(caracteres)} caractères, {len(GRAISSES)} graisses)</h1>
<p id="etat">Chargement des polices…</p>{alerte}
{chr(10).join(blocs)}
<script>
  // Dit en clair si chaque graisse a été acceptée par le navigateur (une police refusée l'est en silence).
  const poids = [{poids_js}];
  Promise.all(poids.map((p) => document.fonts.load(p + ' 24px "{FAMILLE}"', "RÉGIE 0123456789")))
    .then((faces) => {{
      document.getElementById("etat").textContent = "Polices chargées : " +
        poids.map((p, i) => p + (faces[i].length ? " oui" : " NON")).join(" · ");
    }});
</script>
</body>
</html>
"""


# ------------------------------------------------------------------ programme

def _liste(caracteres) -> str:
    return " ".join(f"{c}(U+{ord(c):04X})" if len(c) == 1 else repr(c) for c in caracteres) or "aucun"


def main() -> int:
    analyse = argparse.ArgumentParser(description="Fabrique la police Regie à partir de police.py.")
    analyse.add_argument("donnees", nargs="?", type=Chemin, help="chemin de police.py")
    analyse.add_argument("--sortie", type=Chemin, default=ICI, help="dossier qui reçoit dist/ et specimen.html")
    analyse.add_argument("--sans-controle", action="store_true",
                         help="saute le contrôle de l'encre de chaque glyphe (plus rapide, à éviter)")
    analyse.add_argument("--points-en-croix", action="store_true",
                         help="garde les points tels que dessinés (deux petits traits en croix) au lieu de "
                              "les rendre en disques de diamètre trait + 2 r, comme le contrat le propose")
    options = analyse.parse_args()

    source = options.donnees or DONNEES_PAR_DEFAUT
    if not source.exists():
        raise SystemExit(f"Données introuvables : {source}")
    donnees = charger(source)
    dist = options.sortie / "dist"
    dist.mkdir(parents=True, exist_ok=True)

    echelle = UPM / getattr(donnees, "EM", EM_DE_REPLI)
    print(f"Données : {source}")
    print(f"  {len(donnees.GLYPHS)} entrées dans GLYPHS, {len(getattr(donnees, 'KERN', {}) or {})} paires dans KERN, "
          f"1 unité de grille = {echelle:.3f} unités de police")

    # Première passe : toutes les graisses, pour connaître l'encre la plus haute et la plus basse et
    # donner les mêmes métriques verticales aux quatre fichiers.
    conseil = {"montante": round(MONTANTE * echelle), "descendante": round(DESCENDANTE * echelle)}
    provisoire = dict(conseil, encre_haut=conseil["montante"], encre_bas=conseil["descendante"])
    controle = not options.sans_controle
    essais = [construire(donnees, nom, trait, poids, provisoire, controle, options.points_en_croix)
              for nom, trait, poids in GRAISSES]
    encre_haut = max(b["encre_haut"] for _, b in essais)
    encre_bas = max(b["encre_bas"] for _, b in essais)
    # La ligne (montante + descendante) est la même dans les quatre fichiers et ne suit pas l'encre
    # la plus haute : seules les bornes « win », qui disent où rogner, la couvrent.
    verticales = {
        "montante": conseil["montante"],
        "descendante": conseil["descendante"],
        "encre_haut": max(conseil["montante"], encre_haut),
        "encre_bas": max(conseil["descendante"], encre_bas),
    }

    tailles, bilans = [], {}
    for (nom, trait, poids), (police, bilan) in zip(GRAISSES, essais):
        police["hhea"].ascent = police["OS/2"].sTypoAscender = verticales["montante"]
        police["hhea"].descent = police["OS/2"].sTypoDescender = -verticales["descendante"]
        police["OS/2"].usWinAscent = verticales["encre_haut"]
        police["OS/2"].usWinDescent = verticales["encre_bas"]
        ttf = dist / f"{FAMILLE}-{nom}.ttf"
        police.save(ttf)
        compresse = TTFont(ttf)
        compresse.flavor = "woff2"
        woff2 = dist / f"{FAMILLE}-{nom}.woff2"
        compresse.save(woff2)
        tailles += [ttf, woff2]
        bilans[nom] = bilan

    (dist / "regie.css").write_text(feuille_css(), encoding="utf-8")
    tailles.append(dist / "regie.css")
    reference = bilans["Regular"]
    embarques = sorted(c for c in donnees.GLYPHS
                       if len(c) == 1 and c not in reference["sans_trace"] and c not in {e[0] for e in reference["echecs"]})
    (options.sortie / "specimen.html").write_text(specimen(embarques), encoding="utf-8")

    # ---------------- bilan
    print("\nBILAN")
    for nom, trait, poids in GRAISSES:
        b = bilans[nom]
        print(f"  {nom:<9} trait {trait:g} (poids {poids}, blanc entre chasses {inter_de_la_graisse(donnees, trait):g}) : "
              f"{b['glyphes']} glyphes (.notdef compris), "
              f"{b['caracteres']} caractères au cmap, {b['paires']} paires de crénage, {b['points']} points ; "
              f"capitale {b['cap']}, x {b['x']}, encre de −{b['encre_bas']} à {b['encre_haut']}")
    print(f"  Métriques verticales communes : montante {verticales['montante']}, descendante "
          f"−{verticales['descendante']}, interligne 0 → ligne de "
          f"{(verticales['montante'] + verticales['descendante']) / UPM:.3f} corps"
          + ("" if (verticales["montante"], verticales["descendante"]) == (conseil["montante"], conseil["descendante"])
             else f"  (l'encre dépasse les {conseil['montante']} / −{conseil['descendante']} conseillés : les métriques la suivent)"))
    plus_gras = bilans[GRAISSES[-1][0]]
    print(f"  Encre la plus haute ({GRAISSES[-1][0]}) : {' '.join(plus_gras['plus_hauts'])} ; "
          f"la plus basse : {' '.join(plus_gras['plus_bas'])}")

    probleme = False
    for nom, _, _ in GRAISSES:
        b = bilans[nom]
        if b["echecs"]:
            probleme = True
            print(f"  ÉCHEC en {nom} (glyphes non embarqués) :")
            for caractere, raison in b["echecs"]:
                print(f"    {_liste([caractere])} — {raison}")
        if b["replis"]:
            print(f"  Fusion de repli en {nom} : " + ", ".join(f"{c} ({s})" for c, s in b["replis"]))
        if b["rebouches"]:
            print(f"  Faux vides rebouchés en {nom} (courbe plus serrée que le demi-trait) : " + " ".join(b["rebouches"]))
    if not any(bilans[nom]["echecs"] for nom, _, _ in GRAISSES):
        print("  Épaississement : aucun échec" + ("" if controle else " (contrôle de l'encre désactivé)"))
    print(f"  Caractères sans tracé (non embarqués) : {_liste(reference['sans_trace'])}")
    if reference["ignores"]:
        print(f"  Clés ignorées (pas un caractère seul) : {_liste(reference['ignores'])}")
    if reference["chasses_nulles"]:
        probleme = True
        print(f"  ATTENTION, chasse d'avance nulle : {_liste(reference['chasses_nulles'])}")
    if reference["paires_ignorees"]:
        print("  Paires de crénage ignorées (glyphe absent) : " + " ".join(a + b for a, b in reference["paires_ignorees"]))
    if reference["espaces_ajoutees"]:
        print("  Espaces créées à partir de l'espace : " + " ".join(f"U+{c:04X}" for c in reference["espaces_ajoutees"]))

    chiffres = reference["chiffres"]
    if len(chiffres) < 10:
        probleme = True
        print("  ATTENTION, chiffres absents : " + " ".join(c for c in CHIFFRES if c not in chiffres))
    inegales = [nom for nom, _, _ in GRAISSES if len(set(bilans[nom]["chiffres"].values())) > 1]
    if inegales:
        probleme = True
        for nom in inegales:
            print(f"  ATTENTION, chiffres de chasses inégales en {nom} : {bilans[nom]['chiffres']}")
    elif chiffres:
        print("  Chiffres à chasse fixe : oui (avance de "
              + ", ".join(f"{next(iter(bilans[n]['chiffres'].values()))} en {n}" for n, _, _ in GRAISSES) + ")")
    crenage = getattr(donnees, "KERN", {}) or {}
    entre_chiffres = sorted(a + b for a, b in crenage if a in CHIFFRES and b in CHIFFRES)
    avec_un_chiffre = sorted(a + b for a, b in crenage if (a in CHIFFRES) != (b in CHIFFRES))
    if entre_chiffres:
        probleme = True
        print("  ATTENTION, crénage ENTRE chiffres (la chasse fixe ne tient plus) : " + " ".join(entre_chiffres))
    if avec_un_chiffre:
        print("  Pour information, paires de crénage voulues entre un chiffre et un autre signe : " + " ".join(avec_un_chiffre))
    print("  Points en croix : " + ("gardés tels que dessinés (--points-en-croix)" if options.points_en_croix else
          f"{reference['pastilles']} rendus en disques de diamètre trait + 2 r (intention du contrat ; "
          "--points-en-croix pour les garder en croix)"))
    print("  Deux-points des heures (calt, « : » entre deux chiffres → U+2236) : "
          + ("oui" if reference["calt"] else "NON (il faut « : », « ∶ » et des chiffres dans les données)"))
    print("  Fichiers :")
    for fichier in tailles:
        print(f"    {fichier.relative_to(options.sortie)!s:<28} {fichier.stat().st_size:>8} octets")
    print(f"    specimen.html (régénéré, {len(embarques)} caractères)")
    return 1 if probleme else 0


if __name__ == "__main__":
    sys.exit(main())
