# Régie

Télécommande web pour Voicemeeter : un seul exécutable Windows qui sert une interface
tactile sur le réseau local et pilote Voicemeeter par son API Remote officielle
(`VoicemeeterRemote64.dll`, installée avec Voicemeeter). Aucune dépendance, aucun
runtime à installer.

## Interface

- **Tablette (720 px de large et plus)** : console complète sur un écran, entrées et
  sorties côte à côte, faders verticaux avec VU-mètre et échelle en dB. Quand les voies
  ne tiennent plus en largeur, leur zone défile horizontalement (l'échelle reste en
  place) : un balayage horizontal fait défiler, un glissé vertical règle le fader.
- **Téléphone** : liste à faders horizontaux, onglets Entrées / Sorties / Macros.
- **Par voie** : gain, mute, solo (entrées), VU-mètre avec tenue de crête, sorties
  actives rappelées sous le nom. Une voie coupée passe entièrement en gris ; son niveau
  reste affiché, sans couleur, pour savoir qu'un signal arrive.
- **Gestes** : glisser un fader (le déplacement est relatif, poser le doigt ne change
  rien) ; double appui sur un fader pour revenir à 0 dB ; appui sur le nom d'une voie
  pour ouvrir son panneau (réglage au demi-dB, couleur, mute, solo, envoi vers chaque
  sortie).
- **Détail d'une voie sur tablette** : le panneau se pose à droite de la console, qui se
  resserre et reste utilisable (la voie affichée y est entourée). Niveau, mute, solo et
  périphérique restent en tête ; le reste est rangé en rubriques : Son (effets préfaits,
  effets de la voie, égaliseur), Sorties (ou Entrées pour une sortie, avec les effets
  partagés), Position (la place d'une entrée dans l'espace) et Apparence (nom, icône,
  couleur). Toucher le nom d'une autre voie y passe directement, sur la même rubrique.
  Sur téléphone, le panneau reste une fenêtre.
- **Nom d'une voie** : dans son panneau, un champ la renomme et un bouton lui donne une
  icône, affichée devant son nom. Le nom est celui de Voicemeeter (il change aussi sur le
  PC) ; l'icône est gardée par Régie. Un nom vide rend à la voie son nom d'origine.
- **Périphérique audio** : le panneau d'une entrée ou d'une sortie matérielle montre le
  périphérique sur lequel elle est branchée. « Changer » liste ceux du PC, tels que
  Voicemeeter les propose, rangés par pilote (WDM, MME, KS, et ASIO pour la sortie A1) ;
  « Aucun périphérique » débranche la voie.
- **Volume par application** (vue « Applis » de l'onglet Mixage, sur tablette ; bouton au
  haut-parleur, en haut à droite, sur téléphone) : la liste des
  applications qui jouent du son sur le PC, détectée toute seule, avec pour chacune son
  icône, son vrai volume et un Mute. Sur tablette, c'est une page, qui commence par la
  sortie d'écoute (la première sortie affichée, A1 d'ordinaire) : son niveau et son Mute,
  ceux de la console. C'est le mélangeur de volume de Windows : une
  application y apparaît quand elle commence à jouer, et y reste « en pause » un moment
  après. Son volume est réglé avant d'arriver dans Voicemeeter, donc avec toutes ses
  éditions et sans toucher au reste de l'entrée. Voicemeeter lui-même n'y figure
  pas : baisser sa session baisserait tout le mixage. Sous chaque curseur, une barre
  montre le niveau de ce que l'application joue ; la liste est relue trois fois par
  seconde tant que la fenêtre est ouverte. Le volume choisi dans Régie est **retenu** par
  programme : une application qui se relance à plein volume retrouve le sien dans les
  secondes qui suivent, même sans tablette ouverte. Un volume changé ailleurs (dans
  Windows) n'est pas retenu, et Régie ne le défait pas tant que l'application reste ouverte.
- **Diagnostic** (réglages, rubrique Régie) : essaie chaque fonction de Régie sur le
  Voicemeeter et le PC de l'utilisateur, et dit pour chacune si elle a répondu. Les
  essais d'écriture relisent un réglage de la première entrée et le réécrivent à
  l'identique : rien ne change dans le mixage. « Voir le journal » affiche les dernières
  lignes de `server.log`, sans code d'accès. Le journal garde la trace de chaque lancement
  (celui du démarrage du PC n'est pas effacé par un lancement à la main) et celle d'un
  arrêt brutal ; il repart de zéro au-delà de 512 Kio. Le diagnostic dit aussi si Régie
  démarrera à la prochaine ouverture de session.
- **État du PC** : sur tablette, la barre du haut affiche la charge du processeur et la
  mémoire occupée, rafraîchies toutes les deux secondes ; elles passent à l'orange à
  partir de 90 %.
- **Niveau exact** : dans le panneau, toucher le niveau affiché ouvre un champ pour le
  taper au clavier (« −12,5 »). Le bouton ± pose le signe moins, absent du pavé
  numérique d'un téléphone.
- **Confort des faders** : à moins de 0,7 dB de zéro, le fader se cale sur 0 dB
  (aimant) ; en écartant le doigt d'environ 70 px sur le côté pendant le réglage, il va
  cinq fois moins vite et l'aimant est désactivé (réglage fin) ; la valeur s'affiche en
  grand pendant le geste, à la place du nom en vue console.
- **Couleurs et ordre** : une couleur par voie, choisie dans son panneau (liseré et
  fader teintés) : huit couleurs prêtes, ou n'importe quelle autre par la dernière
  pastille, qui ouvre le sélecteur de couleur de l'appareil. Dans les réglages, « Réorganiser les voies » ouvre un mode où l'on
  glisse les voies pour changer leur ordre, entrées et sorties séparément. Sur tablette,
  le nom d'une voie sert aussi de poignée dans la console : un glissé la déplace parmi
  les voies de sa famille.
- **Menu d'une voie** (tablette) : un appui long sur son nom propose sa couleur,
  « Renommer », « Mettre sur le pavé » (une tuile de voie) et « Masquer la voie ». Un
  appui court ouvre toujours son détail.
- **Routage par liens** (vue « Câblage » de l'onglet Mixage, sur tablette ; bouton à deux points
  reliés, en haut à droite, sur téléphone) : les entrées à
  gauche, les sorties à droite, et toute la largeur entre les deux pour les liens, un
  ruban de la couleur de son entrée par envoi. On tire d'une carte à une autre pour
  créer un lien ; refaire le même glissé le retire (le tracé passe alors au rouge).
  Toucher un lien, une entrée ou une sortie ouvre un panneau en bas de l'écran, et fait
  ressortir les liens concernés. Sur tablette, ce panneau s'ancre sous la baie, qui reste
  à portée : toucher une autre carte y passe directement, toucher à côté des cartes le
  referme. Chaque carte porte le niveau de sa voie : une barre
  verticale verte, jaune puis rouge sur son bord intérieur, là où partent ou arrivent
  ses liens (à droite pour une entrée, à gauche pour une sortie, dont le nom se cale à
  droite). Une voie coupée garde sa barre, sans couleur.
- **Effets** : des briques montrent ce qui est en place, sur la carte d'une entrée ou
  d'une sortie, et au bout d'un lien. Le panneau d'un lien les range dans l'ordre du
  signal, en disant ce que chaque réglage touche d'autre :
  - *l'entrée* (ses effets valent pour tous ses liens) : porte de bruit, compresseur,
    débruiteur, égaliseur 6 bandes, voix modifiée, limiteur, mono sur une entrée
    matérielle ; égaliseur 3 bandes, karaoké, limiteur, mono sur une entrée virtuelle ;
  - *le lien* : son niveau, seul réglage qui n'appartient qu'à lui (Potato), et les
    effets partagés qui s'y entendent (réverbération, délai, FX 1 et FX 2), avec l'envoi
    de l'entrée et le retour de la sortie ;
  - *la sortie* (ses effets valent pour tout ce qui y arrive) : égaliseur, limiteur,
    mono ou stéréo inversée, mode de sortie, retard.

  Voicemeeter n'a pas d'effet propre à un seul lien : Régie le dit plutôt que de le
  laisser croire. La liste suit l'édition de Voicemeeter (Potato a tout, Banana une
  partie, la version standard quelques-uns) ; un réglage que Voicemeeter refuse de lire
  est simplement laissé de côté. Les réglages fins du compresseur et de la porte
  restent dans Voicemeeter. Les entrées virtuelles n'ont pas d'envoi vers
  les effets partagés, et les effets externes demandent un pilote ASIO sur la sortie A1.
