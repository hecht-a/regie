// Rubrique « Aide » : les gestes de l'interface.
export function HelpPanel() {
  return (
    <dl className="gestures">
      <dt>Régler une voie</dt>
      <dd>Glisse le fader. Poser le doigt ne change rien : seul le déplacement compte.</dd>
      <dt>Revenir à 0 dB</dt>
      <dd>Double appui sur le fader. En glissant, il se cale aussi tout seul sur 0 dB quand il passe tout près.</dd>
      <dt>Réglage fin</dt>
      <dd>Pendant le réglage, écarte le doigt sur le côté : le fader va cinq fois moins vite.</dd>
      <dt>Couleur, solo et sorties d'une voie</dt>
      <dd>Touche son nom pour ouvrir son panneau. Sur tablette il se pose à droite de la console, qui reste utilisable : ses réglages sont rangés en rubriques (Son, Sorties ou Entrées, Position, Apparence), et toucher le nom d'une autre voie y passe directement.</dd>
      <dt>Renommer une voie</dt>
      <dd>Dans son panneau : une icône (le bouton à gauche du nom), un nom, puis « Renommer ». Le nom change aussi dans Voicemeeter ; un nom vide rend à la voie son nom d'origine.</dd>
      <dt>Changer de casque ou de carte son</dt>
      <dd>Dans le panneau d'une entrée ou d'une sortie matérielle, « Changer » liste les périphériques du PC. Choisis-en un, puis « Brancher ».</dd>
      <dt>Baisser une seule application</dt>
      <dd>« Applis », dans l'onglet Mixage (le bouton au haut-parleur, en haut, sur téléphone), liste les applications qui jouent du son sur le PC. Chacune a son curseur et son Mute ; rien à saisir, une application apparaît dès qu'elle joue. Sur tablette, la page commence par la sortie d'écoute, avec son niveau et son Mute.</dd>
      <dt>Taper un niveau exact</dt>
      <dd>Dans le panneau d'une voie, touche le niveau affiché et tape la valeur. Le bouton ± pose le signe moins.</dd>
      <dt>Routage</dt>
      <dd>Le bouton aux deux points reliés ouvre la vue des liens. Chaque carte porte le niveau de sa voie, en barre verte, jaune puis rouge, sur le bord où s'accrochent ses liens. Tire d'une entrée vers une sortie pour créer un lien ; refais le même glissé pour le retirer. Touche un lien pour ouvrir son panneau : son niveau, les effets de son entrée et de sa sortie, et « Retirer le lien ».</dd>
      <dt>Effets</dt>
      <dd>Dans la vue des liens, les briques montrent les effets en place. Touche un lien, une entrée ou une sortie pour en ajouter, les régler ou les retirer. Un effet d'entrée vaut pour tous ses liens, un effet de sortie pour tout ce qui y arrive : Voicemeeter n'a pas d'effet propre à un seul lien, seul son niveau lui appartient. La réverbération, le délai et les FX sont partagés : une entrée matérielle y envoie, une sortie les reprend. La liste dépend de l'édition de Voicemeeter.</dd>
      <dt>Effets préfaits</dt>
      <dd>Dans la vue des liens, touche une entrée ou une sortie : la rangée « Effets préfaits » applique d'un coup un jeu de réglages (« Voix chaude », « Anti-bruit »…). « Enregistrer ces réglages » garde ceux de la voie sous un nom, pour les redonner à elle ou à une autre. Sur tablette, la Bibliothèque les réunit tous dans son volet « Effets préfaits » : appliquer à une voie, en enregistrer un, en supprimer un.</dd>
      <dt>Périphériques</dt>
      <dd>Sur tablette, le volet « Périphériques » de la Bibliothèque montre ce qui est branché sur chaque voie matérielle. « Changer » lit la liste sur le PC et branche celui que tu choisis ; le son de la voie se coupe un instant.</dd>
      <dt>Couleur de voix, modulation, position</dt>
      <dd>Dans le panneau d'une entrée, ces trois effets ouvrent un pavé : glisse le point dans les deux sens. « Retirer » le remet au repos.</dd>
      <dt>Égaliseur bande par bande</dt>
      <dd>Dans le panneau d'une entrée matérielle ou d'une sortie, ajoute l'égaliseur puis « Régler les six bandes ». Glisse le point d'une bande sur la courbe : de gauche à droite sa fréquence, de bas en haut son gain. Le filtre et la largeur se choisissent dessous.</dd>
      <dt>Scènes</dt>
      <dd>Sur tablette, la pastille « Scène », en haut, dit celle en cours : touche-la, puis la scène à rappeler. L'onglet « Bibliothèque » les montre en cartes : rappeler, « Enregistrer ici » pour remplacer la scène par l'état actuel, renommer, supprimer, et en enregistrer une nouvelle. Sur téléphone, elles sont dans les réglages : un premier appui arme la scène, un second dans les trois secondes la rappelle.</dd>
      <dt>Verrouiller l'écran</dt>
      <dd>Un appui sur le cadenas bloque les réglages. Maintiens-le une seconde pour déverrouiller.</dd>
      <dt>Boutons macro</dt>
      <dd>Un bouton maintenu reste actif tant que le doigt est posé. Sur tablette, l'onglet « Pavé » les affiche en plein écran ; sur téléphone, ils ont leur onglet.</dd>
      <dt>Tousser, s'entendre, piloter la musique</dt>
      <dd>Sur tablette, dans le pavé : « Organiser », puis « Ajouter », ou « Liste » pour les voir tous ; l'éditeur s'ouvre à côté du pavé. Sur téléphone, dans Réglages, rubrique « Macros », « Ajouter un bouton » : « Couper ou rétablir des voies » avec « Tousser » coupe le micro tant que le doigt reste posé ; « Ouvrir ou fermer un lien » met ou retire ton micro du casque d'un appui ; « Presser une touche multimédia » fait lecture, pause, piste suivante ou précédente sur le PC.</dd>
      <dt>Ranger le pavé de boutons</dt>
      <dd>En plein écran, « Organiser » : glisse un bouton où tu veux, tire son coin pour l'agrandir. Le rangement est le même sur tous les appareils.</dd>
      <dt>Ajouter ou modifier un bouton depuis le pavé</dt>
      <dd>Toujours avec « Organiser » : « Ajouter » ouvre un tiroir sous la grille, rangé par famille. Glisse une tuile du tiroir sur la grille pour la poser où tu veux : un cadre montre la case où elle tombera, rouge si la place est prise. Un simple appui la pose à la première place libre. Une case sans réglage (une scène, la charge du PC, le volume d'une application qui joue) est posée telle quelle ; les autres ouvrent l'éditeur sur leurs réglages, et « Autre bouton… » l'ouvre sur le choix de l'action. Toucher un bouton sans le glisser ouvre le sien. « Dupliquer » et « Supprimer » sont en haut de l'éditeur.</dd>
      <dt>L'éditeur d'un bouton, en trois étapes</dt>
      <dd>D'abord l'action, à choisir parmi des cartes ; puis ses réglages ; enfin l'apparence, avec un aperçu du bouton éteint et allumé. Un nouveau bouton suit les étapes avec « Suivant » ; un bouton existant s'ouvre sur son apparence, et tu passes d'une étape à l'autre en touchant leurs pastilles.</dd>
      <dt>Pages de boutons</dt>
      <dd>Avec « Organiser », « Ajouter une page » crée un onglet (Jeu, Musique, Guitare…). Chaque page a sa grille ; on la renomme ou on la supprime au même endroit, ses boutons rejoignent alors la première.</dd>
      <dt>Plusieurs boutons à la fois</dt>
      <dd>Toujours avec « Organiser » : « Sélectionner », touche les boutons voulus, puis colore-les, change-les de page ou supprime-les d'un coup.</dd>
      <dt>Titre de zone et appui long</dt>
      <dd>Dans l'éditeur, l'action « Titre de zone » pose une étiquette sur la grille pour séparer des groupes. « Appui long » donne une seconde action au bouton : celle d'un autre bouton, que tu peux masquer s'il ne sert qu'à ça. Trois petits points le signalent.</dd>
      <dt>Morceau en cours</dt>
      <dd>Dans l'éditeur, l'action « Case en direct » avec « Le morceau en cours » pose sur le pavé le titre, l'artiste et la pochette de ce qui joue sur le PC, avec précédent, lecture ou pause, et suivant. Une barre montre où en est le morceau quand le lecteur le dit ; s'il l'accepte, elle porte un repère rond : touche-la ou glisse le doigt dessus pour avancer ou revenir dans le morceau. Sans couleur à elle, la case prend la teinte de la pochette. Si plusieurs lecteurs sont ouverts (Apple Music et une vidéo dans le navigateur, par exemple), ils s'affichent en haut de la case, une pastille verte sur ceux qui jouent : touche celui que la case doit montrer, ses commandes ne vont plus qu'à lui. Les boutons « Touche multimédia », eux, vont toujours au lecteur que Windows choisit.</dd>
      <dt>Un cran de plus, un cran de moins</dt>
      <dd>L'action « Monter ou baisser d'un cran » fait un bouton qui monte, ou baisse, les voies choisies de 1, 2, 3 ou 6 dB à chaque appui, sans viser le fader. Pose-en deux côte à côte : « Un cran de plus » et « Un cran de moins », dans le tiroir « Ajouter ».</dd>
      <dt>Tuile de voie</dt>
      <dd>« Fader », dans le tiroir « Ajouter », pose sur le pavé la tranche d'une voie : son fader vertical avec vumètre, son niveau et son Mute. Elle se règle comme sur la console (double appui pour 0 dB, doigt écarté pour le réglage fin), et toucher son nom ouvre le détail de la voie. Tire son coin pour lui donner de la hauteur.</dd>
      <dt>Cases en direct et curseurs</dt>
      <dd>Une case en direct peut aussi montrer le niveau d'une voie ou la charge du PC. L'action « Curseur de volume » pose un curseur sur le pavé : le niveau d'une voie, ou le volume d'une application qui joue.</dd>
      <dt>Tuiles vivantes</dt>
      <dd>Dans « Organiser », le tiroir « Ajouter » s'ouvre sur l'onglet « Prêts à poser », qui commence par de grandes tuiles, qui montrent l'état du mixeur en même temps qu'elles le règlent : « Scène active » (son nom en grand, et les autres à rappeler d'un appui), « Micro » (un bouton de coupure qui écrit « Ouvert » ou « Coupé », avec le vumètre et le niveau de la voie), « Mixage » (une ligne par voie : un curseur à glisser où bouge son vumètre, son niveau et sa coupure), « Écoute » (une seule sortie ouverte, celle que tu touches), « Tousser » (à tenir) et « Morceau en grand ». Elles se déplacent et s'agrandissent comme les autres cases, et leur contenu suit leur taille. Le curseur du mixage se manie comme un fader de la console : le doigt posé ne change rien, seul le glissé compte.</dd>
      <dt>Boutons préfaits</dt>
      <dd>Sous les tuiles, dans le même onglet, les boutons qu'on pose le plus souvent, déjà réglés : couper le micro, appuyer pour parler, couper le son, volume plus et moins, lecture, piste précédente et suivante. Régie devine les voies (le micro : la première entrée qui en porte le nom ou l'icône, sinon la première ; le son : la première sortie visible ; le mixage : les trois dernières entrées visibles) et te dit lesquelles en posant le bouton. S'il s'est trompé, touche le bouton dans « Organiser » pour changer ses voies. L'onglet « À régler » garde ce qui se compose : la plupart de ses cases ouvrent l'éditeur. Dans l'éditeur, les tuiles se retrouvent sous « Tuile de mixage », « Sélecteur d'écoute » et « Case en direct » (la scène active), et un bouton de coupure peut choisir l'affichage « État en direct ».</dd>
      <dt>Animations</dt>
      <dd>Des étincelles partent du doigt sur les boutons du pavé, une lumière tourne autour de ce qui est allumé, les niveaux roulent d'une valeur à l'autre et le titre d'un morceau arrive mot à mot. L'écran de repos a un fond animé, teinté par la pochette et plus vif quand le son monte. Réglages → Interface : « Animations » coupe tout sur cet appareil, « Fond animé de l'écran de repos » ne coupe que le fond. Si l'appareil est réglé sur « Réduire les animations », Régie reste fixe sans rien changer.</dd>
      <dt>Passages d'une page à l'autre</dt>
      <dd>Les pages glissent de côté, dans le sens des onglets, et leurs éléments arrivent l'un après l'autre. Pendant « Organiser », le bouton touché grandit jusqu'à devenir son aperçu dans l'éditeur, puis y retourne. Un changement de thème s'étend en cercle depuis le choix touché. Tout cela suit l'interrupteur « Animations » ; sur un navigateur trop ancien, les pages changent simplement d'un coup.</dd>
      <dt>Habillage « Verre »</dt>
      <dd>Réglages → Interface → Habillage. « Verre » remplace les surfaces pleines par des panneaux translucides, sur un fond qui prend les couleurs de la pochette du morceau en cours. Le thème clair ou sombre se choisit à part, juste en dessous. « Régie » rend l'habillage d'origine.</dd>
      <dt>Le son qui se voit</dt>
      <dd>Sur la page des liens, des points suivent chaque lien, plus lumineux et plus serrés quand le signal monte. Un bouton qui s'allume ou s'éteint change de couleur depuis l'endroit touché. Sur l'écran de repos, l'heure se déplace très lentement. Tout cela suit l'interrupteur « Animations ».</dd>
      <dt>Appui par erreur</dt>
      <dd>Le doigt posé sur le mauvais bouton ? Fais-le glisser hors du bouton avant de le lever : rien n'est déclenché. Les boutons à maintenir, eux, agissent dès l'appui.</dd>
      <dt>Messages brefs</dt>
      <dd>Les messages du bas de l'écran s'empilent, le plus récent en bas. Ils partent seuls ; pour en chasser un plus tôt, touche-le ou fais-le glisser de côté.</dd>
      <dt>Icône d'un bouton</dt>
      <dd>Dans l'éditeur, la ligne « Icône » ouvre le sélecteur : les icônes de Régie par thème, avec une recherche. Un bouton qui s'allume a deux emplacements, « Au repos » et « Allumé » : sans second choix, la même icône passe du trait au plein. « Utiliser un émoji à la place » garde les émojis à portée.</dd>
      <dt>Image sur un bouton</dt>
      <dd>Dans le sélecteur d'icône, l'onglet « Image » remplace l'icône par une photo ou un logo de ton appareil. L'image est réduite avant d'être envoyée au PC.</dd>
      <dt>Épaisseur du trait des icônes</dt>
      <dd>Dans Réglages, rubrique « Interface » : fin, normal ou appuyé. Le choix vaut pour cet appareil seulement.</dd>
      <dt>Style et forme des boutons</dt>
      <dd>Dans Réglages, rubrique « Interface » : plein, contour, discret ou teinté (le style d'origine sur tablette), et coins doux, angles vifs ou gélule, pour tout le pavé sur cet appareil. Un bouton peut faire exception : à l'étape « Apparence » de son éditeur, sous « Plus d'options ».</dd>
      <dt>Palette d'une page</dt>
      <dd>Sur le pavé, « Organiser » puis « Palette » : six jeux de teintes pour la page ouverte. Les boutons colorés changent tout de suite ; un bouton en couleur libre garde la sienne.</dd>
      <dt>Dossier de boutons</dt>
      <dd>Dans l'éditeur, l'action « Dossier » range d'autres boutons derrière un seul : coche ceux qu'il contient, ils quittent le pavé. Sur le pavé, un dossier replié est une pile, qui dit combien de boutons elle range. Touche-la : elle s'ouvre en cadre à sa place, à la couleur du dossier, avec ses boutons par lignes de trois ; ce que le cadre recouvre descend juste assez pour lui laisser la place, et revient quand tu le replies en touchant son titre. Plusieurs dossiers peuvent rester ouverts, et l'appareil s'en souvient d'une ouverture à l'autre. Dans « Organiser », tous se montrent en pile. Un dossier contient jusqu'à 16 boutons, mais ni dossier ni titre de zone.</dd>
      <dt>Ranger un bouton dans un dossier, d'un glissé</dt>
      <dd>Dans « Organiser », amène un bouton au milieu d'un dossier et lâche : il s'y range. Lâché au milieu d'un autre bouton, il crée un dossier qui les contient tous les deux, à la place du second ; touche ce dossier pour le nommer. Un cadre et une étiquette annoncent ce qui va se passer ; lâché à côté du milieu, le bouton se déplace comme d'habitude.</dd>
      <dt>Bouton qui n'apparaît que sous condition</dt>
      <dd>À l'étape « Apparence », sous « Plus d'options », « Afficher ce bouton » le réserve aux moments où il sert : quand une application du PC est ouverte (Discord, un jeu), ou quand une scène est active, c'est-à-dire la dernière rappelée ou enregistrée, entourée dans la barre du haut. Le reste du temps il s'efface du pavé ; pendant le rangement il reste à sa place, estompé. Le PC ne sait pas dire si une application du Microsoft Store est ouverte : le bouton reste alors affiché.</dd>
      <dt>Verrouiller la disposition</dt>
      <dd>Dans Réglages › Interface, « Verrouiller la disposition » retire « Organiser » du pavé et « Réorganiser les voies » des réglages, sur cet appareil seulement : rien ne se déplace par erreur, et tout le reste continue de marcher.</dd>
      <dt>Se déplacer sur tablette</dt>
      <dd>Trois onglets, en bas à gauche : Pavé (les boutons), Mixage et Bibliothèque (les scènes, les effets préfaits, les périphériques). Mixage a trois vues, en haut : Faders (la console), Câblage (les liens) et Applis (le volume des applications) ; un second appui sur Câblage ou Applis ramène aux faders. En haut à droite, le pinceau ouvre l'apparence à côté de la page (c'est la rubrique « Interface » dont parle cette aide) et la roue ouvre la page « Régie », avec cette aide. Sur la vue Faders, « Voies affichées » choisit les voies montrées et leur ordre. Un second appui referme. Dans les liens, le panneau d'une carte s'ouvre sous la baie : touche une autre carte pour passer à elle, ou à côté des cartes pour le refermer. La lune, en haut à droite, affiche l'écran de repos.</dd>
      <dt>Chercher</dt>
      <dd>Sur tablette, la loupe, en haut à droite, trouve un bouton, une voie, une scène, un périphérique, une page ou un réglage : écris quelques lettres, puis touche le résultat. Il t'y amène et cercle un instant ce que tu cherchais, sans rien déclencher : un bouton n'est pas pressé, une scène n'est pas rappelée.</dd>
      <dt>Bandeau du bas</dt>
      <dd>Sur tablette, le bas de l'écran montre le morceau en cours, avec précédent, lecture ou pause et suivant, et le choix du lecteur s'il y en a plusieurs ; la barre s'y touche aussi pour avancer dans le morceau. À droite, trois boutons du pavé restent sous la main sur toutes les pages : ils se choisissent dans Réglages › Interface, sur cet appareil.</dd>
      <dt>Colonne de boutons dans la console</dt>
      <dd>Sur tablette, la console laisse toute la largeur aux voies. Pour retrouver tous les boutons à droite des voies, avec la poignée qui règle leur largeur, active « Colonne de boutons dans la console » dans Réglages › Interface.</dd>
      <dt>Police de Régie</dt>
      <dd>L'interface s'écrit dans sa propre police, dessinée au même trait que les icônes. Dans Réglages › Interface, « Celle de l'appareil » rend la police du système, sur cet appareil.</dd>
      <dt>Thème clair ou sombre</dt>
      <dd>Régie suit le thème de l'appareil. Dans Réglages › Interface, « Sombre » ou « Clair » l'impose sur cet appareil.</dd>
      <dt>Épingler une voie</dt>
      <dd>Sur la console, quand les voies ne tiennent pas toutes à l'écran, elles défilent de côté. Touche le nom d'une voie puis « Épingler », en tête de son panneau : elle sort du rang et reste contre l'échelle pendant que les autres défilent. Une seule voie à la fois, sur cet appareil seulement ; le même bouton la remet à sa place.</dd>
      <dt>Raccourcis du bandeau</dt>
      <dd>Sur tablette, le bandeau du bas garde quelques boutons du pavé sous la main. Pendant « Organiser », glisse un bouton du pavé sur un emplacement du bandeau pour en faire un raccourci, un raccourci sur un autre pour les échanger, ou hors du bandeau pour le retirer. Dans Réglages › Interface : de trois à cinq raccourcis, avec ou sans le morceau en cours.</dd>
      <dt>Écran de repos</dt>
      <dd>Dans Réglages › Interface, choisis après combien de temps sans appui l'écran s'assombrit pour ne montrer que l'heure et le morceau en cours, avec lecture ou pause et suivant, sur une lueur de la teinte de la pochette. Les raccourcis du bandeau y sont repris et agissent sans le quitter. Un glissé vers le haut le referme ; « Quitter l'écran de repos » rend le simple appui. « Afficher maintenant », ou un bouton du pavé d'action « Écran de repos », l'affiche à la demande. Pour qu'il reste affiché, allume « Garder l'écran allumé ».</dd>
      <dt>Garder l'écran allumé</dt>
      <dd>Dans Apparence (le pinceau), « Garder l'écran allumé » empêche cet appareil de se mettre en veille tant que Régie est affichée. Le navigateur réserve cette fonction aux pages sécurisées : sur une tablette ou un téléphone, passe d'abord en connexion sécurisée.</dd>
      <dt>Connexion sécurisée</dt>
      <dd>Dans les réglages de Régie (la roue), « Connexion sécurisée » guide l'installation, une fois par appareil : télécharger le certificat de Régie, l'installer et lui faire confiance dans les Réglages de l'appareil, puis rouvrir Régie par le lien sécurisé et l'ajouter à l'écran d'accueil. Tes réglages de l'appareil suivent. Le certificat ne vaut que pour ce PC sur ton réseau.</dd>
      <dt>Lumières Philips Hue</dt>
      <dd>Dans les réglages (la roue), « Lumières » relie le pont Hue : « Chercher » trouve son adresse, puis il faut appuyer sur le bouton rond du pont et toucher « Relier ». Ensuite, sur le pavé, « Organiser » puis « Ajouter » proposent « Lumière » (allumer ou éteindre une lampe, une pièce ou toute la maison ; le bouton s'allume avec elle), « Scène de lumières » (une scène de l'application Hue) et « Curseur », qui peut régler une luminosité ou un blanc. Un bouton « Allumer » peut donner une couleur ou un blanc, une luminosité et un fondu : poses-en plusieurs pour passer d'une ambiance à l'autre. Dans l'éditeur, la famille « Sur les lumières » ajoute « Un cran de lumière » (plus clair, plus sombre, plus chaud, plus froid), « Effet lumineux » (bougie, feu de cheminée, prisme…) et « Faire clignoter ». La « lampe témoin du micro » change de couleur quand ton micro est coupé.</dd>
      <dt>Icône seule, taille, couleur allumé</dt>
      <dd>À l'étape « Apparence », sous « Plus d'options » : « Affichage » cache le libellé ou l'icône, « Taille » grossit l'icône et le texte ou les ajuste à la case, et une seconde couleur peut marquer le bouton quand il est allumé.</dd>
      <dt>Savoir ce qui marche chez toi</dt>
      <dd>Rubrique Régie, « Lancer le diagnostic » : chaque fonction est essayée sur ton Voicemeeter et ton PC, sans rien changer à ton mixage. « Voir le journal » montre ce que Régie a noté sur le PC, démarrage après démarrage.</dd>
      <dt>Démarrage avec le PC</dt>
      <dd>Rubrique Régie, l'interrupteur « Lancer Régie à l'ouverture de session Windows » : Régie démarre alors sans fenêtre, avec son icône près de l'horloge. La ligne sous l'interrupteur dit si Windows l'a désactivé de son côté (Gestionnaire des tâches, onglet Démarrage) ; le rallumer ici le réactive.</dd>
      <dt>L'icône de Régie, sur le PC</dt>
      <dd>Régie démarre sans ouvrir le navigateur. Près de l'horloge de Windows, un clic sur son icône ouvre la télécommande ; un clic droit propose le QR code en grand, le lien (copié au passage), le lancement à l'ouverture de session, la vérification des mises à jour et « Quitter ».</dd>
      <dt>Changer l'ordre des voies</dt>
      <dd>Sur tablette, dans la console, glisse une voie par son nom jusqu'à sa place, parmi les voies de sa famille. Ailleurs, ou pour tout ranger d'un coup : rubrique Voies, « Réorganiser les voies ». « Verrouiller la disposition » bloque les deux.</dd>
      <dt>Le menu d'une voie</dt>
      <dd>Sur tablette, garde le doigt sur le nom d'une voie : un menu propose sa couleur, « Renommer », « Mettre sur le pavé » (une tuile avec son fader et son mute) et « Masquer la voie », que Réglages › Voies ramène. Un appui court ouvre toujours son détail.</dd>
    </dl>
  );
}
