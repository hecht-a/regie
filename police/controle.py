#!/usr/bin/env python3
"""Contrôles de la police « Regie » après build.py. Ne modifie aucun fichier de dist/.

    python controle.py [chemin/vers/police.py] [--dossier DOSSIER]

1. Recharge les huit fichiers (ttf et woff2) et vérifie que chaque caractère de GLYPHS a son glyphe,
   la chasse d'avance attendue (chasse + INTER + BORDS) et un contour s'il a un tracé.
2. Vérifie l'encre de chaque glyphe SANS passer par l'outil qui l'a épaissi : un point est dans
   l'encre si et seulement s'il est à moins d'un demi-trait du squelette (ou dans le disque qui
   remplace un point en croix). Un vide bouché (« O » en pâté), un trou à tort ou un contour mal
   orienté font échouer ce contrôle.
3. Vérifie le sens des contours (extérieur dans le sens des aiguilles d'une montre, vide dans l'autre).
4. Écrit controle/superposition-<Graisse>.html : le texte composé avec la police, recouvert du même
   texte composé par texte() de police.py, en mode « différence ». Tout ce qui reste clair à l'écran
   est un écart entre la police et la maquette.
"""
from __future__ import annotations

import argparse
import html
import math
import re
import sys
from pathlib import Path as Chemin

sys.dont_write_bytecode = True      # rien n'est écrit à côté de police.py ni de build.py

import pathops
from fontTools.pens.basePen import decomposeQuadraticSegment
from fontTools.pens.recordingPen import RecordingPen
from fontTools.svgLib.path import parse_path
from fontTools.ttLib import TTFont

import build

ICI = Chemin(__file__).resolve().parent
PAS = 25            # maille du contrôle d'encre, en unités de police
MARGE = 3           # bande d'incertitude autour du bord du trait (arrondis, courbes approchées)
A_MONTRER = "O8BAe%i:Qg"     # glyphes dont on détaille les contours dans le compte rendu
CORPS = 110         # corps des superpositions, en pixels (5 px par unité de grille pour EM = 22)


def encre_ideale(trace, decalage_x, base, echelle, rayon, demi_bras_max, pas=16):
    """L'encre attendue d'un glyphe, d'après le contrat seul (calcul indépendant de build.py) :
    (segments du squelette, disques), en unités de police. Un point est dans l'encre s'il est à moins
    de `rayon` d'un segment ou dans un disque. Les points « en croix » (deux petits traits de même
    milieu, bras ≤ demi_bras_max) deviennent des disques de rayon `rayon` + bras ; avec
    demi_bras_max = 0, ils restent des traits."""
    plume = RecordingPen()
    parse_path(trace, plume)
    sous_chemins, courant = [], []
    for operation in plume.value:
        courant.append(operation)
        if operation[0] in ("closePath", "endPath"):
            sous_chemins.append(courant)
            courant = []

    def trait_simple(sous_chemin):
        if [nom for nom, _ in sous_chemin] != ["moveTo", "lineTo", "endPath"]:
            return None
        return sous_chemin[0][1][0], sous_chemin[1][1][0]

    def croix(p, q):
        if not p or not q:
            return None
        (a, b), (c, d) = p, q
        droits = (a[1] == b[1] and c[0] == d[0]) or (a[0] == b[0] and c[1] == d[1])
        milieu_p, milieu_q = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2), ((c[0] + d[0]) / 2, (c[1] + d[1]) / 2)
        bras_p, bras_q = math.dist(a, b) / 2, math.dist(c, d) / 2
        if droits and math.dist(milieu_p, milieu_q) < 1e-6 and abs(bras_p - bras_q) < 1e-6 and 0 < bras_p <= demi_bras_max:
            return milieu_p, bras_p
        return None

    def f(p):
        return ((p[0] + decalage_x) * echelle, (base - p[1]) * echelle)

    segments, disques, i = [], [], 0
    while i < len(sous_chemins):
        trouve = croix(trait_simple(sous_chemins[i]), trait_simple(sous_chemins[i + 1])) if i + 1 < len(sous_chemins) else None
        if trouve:
            disques.append((*f(trouve[0]), rayon + trouve[1] * echelle))
            i += 2
            continue
        courant = depart = None
        for nom, args in sous_chemins[i]:
            if nom == "moveTo":
                courant = depart = f(args[0])
            elif nom == "lineTo":
                suivant = f(args[0])
                segments.append((courant, suivant))
                courant = suivant
            elif nom == "curveTo":
                a, b, c = (f(p) for p in args)
                p0 = courant
                for k in range(1, pas + 1):
                    t = k / pas
                    u = 1 - t
                    suivant = (u ** 3 * p0[0] + 3 * u * u * t * a[0] + 3 * u * t * t * b[0] + t ** 3 * c[0],
                               u ** 3 * p0[1] + 3 * u * u * t * a[1] + 3 * u * t * t * b[1] + t ** 3 * c[1])
                    segments.append((courant, suivant))
                    courant = suivant
            elif nom == "qCurveTo":
                for a, c in decomposeQuadraticSegment([f(p) for p in args]):
                    p0 = courant
                    for k in range(1, pas + 1):
                        t = k / pas
                        u = 1 - t
                        suivant = (u * u * p0[0] + 2 * u * t * a[0] + t * t * c[0],
                                   u * u * p0[1] + 2 * u * t * a[1] + t * t * c[1])
                        segments.append((courant, suivant))
                        courant = suivant
            elif nom == "closePath":
                if courant != depart:
                    segments.append((courant, depart))
                courant = depart
        i += 1
    return segments, disques