- **Réglages**. Sur téléphone, une fenêtre à onglets (en haut à droite) : Voies, Scènes,
  Macros, Interface, Aide, Régie. Sur tablette, chaque rubrique est là où l'on s'en sert :
  - **Apparence** (le pinceau, en haut à droite) ouvre la rubrique Interface dans un
    panneau à droite de la page, qui reste affichée : on voit le résultat à côté. Partout
    où ce document dit « Réglages › Interface », c'est ce panneau sur tablette.
  - **Voies affichées** (dans la barre du haut, sur la vue Faders du mixage) ouvre la
    rubrique Voies à côté de la console : affichage et ordre.
  - **Boutons** : pendant « Organiser », toucher un bouton ouvre son éditeur à côté du
    pavé, et « Liste » y montre tous les boutons, y compris ceux qui sont masqués ou
    rangés. Un pavé vide propose « Ajouter un bouton ».
  - **Régie** (la roue) est une page à trois rubriques : Régie (appairage, version, mise à
    jour, démarrage, moteur audio, diagnostic), Lumières (pont Philips Hue, lampe témoin
    du micro) et Aide. Sur téléphone, les lumières sont dans la rubrique Régie.
  Un panneau se referme par sa croix, par un second appui sur ce qui l'a ouvert, ou en
  changeant d'onglet. Pages, panneaux et fenêtre restent au-dessus du clavier.
- **Recherche** (la loupe de la barre du haut, sur tablette) : quelques lettres trouvent un
  bouton du pavé, une voie, une scène, un périphérique, une page ou un réglage, sans tenir
  compte des accents. Un résultat mène à l'endroit voulu et y cercle un instant ce qu'on
  cherchait ; il ne déclenche rien. Un bouton est montré sur sa page du pavé, dossier ouvert
  s'il y est rangé (un bouton masqué ou en sommeil ouvre son éditeur) ; une voie ouvre son
  détail dans la console ; une scène, un effet préfait ou un périphérique est montré sur sa
  carte de la Bibliothèque, sans rien rappeler ni appliquer ; un réglage s'ouvre là où il
  se trouve (Apparence, Voies affichées, Régie). Au clavier : les flèches, Entrée, Échap.
  Écran verrouillé, la loupe est inactive. Sur les faders et dans la Bibliothèque, la barre
  du haut se resserre pour lui faire place : la pastille de scène perd son intitulé et
  l'état, une fois connecté, se réduit à son point.
- **Bibliothèque** (sur tablette) : trois volets, choisis dans la barre du haut ; l'onglet
  y ramène sur le dernier regardé.
  - **Scènes** : une carte par scène (rappeler, enregistrer ici, renommer, supprimer).
  - **Effets préfaits** : tous les effets au même endroit, ceux des entrées puis ceux des
    sorties. Chaque carte dit ce que l'effet règle ; « Appliquer à une voie… » propose les
    voies qui s'y prêtent. « Nouvel effet » enregistre les traitements d'une voie sous un
    nom, et un effet enregistré se supprime en deux appuis. Ce sont les mêmes effets que
    dans le détail d'une voie.
  - **Périphériques** : les voies matérielles, entrées puis sorties, avec ce qui y est
    branché. « Changer » lit la liste des périphériques du PC et branche celui choisi,
    comme dans le détail de la voie ; « Voir la voie » y mène.
- **Messages** : chaque action des réglages est confirmée par un message bref, une
  erreur s'affiche en rouge. À la première ouverture, un message d'accueil renvoie vers
  l'aide ; il disparaît dès qu'une scène ou un bouton macro existe.
- **Égaliseur bande par bande** : l'égaliseur d'une entrée matérielle (Potato) ou d'une
  sortie (à partir de Banana) s'ouvre sur ses six bandes, posées sur une courbe. On glisse
  le point d'une bande (fréquence de gauche à droite, gain de bas en haut), ou on la règle
  par ses curseurs : filtre (cloche, réjecteur, passe-bande, passe-bas, passe-haut, plateau
  grave ou aigu), fréquence, gain, largeur, marche ou arrêt. « Tout à plat » remet les
  gains à zéro. La courbe est indicative : Régie la calcule, il ne la mesure pas. Les
  réglages vont dans la mémoire en cours (A ou B), sur tous les canaux de la voie ; les
  bandes sont lues à l'ouverture de l'éditeur et ne font pas partie des scènes.
- **Pavé Intellipan** : dans le panneau d'une entrée, « Couleur de voix »,
  « Modulation » et « Position dans l'espace » ouvrent chacun un pavé à deux axes, dont
  le point se glisse au doigt (ou aux flèches du clavier). La position se règle sur toute
  entrée, la couleur de voix et la modulation sur les entrées matérielles. « Retirer »
  remet le pavé au repos, point en bas au milieu.
- **Effets préfaits** : en tête du panneau d'une entrée ou d'une sortie, une rangée
  applique d'un coup un jeu de traitements. Sont fournis « Voix chaude », « Anti-bruit »
  et « Voix radio » pour une voix (entrée matérielle), « Basses renforcées » et « Voix en
  avant » pour une entrée virtuelle, et « Neutre », qui retire tous les effets de la
  voie. « Enregistrer ces réglages » garde les traitements de la voie sous un nom, pour
  les redonner plus tard à la même voie ou à une autre ; seuls les traitements que la
  voie possède sont appliqués. Un effet enregistré se supprime par sa croix, en deux
  appuis.
- **Scènes** : un état complet du mixeur (gains, mutes, envois vers les sorties et leur
  niveau, effets des voies, envois et retours des effets partagés ; pas le solo)
  enregistré sous un nom. Sur tablette, l'onglet « Bibliothèque » en montre une carte
  chacune : « Rappeler », « Enregistrer ici » (remplace la scène par l'état actuel, en
  deux appuis), « Renommer » (les boutons qui rappellent la scène ou en dépendent suivent
  le nouveau nom) et supprimer, en deux appuis aussi ; une dernière carte en enregistre
  une nouvelle. Sur téléphone, elles sont dans les réglages : un premier appui sur la
  scène l'arme, un second la rappelle, un appui accidentel ne change donc rien.
- **Boutons macro** : les boutons de l'application MacroButtons se pilotent depuis une
  colonne « Macros » (un onglet sur téléphone). Comme l'API ne donne ni leur liste ni
  leur nom, chaque bouton se déclare dans les réglages, rubrique Macros :
  - son **numéro** dans MacroButtons (à partir de 0). « Détecter » le trouve : on appuie
    ensuite sur le bouton voulu dans MacroButtons, en le tenant un instant, et Régie
    remplit le numéro (dix secondes pour le faire). « Tester » envoie un appui bref au
    numéro saisi ;
  - un **libellé**, une **icône** et une **couleur** (palette ou couleur libre) : le
    texte et l'icône passent au sombre ou au blanc selon la teinte, pour rester lisibles ;
  - son **type** : « Impulsion » l'enfonce puis le relâche, « Deux positions » suit
    l'état du bouton, « Maintenu » le garde enfoncé tant que le doigt reste posé ;
  - en option, un **affichage** (icône et libellé, icône seule ou libellé seul), une
    **taille** d'icône et de texte (petite, normale, grande, ou ajustée à la case du
    pavé) et une **couleur quand il est allumé** ;
  - en option, une **double largeur**, un **groupe** (les boutons d'un même groupe sont
    rangés sous un intertitre) et un **second appui de confirmation**.

  L'éditeur d'un bouton va en **trois étapes** : l'**action** (des cartes rangées en trois
  familles : sur les voies du mixeur, sur le PC, sur le pavé), ses **réglages**, puis
  l'**apparence**, avec un aperçu du bouton éteint et allumé et un résumé de ce qu'il
  fait. Un nouveau bouton les suit dans l'ordre ; un bouton existant s'ouvre sur son
  apparence, et l'on passe d'une étape à l'autre par leurs pastilles. Les réglages plus
  rares (couleur allumée, affichage, taille, double largeur, page, groupe, masquer) sont
  repliés sous « Plus d'options », et un réglage sans effet sur le bouton n'est pas
  proposé : pas de couleur allumée pour un bouton qui ne s'allume pas, pas d'appui long
  pour un bouton maintenu. « Dupliquer » et « Supprimer » sont en haut de l'éditeur.

  Un bouton se modifie ou se supprime depuis la même liste, où l'on glisse les lignes
  par leur poignée pour changer l'ordre. Dans tous les cas c'est le PC qui relâche un
  bouton : après 120 ms pour une impulsion, et pour un bouton maintenu dès que la
  tablette le demande ou qu'elle se tait pendant 1,5 s (veille, Wi-Fi coupé). Une
  coupure réseau ne laisse donc jamais un bouton enfoncé. MacroButtons doit être
  lancé sur le PC.
- **Boutons d'action** : un bouton peut aussi agir directement sur le mixeur, sans
  passer par MacroButtons. Les actions se choisissent dans l'éditeur : **rappeler une
  scène**, **couper ou rétablir plusieurs voies** d'un coup (le bouton s'allume quand
  elles sont toutes coupées, et s'éteint si l'une est rétablie à la main), **mettre
  des voies à un niveau** donné, **ouvrir ou fermer un lien** d'une entrée vers une
  sortie (le bouton s'allume quand le lien est ouvert : de quoi s'entendre ou non dans
  le casque d'un appui). La liste est fermée : aucun script libre. Ces boutons se
  colorent, se groupent et se rangent comme les autres.
- **Bouton « tousser »** : une coupure peut aussi ne durer que le temps de l'appui.
  « Tousser » coupe ses voies tant que le doigt reste posé, « Parler » les rétablit
  tant qu'il reste posé. Au relâchement, seules les voies que l'appui a changées
  reviennent en arrière : une voie déjà coupée le reste. Comme pour un bouton maintenu,
  le PC relâche de lui-même si la tablette se tait pendant 1,5 s.
- **Touches multimédia** : un bouton peut presser lecture / pause, piste suivante, piste
  précédente ou arrêt sur le PC, comme la touche du clavier ; c'est le lecteur en cours
  qui y répond. Le bouton porte l'icône de la touche, sauf si une autre est choisie.
- **Ouvrir une application du PC** : autre action possible. L'éditeur propose les
  raccourcis du menu Démarrer du PC (celui du compte et celui commun à tous) et les
  applications installées par le Microsoft Store (Apple Music, par exemple), relus à
  chaque ouverture, avec une recherche. Le bouton porte l'icône de l'application, sauf
  si une autre est choisie. Si l'application est déjà ouverte, sa fenêtre revient à
  l'écran, même réduite dans la barre des tâches, au lieu d'en lancer une seconde ;
  sinon l'appui équivaut à un double-clic sur le raccourci, et Régie passe la fenêtre
  devant les autres dès qu'elle paraît (cas d'une application rangée dans la zone de
  notification, qui n'a plus de fenêtre à ramener). Un raccourci qui passe des
  arguments à son programme (une application web d'un navigateur, par exemple) est
  toujours lancé : Régie ne saurait pas reconnaître sa fenêtre. Pour une application
  absente de la liste (celles du Microsoft Store n'y figurent pas), il suffit de lui
  créer un raccourci dans le menu Démarrer. Les raccourcis de désinstallation sont
  écartés.
- **Pavé de boutons** (onglet « Pavé », sur tablette) : les
  boutons macro en plein écran, sur une grille libre. Ce choix est retenu par l'appareil,
  pour une tablette qui ne sert qu'à cela. « Organiser » permet de glisser chaque bouton
  où l'on veut et de l'agrandir en tirant son coin ; un bouton ne se pose que sur une
  place libre, sans bousculer les autres. Le rangement est enregistré sur le PC : il est
  le même sur tous les appareils. Pendant le rangement, « Ajouter » ouvre
  un tiroir sous la grille, rangé par famille (voies, cases en direct, boutons, scènes,
  applications). Une tuile se **glisse sur la grille**, où un cadre montre la case où elle
  tombera (rouge si la place est prise), ou se touche pour aller à la première place libre.
  Ce qui n'a rien à régler est posé tel quel,
  le reste ouvre l'éditeur sur ses réglages, l'action déjà choisie ; « Autre bouton… »
  l'ouvre sur le choix de l'action. Toucher un bouton sans le glisser ouvre le
  sien, d'où on peut aussi le **dupliquer** ou le **supprimer**. « Rangement automatique » remet les boutons à la suite,
  dans l'ordre de la liste. Les intertitres de groupe ne servent que dans la colonne.
- **Pages du pavé** : pendant le rangement, « Ajouter une page » crée un onglet ; chaque
  page a sa propre grille. Une page se renomme et se supprime au même endroit (ses boutons
  rejoignent alors la première). « Sélectionner » permet de colorer, de changer de page ou
  de supprimer plusieurs boutons d'un coup. Dans la colonne et sur téléphone, les pages
  se suivent, chacune sous son nom.
- **Titre de zone** : une action de bouton qui n'agit pas. Elle pose une étiquette sur la
  grille du pavé pour séparer des groupes ; dans la colonne, elle devient un intertitre.
- **Appui long** : un bouton peut avoir une seconde action, déclenchée en laissant le
  doigt posé une demi-seconde. C'est celle d'un autre bouton déclaré, qu'on peut
  **masquer** s'il ne sert qu'à cela. Trois points marquent un bouton à appui long. Un
  bouton maintenu n'en a pas : il agit déjà tant que le doigt reste posé.
- **Morceau en cours** : une case du pavé (action « Case en direct ») affiche le titre,
  l'artiste et la pochette de ce qui joue sur le PC, avec précédent, lecture ou pause, et
  suivant. Régie le lit auprès de Windows, pour tout lecteur qui s'y annonce (Spotify,
  Apple Music, un navigateur) ; il est relu chaque seconde tant qu'un appareil regarde.
  Une barre montre où en est le morceau quand le lecteur annonce sa durée ; quand il
  accepte d'être placé ailleurs, elle porte un repère et se touche ou se glisse pour
  **avancer dans le morceau** (dans la case comme dans le bandeau du bas). Sans couleur à
  elle, la case prend un voile de la **teinte de la pochette**, et l'écran de repos une lueur. Quand plusieurs
  lecteurs sont ouverts, la case les liste : on choisit celui qu'elle montre, et ses
  commandes ne vont qu'à lui (les boutons « Touche multimédia » restent des touches du
  clavier, que Windows adresse au lecteur de son choix).
- **Un cran** : l'action « Monter ou baisser d'un cran » fait un bouton qui déplace les
  voies choisies de 1, 2, 3 ou 6 dB à chaque appui, dans les limites du fader.
- **Tuile de voie** : la tranche d'une voie posée sur le pavé (« Fader » dans le tiroir
  « Ajouter », ou l'action « Tuile de voie ») : fader vertical avec vumètre et échelle,
  niveau, Mute. Mêmes gestes que sur la console ; toucher son nom ouvre le détail de la
  voie. Elle naît haute et se redimensionne par son coin ; sans libellé, elle porte le nom
  de la voie. Hors de la grille (téléphone, colonne, dossier), elle se réduit à un curseur.
- **Cases en direct et curseurs** : une case en direct peut aussi montrer le niveau d'une
  voie (son vumètre ; la toucher ouvre son panneau) ou la charge du PC. L'action
  « Curseur » pose un curseur sur le pavé, pour le niveau d'une voie ou le
  volume d'une application du mélangeur de Windows.
- **Tuiles vivantes** : de grandes cases qui montrent l'état du mixeur en même temps
  qu'elles le règlent, posées librement sur la grille et redimensionnables comme les
  autres. « Scène active » écrit la scène en grand et propose les autres ; un bouton de
  coupure à l'affichage « État en direct » écrit « Ouvert » ou « Coupé », avec le vumètre
  et le niveau de sa voie (« À tenir » pour un bouton maintenu) ; la **tuile de mixage**
  réunit jusqu'à six voies, une ligne chacune (curseur à glisser comme un fader de la
  console, où bouge le vumètre, niveau, coupure) ; le **sélecteur d'écoute** garde une
  seule voie ouverte parmi deux à quatre (le casque ou les enceintes) ; dans une grande
  case, « Morceau en cours » passe en grand (pochette, titre, commandes).