def distance(point, segments) -> float:
    px, py = point
    meilleure = math.inf
    for (x0, y0), (x1, y1) in segments:
        dx, dy = x1 - x0, y1 - y0
        norme = dx * dx + dy * dy
        t = 0.0 if norme == 0 else max(0.0, min(1.0, ((px - x0) * dx + (py - y0) * dy) / norme))
        ex, ey = px - (x0 + t * dx), py - (y0 + t * dy)
        d = ex * ex + ey * ey
        if d < meilleure:
            meilleure = d
    return math.sqrt(meilleure)


def controle_de_l_encre(glyphe, table_glyf, segments, disques, rayon):
    """Rend (points contrôlés, points en désaccord)."""
    encre = pathops.Path()          # règle du remplissage non nul, comme un moteur de rendu de polices
    glyphe.draw(encre.getPen(), table_glyf)
    xs = [p[0] for s in segments for p in s] + [x + k * r for x, _, r in disques for k in (-1, 1)]
    ys = [p[1] for s in segments for p in s] + [y + k * r for _, y, r in disques for k in (-1, 1)]
    controles = ecarts = 0
    y = min(ys) - rayon - PAS + 3.7
    while y < max(ys) + rayon + PAS:
        x = min(xs) - rayon - PAS + 3.3
        while x < max(xs) + rayon + PAS:
            ecart = distance((x, y), segments) - rayon if segments else math.inf
            for cx, cy, r in disques:
                ecart = min(ecart, math.hypot(x - cx, y - cy) - r)
            if abs(ecart) > MARGE:
                controles += 1
                if encre.contains((x, y)) != (ecart < 0):
                    ecarts += 1
            x += PAS
        y += PAS
    return controles, ecarts


def contours_du_glyphe(glyphe, table_glyf):
    """[(aire signée, profondeur d'emboîtement)] ; aire négative = sens des aiguilles d'une montre."""
    plume = RecordingPen()
    glyphe.draw(plume, table_glyf)
    contours, courant = [], []
    for operation in plume.value:
        courant.append(operation)
        if operation[0] in ("closePath", "endPath"):
            contours.append(courant)
            courant = []
    polygones = [build._aplatir(c, pas=8) for c in contours]
    resultat = []
    for i, polygone in enumerate(polygones):
        profondeur = sum(1 for j, autre in enumerate(polygones) if j != i and build._dedans(polygone[0], autre))
        resultat.append((build._aire(polygone), profondeur))
    return resultat


def fonctions(police, table) -> str:
    if table not in police:
        return "non"
    return "+".join(sorted({f.FeatureTag for f in police[table].table.FeatureList.FeatureRecord})) or "vide"


def comme_la_police(ligne: str, donnees) -> str:
    """Ce que la police affiche pour cette ligne : le « : » entre deux chiffres devient « ∶ » (calt)."""
    if "∶" not in donnees.GLYPHS:
        return ligne
    return re.sub(r"(?<=[0-9]):(?=[0-9])", "∶", ligne)