- **Boutons préfaits** : le tiroir « Ajouter » a deux onglets. « Prêts à poser » réunit
  ces tuiles, les scènes, les applications qui jouent et les boutons les plus courants,
  déjà réglés ; « À régler » garde ce qui passe par l'éditeur. Les préfaits (couper le
  micro, appuyer pour parler, couper le son, volume plus et moins, lecture, pistes) se
  posent d'un appui ou d'un glissé, à leur taille. Les voies sont devinées d'après le
  mixeur (le micro : la première entrée qui en porte le nom ou l'icône ; le son : la
  première sortie visible ; le mixage : les trois dernières entrées visibles) et annoncées
  à la pose ; le bouton se retouche ensuite comme un autre.
- **Animations** : des étincelles partent du doigt sur les boutons du pavé, les scènes
  et le sélecteur d'écoute ; une lumière tourne autour de ce qui est allumé (bouton,
  scène en cours) ; les niveaux en dB roulent d'une valeur à l'autre, sauf sous le doigt ;
  le titre d'un morceau qui change arrive mot à mot ; les interrupteurs et les sélecteurs
  des réglages sont élastiques. L'écran de repos a un fond animé, teinté par la pochette
  qui suit le son (plus clair et plus haut quand le niveau monte, avec un sursaut sur les
  temps forts), et une horloge dont les chiffres roulent. Réglages →
  Interface : « Animations » coupe tout (retenu par appareil), « Fond animé de l'écran de
  repos » ne coupe que le fond. Le réglage « Réduire les animations » de l'appareil les
  coupe aussi, sans rien toucher dans Régie.
- **Passages** : d'une page à l'autre, l'ancienne s'efface du côté de l'onglet quitté et la
  nouvelle arrive d'en face ; ses éléments (voies, boutons, applications, scènes) entrent
  l'un après l'autre. Pendant « Organiser », le bouton touché grandit jusqu'à devenir son
  aperçu dans l'éditeur, et y retourne à la fermeture. Un changement de thème s'étend en
  cercle depuis le choix touché. L'écran d'attente est une silhouette de la console, qui
  s'efface quand le PC répond. Ces passages s'appuient sur les transitions de vue du
  navigateur (`document.startViewTransition`) : là où elles manquent, comme avec les
  animations coupées, tout change d'un coup. Aucune bibliothèque de plus.
- **Le pavé en mouvement** : un bouton s'enfonce sous le doigt et revient avec un léger
  rebond ; un bouton posé pousse à sa place, un bouton supprimé rétrécit avant de partir
  (dans la liste des réglages, sa ligne se referme et les suivantes remontent) ; un
  dossier qui se déplie sort ses boutons l'un après l'autre.
- **Messages brefs** : ils s'empilent en bas de l'écran, trois au plus, le plus récent en
  bas. Chacun part seul au bout de deux secondes et demie, ou tout de suite si on le
  touche ou si on le chasse d'un glissé de côté.
- **Le son qui se voit** : sur la page des liens, des points suivent chaque lien de
  l'entrée vers la sortie ; ils s'éclairent avec le niveau de la voie, et une seconde file
  les double quand le signal est fort (un lien coupé reste un simple trait). Un bouton qui
  s'allume ou s'éteint sous le doigt, la coupure d'une voie par exemple, change de couleur
  depuis le point touché. La barre du morceau avance sans à-coups dans le bandeau comme
  dans les cases. Sur l'écran de repos, l'heure dérive très lentement, ce qui évite aussi
  de marquer l'écran.
- **Appui repris** : un doigt posé par erreur sur un bouton du pavé, une scène ou une
  coupure peut se reprendre. Glissé hors du bouton puis relâché, il ne déclenche rien ;
  le bouton se relâche à l'écran dès que le doigt en sort. Les boutons qu'on maintient
  (appuyer pour parler) agissent dès l'appui et ne sont pas concernés.
- **Habillage « Verre »** : Réglages → Interface propose un second habillage, à côté de
  celui de Régie qui reste celui d'origine. Le fond prend les couleurs de la pochette du
  morceau en cours (un jeu de bleus et de violets quand rien ne joue) ; le bandeau
  flotte, détaché des bords ; bandeau, boutons et tuiles sont en verre,
  dépoli et courbé sur les bords. Les faders et les vumètres restent opaques, pour rester
  lisibles. L'habillage se combine avec le thème clair ou sombre, et se retient par
  appareil.
- **Icônes de Régie** : un jeu d'icônes sobres dessiné pour l'application (son, musique,
  jeu et discussion, PC et écran, divers, et les gestes propres à Régie), à choisir dans
  un sélecteur rangé par thème, avec une recherche. Elles prennent la couleur du texte du
  bouton. Un bouton qui s'allume (deux positions, maintenu) montre son icône en trait au
  repos et pleine une fois allumé ; on peut aussi lui choisir une autre icône pour l'état
  allumé (un micro, puis un micro barré). Les voies portent les mêmes icônes. Un émoji
  reste possible, par « Utiliser un émoji à la place » ; les boutons et les voies qui en
  portent déjà un le gardent.
- **Réglages › Interface** : l'épaisseur du trait des icônes (fin, normal, appuyé), le
  **style** des boutons du pavé (plein, contour, discret, teinté) et leur **forme** (coins doux,
  angles vifs, gélule), retenus appareil par appareil. En contour, la couleur dessine le
  bord et l'icône, et le bouton se remplit une fois allumé ; en discret, seule l'icône porte
  la couleur ; en teinté, le fond prend un voile de la couleur et le bouton se remplit une
  fois allumé. Sur tablette, un appareil qui n'a rien choisi est en teinté ; sur téléphone,
  en plein. La forme ne change que les coins : un bouton remplit toujours sa case, et une
  gélule dans une case aussi haute que large donne un rond. Un bouton peut faire exception :
  son style et sa forme se choisissent dans son éditeur, sous « Plus d'options ».
- **Palette d'une page** : pendant le rangement du pavé, « Palette » propose six jeux de
  huit teintes (Régie, Pastel, Brume, Océan, Braise, Ardoise) pour la page ouverte. Les
  boutons qui portent une couleur de la palette changent tout de suite, sur tous les
  appareils ; un bouton en couleur libre garde la sienne. L'éditeur d'un bouton propose les
  teintes de la palette de sa page.
- **Dossier** : un bouton qui en range d'autres (16 au plus, ni dossier ni titre de zone),
  qui quittent alors le pavé. Replié, c'est une pile qui dit combien de boutons elle
  contient ; un appui l'ouvre en cadre à sa place, à sa couleur, avec ses boutons par
  lignes de trois (davantage si la pile est plus large). Le cadre pousse vers le bas ce
  qu'il recouvre, sans rien enregistrer : tout revient quand on le replie en touchant son
  titre. Plusieurs dossiers peuvent rester ouverts, et chaque appareil retient les siens.
  Pendant « Organiser », tous se montrent en pile.
  Dans « Organiser », un bouton lâché au milieu d'un dossier s'y range ; lâché au milieu
  d'un autre bouton, il crée un dossier qui les contient tous les deux.
- **Bouton conditionnel** : sous « Plus d'options », un bouton peut ne s'afficher que
  lorsqu'une application du PC a une fenêtre ouverte, ou lorsqu'une scène est active (la
  dernière rappelée ou enregistrée, entourée dans la barre des scènes). C'est le serveur
  qui juge la condition, toutes les deux secondes pour les applications ; quand il ne
  sait pas (application du Microsoft Store, raccourci internet), le bouton reste affiché.
- **Verrou de disposition** : dans Réglages › Interface, retire « Organiser » du pavé et
  « Réorganiser les voies » sur cet appareil, et le nom des voies n'y sert plus de
  poignée, pour ne rien déplacer par erreur.
- **Voie épinglée** : dans le panneau d'une voie, « Épingler » la sort de sa
  banque et la garde contre l'échelle pendant que les autres défilent. Une seule voie,
  en vue console, retenue par appareil.