def superposition(donnees, sous_famille, trait, poids, caracteres, verticales) -> str:
    em = getattr(donnees, "EM", build.EM_DE_REPLI)
    unite = CORPS / em
    montante_px = verticales[0] / build.UPM * CORPS
    base = getattr(donnees, "LIGNE_DE_BASE", donnees.CAP)
    bords = getattr(donnees, "BORDS", {})
    visibles = [c for c in caracteres if not build.est_un_blanc(c)]
    inter = donnees.INTER + (donnees.supplement_inter(trait) if hasattr(donnees, "supplement_inter") else 0)
    lignes = ["RÉGIE", "0123456789", "17:30", "−18,5 dB", "1:23 / 3:34", "48 %", "AVATAR LTV", "Scène : Jeu",
              "IN 1  A1 B1  −18,5 dB", "17:30  48 %  12:00:59", "L’Œuvre « Tâche » fj Yé, r. T-o"]
    lignes = [l for l in lignes if all(c in donnees.GLYPHS for c in l)]
    lignes += ["".join(visibles[i:i + 16]) for i in range(0, len(visibles), 16)]
    blocs = []
    for ligne in lignes:
        gauche = bords.get(ligne[0], (0, 0))[0]
        # Boîte de texte() : x = −1 à l'axe 0 du premier glyphe, bas de la boîte = ligne de base + 1.
        svg = donnees.texte(comme_la_police(ligne, donnees), 16 * unite, trait, couleur="#fff",
                            style=f"position: absolute; left: {(inter / 2 + gauche - 1) * unite:.3f}px; "
                                  f"top: {montante_px - (base + 1) * unite:.3f}px; mix-blend-mode: difference;")
        blocs.append(f'<div class="l"><span>{html.escape(ligne)}</span>{svg}</div>')
    return f"""<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><title>Regie {sous_famille} — superposition</title>
<link rel="stylesheet" href="../dist/regie.css">
<style>
  body {{ margin: 0; padding: 16px 24px; background: #000; color: #fff; font-family: Regie, serif; }}
  p {{ margin: 0 0 8px; font: 12px system-ui, sans-serif; color: #999; }}
  .l {{ position: relative; isolation: isolate; font-size: {CORPS}px; font-weight: {poids}; line-height: normal;
       white-space: pre; margin: 0; }}
</style></head><body>
<p>Regie {sous_famille} (trait {trait:g}) : police en blanc, recouverte par texte() de police.py en mode
« différence ». Une page presque noire = police et maquette se superposent ; tout ce qui reste clair est un écart.</p>
{chr(10).join(blocs)}
</body></html>
"""