- **Écran de repos** : après un délai sans appui réglé par appareil (Réglages › Interface),
  ou à la demande (« Afficher maintenant », bouton d'action « Écran de repos »), l'écran
  passe au noir avec l'heure, le morceau en cours, ses commandes et les raccourcis du
  bandeau, qui agissent sans le quitter. On en sort d'un glissé vers le haut : un appui
  égaré ne le referme pas (le simple appui reste au choix, par appareil). Pour qu'il reste
  affiché, allumer « Garder l'écran allumé » (voir « Connexion sécurisée »), ou régler
  le verrouillage automatique de l'appareil sur « Jamais ».
- **Image d'un bouton** : une photo ou un logo de l'appareil à la place de l'icône, dans
  l'onglet « Image » du sélecteur. La
  tablette la réduit à 256 px et l'envoie en PNG, sans les informations que porte une
  photo ; le PC la range dans `images\` et la supprime quand plus aucun bouton ne s'en
  sert.
- **Coquille de la tablette** : à partir de 720 px de large, la navigation tient en trois
  onglets dans le bandeau du bas, à gauche du lecteur : **Pavé** (les boutons), **Mixage**
  et **Bibliothèque** (les scènes, les effets préfaits, les périphériques). Mixage réunit trois vues, choisies dans la barre du
  haut : « Faders » (la console), « Câblage » (les liens) et « Applis » (le volume des
  applications) ; l'onglet y ramène sur la dernière regardée, et un second appui sur
  « Câblage » ou « Applis » rend les faders. Dans la barre du haut, le pinceau ouvre
  l'apparence à côté de la page et la roue ouvre la page « Régie » ; un second appui sur
  la roue rend la vue quittée. Aucune page n'ouvre de fenêtre ni de voile : la barre du haut et le bandeau
  restent à portée. Le choix du lecteur montré par le bandeau tient en un bouton, qui
  passe au suivant. La barre du haut dit l'onglet affiché, la scène en cours (une
  pastille qui ouvre le menu des scènes : un appui y rappelle une scène) et l'état du PC ;
  le cadenas et l'écran de repos y restent. La console range les voies en trois groupes :
  entrées matérielles, entrées virtuelles, sorties. Le téléphone garde sa barre et ses
  onglets.
- **Bandeau du bas** (tablette) : le morceau en cours, ses commandes, le choix du lecteur,
  et quelques boutons du pavé gardés en raccourci sur toutes les pages. Il se règle par
  appareil, dans Réglages › Interface : trois à cinq raccourcis (au-delà de trois, le choix
  du lecteur tient en un bouton qui passe au suivant), avec ou sans le morceau en cours.
  Les raccourcis se choisissent dans la même rubrique, ou sur le pavé : pendant
  « Organiser », le bandeau montre ses emplacements, un bouton glissé dessus devient un
  raccourci (sans bouger du pavé), deux raccourcis s'échangent d'un glissé, et un
  raccourci glissé hors du bandeau le quitte. Un titre, une case en direct, un curseur,
  une tuile (de voie, de mixage, d'écoute) ou un dossier n'y tiennent pas. Sans choix, ce sont les premiers boutons du
  pavé.
- **Colonne de boutons et poignée** : sur tablette, la console laisse toute la largeur aux
  voies. « Colonne de boutons dans la console » (Réglages › Interface, par appareil)
  ramène tous les boutons à droite des voies ; une poignée se glisse alors entre les deux
  pour répartir la largeur. Élargie, la colonne aligne plusieurs boutons par rangée.
- **Police de Régie** : l'interface s'écrit dans sa propre police, dessinée au même trait
  que les icônes, en quatre graisses (204 caractères : français et Europe de l'Ouest,
  chiffres à chasse fixe). Elle est embarquée dans l'exécutable, rien ne vient d'Internet.
  « Celle de l'appareil » (Réglages › Interface) rend la police du système, par appareil.
- **Thème** : celui de l'appareil, ou « Sombre » ou « Clair » imposé sur cet appareil
  (Réglages › Interface).
- **Alerte de solo** : dès qu'une entrée est en solo, même masquée, un bouton orange le
  signale en haut de l'écran ; un appui désactive tous les solos.
- **Verrouillage** (cadenas) : un appui bloque tous les réglages, les VU-mètres restent
  vivants. Un appui maintenu d'environ une seconde déverrouille.
- **Reprise de connexion** : au réveil de l'appareil ou après une coupure du réseau,
  l'affichage est estompé et bloqué tant que l'état réel n'est pas revenu du PC.

Voies masquées, ordre, couleurs, icônes, scènes, effets enregistrés et boutons macro sont enregistrés sur le PC et
partagés par tous les appareils. Le verrou, la largeur des macros et l'épaisseur du trait des icônes sont propres à
chaque appareil.

Sur une tablette dédiée, « Garder l'écran allumé » (Apparence, par appareil) empêche la
mise en veille tant que Régie est affichée (sur iPad et iPhone, depuis l'écran d'accueil :
à partir d'iOS 18.4). Les navigateurs réservent cette fonction aux
pages en HTTPS : il faut d'abord passer la tablette en connexion sécurisée, ci-dessous.

## Connexion sécurisée (HTTPS)

Régie écoute aussi en HTTPS, sur le port 8788. Aucune autorité publique ne signe un nom
en `.local` : Régie crée donc la sienne au premier lancement, et s'en sert pour signer le
certificat de son serveur. Chaque appareil doit s'y fier une fois. Le guide est dans
Réglages › Régie › « Connexion sécurisée », à ouvrir sur l'appareil à préparer :

1. « Télécharger le certificat » (dans Safari ; l'adresse est aussi affichée en clair).
2. Réglages de l'iPad ou de l'iPhone : « Profil téléchargé », puis « Installer » (sans
   attendre : l'appareil oublie un profil laissé en attente plus de quelques minutes).
3. Réglages › Général › Informations › Réglages de confiance des certificats : activer
   la confiance totale pour « Régie ».
4. « Ouvrir Régie en connexion sécurisée » : le lien garde le code d'accès et emporte les
   réglages de l'appareil (thème, habillage, raccourcis…), que le navigateur ne partage
   pas entre la page en HTTP et la page en HTTPS.
5. Ajouter cette nouvelle page à l'écran d'accueil et supprimer l'ancienne icône.

La page en HTTP reste servie : c'est par elle qu'un appareil neuf télécharge le
certificat. Le certificat du serveur se renouvelle tout seul (il suit aussi un changement
d'adresse IP) sans rien réinstaller ; seul un changement de nom du PC refait l'autorité,
qu'il faut alors réinstaller sur chaque appareil.

## Lumières Philips Hue

Régie peut commander les lumières d'un pont Philips Hue (le pont carré, deuxième
génération) branché sur le même réseau. Dans Réglages › Lumières :

1. « Chercher » demande l'adresse du pont au service de Philips
   (`discovery.meethue.com`, la seule requête de Régie vers Internet avec la recherche de
   mise à jour) ; on peut aussi la saisir, elle est dans l'application Hue (Réglages ›
   Mes ponts Hue).
2. Appuyer sur le bouton rond du pont, puis toucher « Relier » dans les 30 secondes.

Ensuite, sur le pavé (« Organiser », « Ajouter », onglet « À régler ») :

- **Allumer ou éteindre** : une lampe, une pièce, une zone ou toute la maison. En « Deux
  positions », un appui allume, le suivant éteint, et le bouton s'allume quand la lumière
  l'est, même commandée ailleurs (interrupteur, application Hue) ; l'état est relu toutes
  les deux secondes tant qu'une tablette est ouverte. En « Allumer » ou « Éteindre », le
  bouton ne fait que cela. En allumant, il peut donner une **couleur** (huit teintes ou
  une couleur libre) ou un **blanc** (du plus froid au plus chaud), une **luminosité**,
  et un **fondu** d'une seconde à dix minutes : plusieurs boutons « Allumer » côte à côte
  font autant d'ambiances.
- **Scène de lumières** : rappelle une scène créée dans l'application Hue, au besoin avec
  une autre luminosité, un fondu, ou en version animée (ses couleurs circulent).
- **Un cran de lumière** : plus clair, plus sombre, plus chaud ou plus froid à chaque
  appui, d'un cran petit, moyen ou grand.
- **Effet lumineux** : bougie, feu de cheminée, prisme, étincelles… sur une lampe qui les
  connaît (chacune annonce les siens). Un appui le lance, le suivant l'arrête.
- **Faire clignoter** : un battement, ou un signal de cinq secondes à une minute, dans la
  couleur de la lumière, une couleur choisie ou deux couleurs alternées.
- **Curseur** : en plus d'une voie ou d'une application, il peut régler la luminosité
  d'une lampe ou d'une pièce, ou la température de son blanc ; le bouger l'allume.

Ne sont pas repris : les dégradés point par point des rubans, les réveils et couchers
progressifs, l'état à la remise sous tension et la synchronisation avec un écran, qui
restent dans l'application Hue.

La **lampe témoin du micro**, dans la même rubrique, fait changer une lampe de couleur
selon que l'entrée choisie est coupée ou ouverte (rouge et vert par défaut ; « Éteinte »
éteint la lampe dans cet état). Elle suit le mixeur, d'où que vienne la coupure : Régie,
Voicemeeter ou un bouton « Tousser ».

Ces boutons agissent même quand Voicemeeter n'est pas lancé. « Oublier le pont » efface
le lien ; les boutons restent sur le pavé, sans effet tant qu'un pont n'est pas relié.

## Installation sur le PC de Voicemeeter

1. Télécharger `regie.exe` depuis la dernière publication du dépôt GitHub (onglet
   « Releases ») et le ranger dans un dossier personnel stable, par exemple
   `Documents\Regie\`. Pas à la racine de `C:\` ni dans `Program Files` : Windows y
   interdit l'écriture, et Régie ne pourrait pas se mettre à jour.
2. Double-cliquer dessus. Le navigateur s'ouvre sur l'interface et affiche un QR code et
   le lien à ouvrir sur les autres appareils. Ce lien utilise le nom du PC en `.local`
   (par exemple `http://monpc.local:8787/…`) : il reste valable si l'adresse IP du PC
   change. Accepter la demande du pare-feu Windows pour les réseaux **privés**.
3. Sur la tablette ou le téléphone (même Wi-Fi) : scanner le QR code ou ouvrir le lien,
   puis ajouter la page à l'écran d'accueil (Safari : Partager → « Sur l'écran
   d'accueil »). Le lien contient le code d'accès, il faut le garder entier.
4. Lancement automatique à chaque ouverture de session : l'interrupteur « Lancer Régie à
   l'ouverture de session Windows », dans Réglages › Régie, ou en ligne de commande :

   ```
   regie.exe --install
   ```

   `--uninstall` le retire. La même rubrique dit où en est ce lancement : actif, absent,
   désactivé dans Windows (Gestionnaire des tâches, onglet « Démarrage ») ou inscrit sur
   un autre fichier. L'activer lève aussi la désactivation de Windows. Si `regie.exe` a été
   déplacé ou renommé, il suffit de le lancer une fois : l'inscription suit le fichier qui
   tourne.

Régie tourne sans fenêtre, avec une icône dans la zone de notification (près de
l'horloge). Le navigateur ne s'ouvre qu'au tout premier lancement, pour relier un
appareil ; ensuite Régie démarre en silence, et une bulle le signale quand on l'a lancée
à la main. Un clic sur l'icône ouvre la télécommande sur le PC. Un clic droit propose :

- **Ouvrir dans le navigateur** ;
- **Afficher le QR code** : la page s'ouvre sur le QR code en grand, à scanner ;
- **Afficher et copier le lien** : le lien à ouvrir sur la tablette, copié au passage ;
- **Lancer à l'ouverture de session**, coché quand c'est actif ;
- **Vérifier les mises à jour**, qui propose d'installer la nouvelle version s'il y en a une ;
- **Quitter**.

Relancer `regie.exe` alors qu'elle tourne déjà ouvre simplement la télécommande.

Si une ancienne version nommée `voicemeeter-remote-web.exe` était installée, ses réglages
(code d'accès, scènes, voies masquées) sont repris au premier lancement de `regie.exe`.

## Mise à jour

Les réglages affichent la version installée. Quand une version plus récente est publiée
sur GitHub, un bouton « Installer la mise à jour » apparaît, depuis n'importe quel
appareil relié : le PC télécharge le nouvel exécutable, vérifie son empreinte SHA-256,
remplace l'ancien et relance Régie. La connexion se coupe quelques secondes puis revient,
et la page se recharge d'elle-même sur chaque appareil, y compris quand elle est installée
sur l'écran d'accueil.

Le PC n'interroge GitHub qu'une fois toutes les dix minutes ; « Vérifier les mises à
jour » lui repose la question tout de suite.

- La source est figée dans l'exécutable à sa construction (le dépôt GitHub d'où il
  vient) : une interface peut seulement demander « installe la dernière version
  publiée », jamais choisir un fichier.
- Les publications doivent être téléchargeables sans compte : cela suppose un dépôt
  **public**.
- Un exécutable construit à la main, sans dépôt, n'a pas de mise à jour automatique.
- Régie doit pouvoir écrire dans son propre dossier. S'il est protégé, les réglages le
  disent et le bouton n'apparaît pas : déplacer `regie.exe` dans un dossier personnel et
  le relancer. Le démarrage automatique, s'il était activé, suit le nouvel emplacement.
- L'empreinte protège d'un téléchargement abîmé. La confiance dans le contenu repose sur
  HTTPS et sur le compte GitHub qui publie : qui contrôle ce compte contrôle ce que le
  PC installe.

## Options

| Option | Effet |
| --- | --- |
| `--listen :8787` | Adresse et port d'écoute |
| `--listen-tls :8788` | Adresse et port d'écoute en HTTPS ; `--listen-tls ""` coupe la connexion sécurisée |
| `--background` | Démarre sans bulle ni navigateur (utilisé par le lancement automatique) |
| `--demo` | Simule un Voicemeeter Potato, pour essayer l'interface sans Voicemeeter |
| `--dll <chemin>` | Chemin de `VoicemeeterRemote64.dll` si la détection échoue |
| `--ip-links` | Affiche les liens par adresse IP, pour un appareil qui ne résout pas les noms en `.local` (certains Android anciens) |
| `--install` / `--uninstall` | Ajoute ou retire le lancement à l'ouverture de session |

Les données sont dans `%APPDATA%\regie\` : `token` (code d'accès), `config.json` (voies
masquées, ordre, couleurs, icônes, scènes, effets enregistrés et boutons macro), `images\` (images des boutons), `server.log` (journal), `hue.secret` (lien avec le pont Hue) et les quatre fichiers `https-*`
(autorité et certificat de la connexion sécurisée, avec leurs clés). Supprimer `token` en
génère un nouveau au prochain lancement ; supprimer les fichiers `https-*` refait
l'autorité, à réinstaller sur chaque appareil. Le mode `--demo` n'enregistre rien.

## Sécurité

- L'API exige le code d'accès (cookie `HttpOnly`, `SameSite=Strict`) : un autre appareil
  du réseau ou un site web ouvert dans le navigateur ne peut pas piloter le mixeur.
- Les commandes sont limitées à des listes fermées (gain, mute, solo, envois, scènes,
  boutons de MacroButtons par leur numéro, actions des boutons de Régie) ; le nom du
  paramètre Voicemeeter est construit par le serveur, jamais repris de la requête.
- Le nom donné à une voie est le seul texte libre envoyé à Voicemeeter : il est limité à
  24 caractères, sans caractère de contrôle, et passe par la fonction qui écrit une
  valeur, jamais dans un script.
- Un périphérique ne se choisit que dans la liste que Voicemeeter donne sur le PC : un
  nom qui n'y figure pas est refusé.
- Le volume ne se règle que pour une application de la liste que Windows donne à cet
  instant : l'interface renvoie l'identifiant reçu du PC, jamais un chemin ni un numéro
  de processus. Avec le code d'accès, on voit donc quelles applications jouent du son
  sur le PC.
- Une image de bouton est décodée puis réécrite par le serveur avant d'être rangée :
  seule une image PNG de 512 px et 512 Kio au plus passe. Un bouton ne désigne jamais un
  fichier, seulement l'empreinte de son contenu.
- Avec le code d'accès, on voit le titre de ce qui joue sur le PC. Sa vignette n'est
  servie que si c'est bien une image.
- Une touche multimédia se choisit parmi quatre : l'interface n'envoie pas de code de
  touche, et aucune autre touche du clavier ne peut être pressée.
- Un bouton n'ouvre qu'un raccourci ou une application du Microsoft Store que le PC
  trouve lui-même dans son menu Démarrer, sans argument : l'interface ne transmet ni chemin ni commande. Avec le code d'accès on
  peut donc ouvrir une application déjà installée, rien d'autre.
- En HTTP, le trafic n'est pas chiffré ; en HTTPS (port 8788), il l'est. Dans les deux
  cas : à utiliser sur le réseau local uniquement, ne pas exposer les ports sur Internet.
- L'autorité de certification de Régie ne vaut que pour le nom du PC en `.local`,
  `localhost` et les adresses des réseaux privés (contraintes de noms critiques) : même
  si sa clé était volée sur le PC, elle ne permettrait pas de se faire passer pour un
  site d'Internet auprès d'un appareil qui s'y fie. Sa clé (`https-ca.secret`) ne quitte
  jamais le PC ; seul le certificat, public, se télécharge, sans code d'accès.
- La clé d'accès au pont Hue reste sur le PC (`hue.secret`, lisible par le seul
  utilisateur) : ni l'interface ni le journal ne la reçoivent. Régie ne parle au pont
  qu'en HTTPS, à une adresse de réseau privé, et retient la clé publique de son
  certificat au moment de l'appairage : un appareil qui prendrait ensuite son adresse
  serait refusé avant d'avoir reçu la clé. L'interface désigne une lumière ou une scène
  par l'identifiant que le pont lui a donné, jamais par une adresse.

## Développement

Il faut Go et Node 22 ou plus récent. L'exécutable embarque l'interface construite
(`web/dist`, non versionné) : la construire une première fois avant tout `go test` ou
`go run`.

```
npm --prefix web ci      # dépendances de l'interface (une fois)
npm --prefix web run build   # vérifie les types, puis écrit web/dist
go test ./...            # tests (Voicemeeter et GitHub simulés)
go run . --demo          # interface de démonstration, sur toute plateforme
./build.sh v1.2.3 proprietaire/depot   # interface, dist/regie.exe et son empreinte
```

### Versions et journal des changements

Les messages de commit sont en anglais, sous la forme `type: message` (`feat`, `fix`,
`perf`, `refactor`, `docs`, `test`, `ci`). Avant de poser l'étiquette d'une version :

```
./changelog.sh 1.2.3     # écrit la section de la version en tête de CHANGELOG.md
```

La section reprend les commits `feat`, `fix`, `perf` et `refactor` faits depuis
l'étiquette précédente ; elle se corrige à la main avant le commit. La publication
automatique en fait les notes de la version sur GitHub.

### Interface web

L'interface (`web/`) est écrite en React et TypeScript, construite par Vite. Pour y
travailler avec rechargement à chaud :

```
go run . --demo --background --listen 127.0.0.1:8787 &
npm --prefix web run dev
```

Ouvrir une première fois le lien de la démo (port 8787, avec son code d'accès) pour
recevoir le cookie, puis l'adresse affichée par Vite, qui relaie `/api` vers Régie.

Cinq bibliothèques, et pas plus :

| Bibliothèque | Rôle |
| --- | --- |
| `react`, `react-dom` | Rendu de l'interface |
| `@dnd-kit/react` | Réorganisation par glisser-déposer : voies, lignes des boutons macro |
| `@xyflow/react` (React Flow) | Vue des liens entre entrées et sorties |
| `react-grid-layout` | Grille libre du pavé de boutons : déplacement et agrandissement |
| `motion` | Ressorts des animations : interrupteurs, sélecteurs, titres |

Le verre de l'habillage « Verre » vient de [Liquid Glass UI](https://github.com/bilalgursen/liquid-glass)
(licence MIT, recopiée dans le dossier) : cinq fichiers copiés tels quels dans
`web/src/glass/`, sans dépendance. Son moteur repeint dans un canevas ce qui se trouve
derrière chaque panneau, puis le dépolit et le courbe dans un contexte WebGL2 partagé ; il
s'arrête complètement quand rien ne bouge. Ces fichiers ne sont chargés que si l'habillage
« Verre » est choisi (environ 50 Ko compressés), et sans WebGL2 les panneaux gardent un
verre dépoli ordinaire, en CSS.

Les animations viennent de [React Bits](https://reactbits.dev) : sept composants copiés
dans `web/src/bits/` (ClickSpark, StarBorder devenu `StarLight`, SoftAurora, Counter,
BlurText, SquishSwitch, RubberSegment), et non installés comme dépendance. Leur licence,
MIT avec la « Commons Clause », est recopiée dans ce dossier : elle permet de s'en servir
dans une application, pas de revendre ni de redistribuer les composants seuls. L'en-tête
de chaque fichier dit ce qui a été adapté (étincelles réservées à certains boutons,
lumière qui suit la forme et la couleur du bouton, aurore pilotée par le niveau de sortie,
sélecteur qui valide au clic). Trois d'entre eux (BlurText, SquishSwitch, RubberSegment)
s'appuient sur `motion` (licence MIT, maintenue) : c'est la seule dépendance ajoutée, et
elle évite de réécrire des ressorts à la main. Les quatre autres n'ont besoin de rien.

Les faders et les VU-mètres restent écrits à la main : le glissé relatif, le réglage fin,
l'aimant à 0 dB et l'affichage des niveaux 25 fois par seconde ne correspondent à aucun
curseur de bibliothèque.

La CI GitHub (`.github/workflows/regie.yml`) construit l'interface, lance les tests et
construit `regie.exe` à chaque poussée ; l'exécutable est dans les artefacts de l'exécution. Pour publier une
version, pousser une étiquette :

```
git tag v1.2.3
git push origin v1.2.3
```

### Tests propres à Windows

L'ouverture d'un raccourci et l'extraction des icônes s'adressent au vrai Windows : leurs
tests (`apps_windows_test.go`) ne tournent pas dans la CI, qui teste sous Linux. Pour les
lancer sur un PC, y compris depuis WSL :

```
GOOS=windows go test -c -o regie.test.exe .
./regie.test.exe -test.run 'StartMenu|ShellOpen|IconHelpers' -test.v
```

Ils lisent le menu Démarrer du PC, extraient les quarante premières icônes et ouvrent un
fichier de commandes témoin (une fenêtre peut clignoter un instant).

### Tests de bout en bout

Les scripts de `e2e/` pilotent Chrome en émulation tactile (tablette puis téléphone)
contre le mode démo. Il faut Node 22 ou plus récent et Chrome.

```
go run . --demo --background --listen 127.0.0.1:8787 &
chrome --headless=new --remote-debugging-port=9333 about:blank &
node e2e/test.mjs "http://127.0.0.1:8787/?k=<code d'accès>"
```

Le code d'accès est dans le fichier `token` du dossier de données. `e2e/network.mjs`
teste la coupure réseau silencieuse à travers le relais `e2e/proxy.mjs` (mode d'emploi
en tête de chaque fichier). Relancer le mode démo avant chaque passage : il repart
toujours du même état.

### Fichiers

| Fichier | Rôle |
| --- | --- |
| `mixer.go` | Modèle : éditions de Voicemeeter, lecture de l'état et des niveaux, commandes |
| `hub.go` | Connexion à Voicemeeter et diffusion en direct (Server-Sent Events) |
| `config.go` | Voies masquées, scènes et boutons macro, enregistrés dans `config.json` |
| `macropages.go` | Pages du pavé de boutons, leur palette, et appui long |
| `macrofolder.go`, `macroshow.go` | Dossiers de boutons ; boutons affichés sous condition (application ouverte, scène active) |
| `macroimage.go` | Images des boutons : vérification, rangement, nettoyage |
| `nowplaying.go`, `nowplaying_windows.go` | Morceau en lecture sur le PC, lu auprès de Windows |
| `server.go` | Routes HTTP et contrôle d'accès |
| `update.go` | Vérification et installation des mises à jour depuis GitHub |
| `apps.go`, `apps_windows.go` | Applications du menu Démarrer : liste, ouverture, icône |
| `apps_store_windows.go` | Applications du Microsoft Store, que Windows liste à part |
| `media.go`, `media_windows.go` | Touches multimédia du PC |
| `controls.go` | Traitements des voies (liste fermée) et pavés d'Intellipan |
| `presets.go` | Effets préfaits : fournis, ou enregistrés depuis une voie |
| `devices.go` | Périphériques audio : liste du PC et branchement d'une voie |
| `eq.go` | Égaliseur paramétrique : lecture et réglage des six bandes d'une voie |
| `diagnostic.go` | Diagnostic : essai de chaque fonction sur le Voicemeeter et le PC, journal |
| `autostart.go` | Lancement à l'ouverture de session : son état, trace de chaque démarrage |
| `appsound.go`, `appsound_windows.go` | Volume par application : le mélangeur de volume de Windows |
| `system.go`, `system_windows.go` | Charge du processeur et de la mémoire du PC |
| `qr.go` | Générateur de QR code, vérifié contre une implémentation de référence (`testdata/`) |
| `remote_windows.go` | Appels à la DLL Voicemeeter |
| `platform_windows.go` | Lancement automatique, navigateur, boîtes de dialogue, relance |
| `tray_windows.go` | Icône de la zone de notification |
| `demo.go` | Voicemeeter simulé (mode `--demo` et tests) |
| `web/` | Interface en React et TypeScript : sources dans `web/src`, construite dans `web/dist` puis embarquée dans l'exécutable |
| `police/` | La police de l'interface : son dessin (`police.py`) et sa fabrication en fichiers `woff2` (voir `police/LISEZMOI.md`) |
| `e2e/` | Tests de bout en bout en émulation tactile |