def main() -> int:
    analyse = argparse.ArgumentParser(description="Contrôle les fichiers produits par build.py.")
    analyse.add_argument("donnees", nargs="?", type=Chemin,
                         help="chemin de police.py (par défaut : la copie gardée par build.py dans source/)")
    analyse.add_argument("--dossier", type=Chemin, default=ICI, help="dossier qui contient dist/")
    analyse.add_argument("--points-en-croix", action="store_true",
                         help="à donner si build.py a été lancé avec cette option (points gardés en croix)")
    options = analyse.parse_args()
    demi_bras_max = 0 if options.points_en_croix else getattr(build.charger(
        options.donnees or options.dossier / "source" / "police.py"), "TRAIT", 2) / 2
    dossier = options.dossier
    # Par défaut : la copie des données que build.py a gardée à sa dernière exécution, pour comparer
    # les fichiers à ce qui a servi à les fabriquer (l'original peut avoir changé depuis).
    source = options.donnees or dossier / "source" / "police.py"
    donnees = build.charger(source)
    echelle = build.UPM / getattr(donnees, "EM", build.EM_DE_REPLI)
    base = getattr(donnees, "LIGNE_DE_BASE", donnees.CAP)
    bords = getattr(donnees, "BORDS", {})
    attendus = [c for c in donnees.GLYPHS if len(c) == 1]
    print(f"Données : {source} ({len(attendus)} caractères)")
    erreurs = 0
    (dossier / "controle").mkdir(exist_ok=True)

    for sous_famille, trait, poids in build.GRAISSES:
        rayon = trait * echelle / 2
        # Recalculé ici d'après le contrat, sans passer par build.py : INTER + supplement_inter(graisse).
        inter = donnees.INTER + (donnees.supplement_inter(trait) if hasattr(donnees, "supplement_inter") else 0)
        for extension in ("ttf", "woff2"):
            fichier = dossier / "dist" / f"{build.FAMILLE}-{sous_famille}.{extension}"
            police = TTFont(fichier)
            cmap, hmtx, glyf = police.getBestCmap(), police["hmtx"], police["glyf"]
            absents, chasses, vides, encre_fausse = [], [], [], []
            points = 0
            for caractere in attendus:
                chasse, trace = donnees.GLYPHS[caractere]
                gauche, droite = bords.get(caractere, (0, 0))
                nom = cmap.get(ord(caractere))
                if nom is None:
                    absents.append(caractere)
                    continue
                avance = hmtx[nom][0]
                if avance <= 0 or avance != round((chasse + inter + gauche + droite) * echelle):
                    chasses.append(f"{caractere}={avance}")
                if not trace.strip():
                    continue
                glyphe = glyf[nom]
                if glyphe.numberOfContours <= 0:
                    vides.append(caractere)
                    continue
                if extension == "ttf":      # le woff2 porte les mêmes contours, vérifiés à l'identique plus bas
                    segments, disques = encre_ideale(trace, inter / 2 + gauche, base, echelle, rayon, demi_bras_max)
                    controles, ecarts = controle_de_l_encre(glyphe, glyf, segments, disques, rayon)
                    points += controles
                    if ecarts:
                        encre_fausse.append(f"{caractere}({ecarts})")
                    for aire, profondeur in contours_du_glyphe(glyphe, glyf):
                        if (aire < 0) != (profondeur % 2 == 0):
                            encre_fausse.append(f"{caractere}(sens)")
                            break
                else:
                    reference = TTFont(fichier.with_suffix(".ttf"))["glyf"][nom]
                    if reference.coordinates != glyphe.coordinates or reference.endPtsOfContours != glyphe.endPtsOfContours:
                        encre_fausse.append(f"{caractere}(≠ ttf)")
            for code in (0x20, 0xA0, 0x202F):
                if code not in cmap:
                    absents.append(f"U+{code:04X}")
            ok = not (absents or chasses or vides or encre_fausse)
            erreurs += 0 if ok else 1
            detail = f", encre vérifiée en {points} points" if extension == "ttf" else ", contours identiques au ttf"
            print(f"  {fichier.name:<22} {'OK' if ok else 'ERREUR'} : {len(attendus) - len(absents)} caractères{detail}")
            for titre, liste in (("absents", absents), ("chasse inattendue", chasses), ("sans contour", vides),
                                 ("encre ou sens des contours faux", encre_fausse)):
                if liste:
                    print(f"      {titre} : {' '.join(liste)}")
            if extension == "ttf":
                os2, hhea = police["OS/2"], police["hhea"]
                print(f"      noms : {police['name'].getDebugName(1)!r} / {police['name'].getDebugName(2)!r} "
                      f"(typo : {police['name'].getDebugName(16)!r} / {police['name'].getDebugName(17)!r}) ; "
                      f"poids {os2.usWeightClass} ; capitale {os2.sCapHeight}, x {os2.sxHeight} ; "
                      f"typo {os2.sTypoAscender}/{os2.sTypoDescender}/{os2.sTypoLineGap}, win {os2.usWinAscent}/{os2.usWinDescent}, "
                      f"hhea {hhea.ascent}/{hhea.descent}/{hhea.lineGap} ; "
                      f"GPOS {fonctions(police, 'GPOS')} ; GSUB {fonctions(police, 'GSUB')} ; instructions "
                      f"{'oui' if any(t in police for t in ('fpgm', 'prep', 'cvt ')) else 'non'}")
                if sous_famille == "Regular":
                    for caractere in A_MONTRER:
                        if ord(caractere) in cmap and donnees.GLYPHS.get(caractere, (0, ""))[1]:
                            contours = contours_du_glyphe(glyf[cmap[ord(caractere)]], glyf)
                            print(f"      « {caractere} » : " + ", ".join(
                                f"{'extérieur' if p % 2 == 0 else 'vide'} {'horaire' if a < 0 else 'anti-horaire'} ({abs(a):.0f})"
                                for a, p in contours))
                verticales = (os2.sTypoAscender, os2.sTypoDescender)
                page = superposition(donnees, sous_famille, trait, poids,
                                     sorted(c for c in attendus if ord(c) in cmap), verticales)
                (dossier / "controle" / f"superposition-{sous_famille}.html").write_text(page, encoding="utf-8")
    em = getattr(donnees, "EM", build.EM_DE_REPLI)
    lignes = ("ij:;∶ïëü•·…", "aesæœg", "½¼¾¹²³", "&@§®©", "åÅ°ÉÇgQ")
    lignes = ["".join(c for c in l if c in donnees.GLYPHS) for l in lignes]
    rangs = "".join(
        f'<div style="font-weight: {p}">{html.escape(l)}</div>' for l in lignes for _, _, p in (build.GRAISSES[1], build.GRAISSES[3]))
    (dossier / "controle" / "loupe.html").write_text(f"""<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><title>Regie — à la loupe</title>
<link rel="stylesheet" href="../dist/regie.css">
<style>body {{ margin: 0; padding: 10px 24px; background: #0e1114; color: #e9edf2; font: 230px/1.12 Regie, serif; white-space: nowrap; }}</style>
</head><body>{rangs}</body></html>
""", encoding="utf-8")
    print("Superpositions et loupe écrites dans controle/ (à capturer avec capture.sh).")
    print("RÉSULTAT : " + ("tout est conforme" if not erreurs else f"{erreurs} fichier(s) en erreur"))
    return 1 if erreurs else 0


if __name__ == "__main__":
    sys.exit(main())
