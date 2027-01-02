// Le jeu d'icônes de Régie, dessiné pour l'application : grille de 24, trait à bouts ronds
// et, quand il porte le sens, un élément plein. Chaque dessin est le contenu d'un <svg> ;
// `outline` est sa version en trait, quand il ne suffit pas d'en ôter les pleins.

export interface Icon {
  label: string;
  body: string;
  outline?: string;
}

export const ICONS: Record<string, Icon> = {
  "pin": { label: "Épingle", body: '<path d="M8.5 3.5h7l-1 6 3 3.5h-11l3-3.5z" fill="currentColor"/><path d="M12 13v7.5"/>' },
  "help": { label: "Aide", body: '<circle cx="12" cy="12" r="8.5"/><path d="M9.6 9.6a2.5 2.5 0 1 1 3.6 2.3c-.8.4-1.2 1-1.2 1.9"/><path d="M12 16.6v.1"/>' },
  "layers": { label: "Scènes", body: '<path d="M12 3.5 3.5 8 12 12.5 20.5 8z"/><path d="M3.5 12.5 12 17l8.5-4.5"/><path d="M3.5 17 12 21.5 20.5 17"/>' },
  "link": { label: "Lien", body: '<circle cx="5" cy="6" r="2.5"/><circle cx="19" cy="18" r="2.5"/><path d="M7.5 6H10a3 3 0 0 1 3 3v6a3 3 0 0 0 3 3h.5"/>' },
  "sidetone": { label: "Retour micro", body: '<rect x="4.5" y="2.5" width="6" height="10.5" rx="3"/><path d="M2 10.5a5.5 5.5 0 0 0 11 0M7.5 16v5"/><path d="M21.5 4v6a4 4 0 0 1-4 4h-1"/><path d="m18.5 11-2.5 3 2.5 3"/>' },
  "fader": { label: "Fader", body: '<path d="M12 2.5v6M12 15.5v6"/><rect x="6.5" y="8.5" width="11" height="7" rx="2"/><path d="M9.5 12h5"/>' },
  "meter": { label: "Vumètre", body: '<rect x="4.5" y="2.5" width="6" height="19" rx="2"/><rect x="13.5" y="2.5" width="6" height="19" rx="2"/><path d="M7.5 18v-8.5M16.5 18v-4"/>' },
  "equalizer": { label: "Égaliseur", body: '<path d="M2 13c3.5 0 4-7.5 8-7.5S15 18.5 19 18.5c1.5 0 2.3-1.5 3-3.5"/><circle cx="10" cy="5.5" r="1.8" fill="currentColor"/><circle cx="19" cy="18.5" r="1.8" fill="currentColor"/>' },
  "compressor": { label: "Compresseur", body: '<path d="M4 4v16h16"/><path d="M4 20l8-8 8-3"/>' },
  "gate": { label: "Porte de bruit", body: '<path d="M2 12h4l2-6 3 12 2.5-9 1.5 3h7"/><path d="M2 18.5h20" stroke-dasharray="1 3.2"/>' },
  "pad": { label: "Pavé de position", body: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21"/><circle cx="14.5" cy="9.5" r="2.5" fill="currentColor"/>' },
  "long-press": { label: "Appui long", body: '<circle cx="12" cy="12" r="3" fill="currentColor"/><path d="M12 3.5a8.5 8.5 0 1 1-8.5 8.5"/>' },
  "mic": { label: "Micro", body: '<rect x="9" y="2.5" width="6" height="11" rx="3" fill="currentColor"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7"/>' },
  "mic-off": { label: "Micro coupé", body: '<rect x="9" y="2.5" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7"/><path d="M4 3.5l16 16"/>' },
  "headphones": { label: "Casque", body: '<path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="2.5" y="13.5" width="5" height="7.5" rx="2" fill="currentColor"/><rect x="16.5" y="13.5" width="5" height="7.5" rx="2" fill="currentColor"/>' },
  "speaker": { label: "Enceintes", body: '<rect x="5" y="2.5" width="14" height="19" rx="3"/><circle cx="12" cy="14.5" r="3" fill="currentColor"/><path d="M12 7h.01"/>' },
  "volume": { label: "Son", body: '<path d="M3.5 9.5h3l4.5-4v13l-4.5-4h-3z" fill="currentColor"/><path d="M15 9a4.2 4.2 0 0 1 0 6M17.8 6a8.5 8.5 0 0 1 0 12"/>' },
  "volume-low": { label: "Moins fort", body: '<path d="M3.5 9.5h3l4.5-4v13l-4.5-4h-3z" fill="currentColor"/><path d="M15 9a4.2 4.2 0 0 1 0 6"/>' },
  "mute": { label: "Muet", body: '<path d="M3.5 9.5h3l4.5-4v13l-4.5-4h-3z" fill="currentColor"/><path d="M16 9.5l5 5M21 9.5l-5 5"/>' },
  "bell": { label: "Alerte", body: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z"/><circle cx="12" cy="21" r="0.8" fill="currentColor"/>' },
  "bell-off": { label: "Sans alerte", body: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z"/><path d="M10.5 21.5h3"/><path d="M4 3.5l16 16"/>' },
  "sliders": { label: "Réglages son", body: '<path d="M6 3v18M12 3v18M18 3v18"/><rect x="3.5" y="13" width="5" height="4" rx="1" fill="currentColor"/><rect x="9.5" y="6" width="5" height="4" rx="1" fill="currentColor"/><rect x="15.5" y="11" width="5" height="4" rx="1" fill="currentColor"/>', outline: '<path d="M6 3v9M6 18v3M12 3v2M12 11v10M18 3v7M18 16v5"/><rect x="3.5" y="13" width="5" height="4" rx="1"/><rect x="9.5" y="6" width="5" height="4" rx="1"/><rect x="15.5" y="11" width="5" height="4" rx="1"/>' },
  "megaphone": { label: "Annonce", body: '<path d="M3.5 9.5H8v5H3.5z" fill="currentColor"/><path d="M8 9.5l10-5v15l-10-5"/><path d="M21.5 10.5v3M6 14.5v4.5"/>' },
  "radio": { label: "Radio", body: '<rect x="3" y="8" width="18" height="12" rx="2.5"/><path d="M7 8l9-5M14.5 12.5h3M14.5 15.5h3"/><circle cx="8.5" cy="14" r="2.3" fill="currentColor"/>' },
  "music": { label: "Musique", body: '<path d="M9 17.5V5.5l10.5-2V15.5"/><circle cx="6.5" cy="17.5" r="2.5" fill="currentColor"/><circle cx="17" cy="15.5" r="2.5" fill="currentColor"/>' },
  "play": { label: "Lecture", body: '<path d="M7.5 4.5v15l11.5-7.5z" fill="currentColor"/>' },
  "pause": { label: "Pause", body: '<rect x="6" y="4.5" width="4" height="15" rx="1" fill="currentColor"/><rect x="14" y="4.5" width="4" height="15" rx="1" fill="currentColor"/>' },
  "play-pause": { label: "Lecture / pause", body: '<path d="M3 5.5v13l8.5-6.5z" fill="currentColor"/><path d="M15.5 6v12M20 6v12"/>' },
  "stop": { label: "Arrêt", body: '<rect x="5.5" y="5.5" width="13" height="13" rx="2.5" fill="currentColor"/>' },
  "skip-back": { label: "Précédent", body: '<path d="M19 5v14L8.5 12z" fill="currentColor"/><path d="M5 5v14"/>' },
  "skip-forward": { label: "Suivant", body: '<path d="M5 5v14l10.5-7z" fill="currentColor"/><path d="M19 5v14"/>' },
  "shuffle": { label: "Aléatoire", body: '<path d="M3 7h3.5c5 0 6 10 11 10h.5"/><path d="M3 17h3.5c1.6 0 2.8-1 3.8-2.5M13.7 9.5c1-1.5 2.2-2.5 3.8-2.5h.5"/><path d="M18 4.2 21.5 7 18 9.8z" fill="currentColor"/><path d="M18 14.2 21.5 17 18 19.8z" fill="currentColor"/>' },
  "repeat": { label: "Répéter", body: '<path d="M4 11V9.5A3.5 3.5 0 0 1 7.5 6H17"/><path d="M17 3.2 20.5 6 17 8.8z" fill="currentColor"/><path d="M20 13v1.5a3.5 3.5 0 0 1-3.5 3.5H7"/><path d="M7 15.2 3.5 18 7 20.8z" fill="currentColor"/>' },
  "guitar": { label: "Guitare", body: '<circle cx="8.5" cy="15.5" r="5.5"/><circle cx="8.5" cy="15.5" r="1.2" fill="currentColor"/><path d="M12.5 11.5l6-6M17 3.5l3.5 3.5"/>' },
  "piano": { label: "Clavier", body: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M9 14v5M15 14v5"/><rect x="7.5" y="5" width="3" height="8" rx="0.5" fill="currentColor"/><rect x="13.5" y="5" width="3" height="8" rx="0.5" fill="currentColor"/>' },
  "drum": { label: "Batterie", body: '<path d="M4 10v6.5c0 1.9 3.6 3.5 8 3.5s8-1.6 8-3.5V10"/><ellipse cx="12" cy="10" rx="8" ry="3.2" fill="currentColor"/><path d="M5.5 2.5l4 3.5M18.5 2.5l-4 3.5"/>' },
  "disc": { label: "Disque", body: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.3" fill="currentColor"/><path d="M12 6.5a5.5 5.5 0 0 1 5.5 5.5"/>' },
  "playlist": { label: "Liste", body: '<path d="M3.5 6h11M3.5 11h11M3.5 16h6"/><path d="M19 17V8.5l2.5 1.5"/><circle cx="16.8" cy="17.5" r="2.2" fill="currentColor"/>' },
  "gamepad": { label: "Jeu", body: '<rect x="2" y="6.5" width="20" height="11" rx="5.5"/><path d="M7.5 10v4M5.5 12h4"/><circle cx="15" cy="13.5" r="0.7" fill="currentColor"/><circle cx="18" cy="10.5" r="0.7" fill="currentColor"/>' },
  "joystick": { label: "Manette", body: '<rect x="4" y="16" width="16" height="5" rx="2"/><path d="M12 16V9.5"/><circle cx="12" cy="6.5" r="3" fill="currentColor"/>' },
  "dice": { label: "Dé", body: '<rect x="3.5" y="3.5" width="17" height="17" rx="3.5"/><circle cx="8" cy="8" r="0.7" fill="currentColor"/><circle cx="16" cy="8" r="0.7" fill="currentColor"/><circle cx="12" cy="12" r="0.7" fill="currentColor"/><circle cx="8" cy="16" r="0.7" fill="currentColor"/><circle cx="16" cy="16" r="0.7" fill="currentColor"/>' },
  "trophy": { label: "Trophée", body: '<path d="M7.5 3.5h9V9a4.5 4.5 0 0 1-9 0z" fill="currentColor"/><path d="M7.5 5.5h-3V7a3 3 0 0 0 3 3M16.5 5.5h3V7a3 3 0 0 1-3 3"/><path d="M12 13.5v7M8 20.5h8"/>' },
  "swords": { label: "Combat", body: '<path d="M4 4l12.5 12.5M20 4 7.5 16.5"/><path d="M14 19.5l5.5-5.5M4.5 14l5.5 5.5"/><circle cx="20.2" cy="20.2" r="1" fill="currentColor"/><circle cx="3.8" cy="20.2" r="1" fill="currentColor"/>' },
  "car": { label: "Course", body: '<path d="M2.5 16.5v-3a2 2 0 0 1 1.6-2l2.4-.5 2-4h6.5l3 4 2.5.6a2 2 0 0 1 1.5 1.9v3z"/><circle cx="7" cy="16.5" r="2.2" fill="currentColor"/><circle cx="17" cy="16.5" r="2.2" fill="currentColor"/>', outline: '<path d="M4.8 16.5H2.5v-3a2 2 0 0 1 1.6-2l2.4-.5 2-4h6.5l3 4 2.5.6a2 2 0 0 1 1.5 1.9v3h-2.3M9.2 16.5h5.6"/><circle cx="7" cy="16.5" r="2.2"/><circle cx="17" cy="16.5" r="2.2"/>' },
  "chat": { label: "Message", body: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H11.5l-5 4.5V16A2.5 2.5 0 0 1 4 13.5z"/><circle cx="8.5" cy="9.5" r="0.6" fill="currentColor"/><circle cx="12" cy="9.5" r="0.6" fill="currentColor"/><circle cx="15.5" cy="9.5" r="0.6" fill="currentColor"/>' },
  "phone": { label: "Appel", body: '<path d="M6 7c0 6.5 4.5 11 11 11"/><rect x="3" y="3" width="5.5" height="6.5" rx="2" fill="currentColor"/><rect x="14.5" y="15.5" width="6.5" height="5.5" rx="2" fill="currentColor"/>', outline: '<path d="M6 10.5c.8 4.3 3.2 6.7 7.5 7.5"/><rect x="3" y="3" width="5.5" height="6.5" rx="2"/><rect x="14.5" y="15.5" width="6.5" height="5.5" rx="2"/>' },
  "video": { label: "Vidéo", body: '<rect x="2.5" y="6" width="13" height="12" rx="2.5"/><path d="M15.5 11l6-3.5v9l-6-3.5z" fill="currentColor"/>' },
  "users": { label: "Groupe", body: '<circle cx="9" cy="8" r="3.2" fill="currentColor"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 5.2a3 3 0 0 1 0 5.6M18.5 14.5a5.5 5.5 0 0 1 3 5"/>' },
  "headset": { label: "Micro-casque", body: '<path d="M4 14v-2a8 8 0 0 1 16 0v2"/><rect x="2.5" y="12.5" width="5" height="6.5" rx="2" fill="currentColor"/><rect x="16.5" y="12.5" width="5" height="6.5" rx="2" fill="currentColor"/><path d="M19 19c0 1.7-1.3 2.5-3 2.5h-2.5"/>' },
  "ghost": { label: "Fantôme", body: '<path d="M5 21V10.5a7 7 0 0 1 14 0V21l-2.3-2-2.3 2-2.4-2-2.3 2-2.4-2z"/><circle cx="9.5" cy="10.5" r="0.9" fill="currentColor"/><circle cx="14.5" cy="10.5" r="0.9" fill="currentColor"/>' },
  "monitor": { label: "Écran", body: '<rect x="2.5" y="3.5" width="19" height="13" rx="2.5"/><path d="M12 16.5v4"/><rect x="7.5" y="19.5" width="9" height="1.5" rx="0.75" fill="currentColor"/>' },
  "laptop": { label: "Portable", body: '<rect x="4.5" y="4.5" width="15" height="10.5" rx="2"/><path d="M2.5 18.5h19v.5a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 19z" fill="currentColor"/>' },
  "keyboard": { label: "Clavier", body: '<rect x="2" y="6" width="20" height="12" rx="2.5"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01"/><rect x="7.5" y="13.2" width="9" height="1.6" rx="0.8" fill="currentColor"/>' },
  "mouse": { label: "Souris", body: '<rect x="6" y="2.5" width="12" height="19" rx="6"/><rect x="11.2" y="6.5" width="1.6" height="4" rx="0.8" fill="currentColor"/>' },
  "globe": { label: "Web", body: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c-3.5 3.5-3.5 14.5 0 18M12 3c3.5 3.5 3.5 14.5 0 18"/>' },
  "folder": { label: "Dossier", body: '<path d="M3 7a2 2 0 0 1 2-2h4l2.5 2.5H19a2 2 0 0 1 2 2V17.5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M3 7a2 2 0 0 1 2-2h4l2.5 2.5H3z" fill="currentColor"/>' },
  "camera": { label: "Photo", body: '<path d="M3 9a2 2 0 0 1 2-2h2.5L9 4.5h6L16.5 7H19a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><circle cx="12" cy="13.5" r="3" fill="currentColor"/>' },
  "movie": { label: "Film", body: '<rect x="3" y="10.5" width="18" height="10" rx="2"/><path d="M3.3 6.8 19.5 3.3l.7 3.2L4 10z" fill="currentColor"/>' },
  "tv": { label: "Télé", body: '<rect x="2.5" y="7" width="19" height="13" rx="2.5"/><path d="M8 2.5l4 4.5 4-4.5"/><circle cx="17.5" cy="16.5" r="0.7" fill="currentColor"/>' },
  "lock": { label: "Verrou", body: '<rect x="4.5" y="10.5" width="15" height="11" rx="2.5" fill="currentColor"/><path d="M8 10.5V7a4 4 0 0 1 8 0v3.5"/>' },
  "power": { label: "Marche", body: '<path d="M7 6.3a8 8 0 1 0 10 0"/><path d="M12 2.5v8"/>' },
  "settings": { label: "Réglages", body: '<path d="M10.24 5.43L10.71 2.79L13.29 2.79L13.76 5.43L15.40 6.11L17.60 4.57L19.43 6.40L17.89 8.60L18.57 10.24L21.21 10.71L21.21 13.29L18.57 13.76L17.89 15.40L19.43 17.60L17.60 19.43L15.40 17.89L13.76 18.57L13.29 21.21L10.71 21.21L10.24 18.57L8.60 17.89L6.40 19.43L4.57 17.60L6.11 15.40L5.43 13.76L2.79 13.29L2.79 10.71L5.43 10.24L6.11 8.60L4.57 6.40L6.40 4.57L8.60 6.11z"/><circle cx="12" cy="12" r="2.2" fill="currentColor"/>' },
  "star": { label: "Favori", body: '<path d="M12 3l2.7 5.6 6.1.8-4.5 4.3 1.1 6.1L12 16.9l-5.4 2.9 1.1-6.1L3.2 9.4l6.1-.8z" fill="currentColor"/>' },
  "heart": { label: "Cœur", body: '<path d="M12 20.5l-7.5-7.3a4.8 4.8 0 0 1 6.8-6.8l.7.7.7-.7a4.8 4.8 0 0 1 6.8 6.8z" fill="currentColor"/>' },
  "zap": { label: "Éclair", body: '<path d="M13.5 2.5 5 13.5h6l-1 8 8.5-11h-6z" fill="currentColor"/>' },
  "flame": { label: "Flamme", body: '<path d="M12 2.5c1 3.5 6 6 6 11.5a6 6 0 0 1-12 0c0-2.5 1.3-4.2 2.5-5.2.3 1.5 1 2.5 2 3 0-3.5.5-6.3 1.5-9.3z"/><path d="M12 18.5a2 2 0 0 1-2-2c0-1.3 2-3 2-3s2 1.7 2 3a2 2 0 0 1-2 2z" fill="currentColor"/>' },
  "check": { label: "Oui", body: '<path d="M4.5 12.5l5 5L19.5 7"/>' },
  "x": { label: "Non", body: '<path d="M6 6l12 12M18 6 6 18"/>' },
  "alert": { label: "Attention", body: '<path d="M12 3.5 21.5 20h-19z"/><path d="M12 10v4.5"/><circle cx="12" cy="17.3" r="0.6" fill="currentColor"/>' },
  "alarm": { label: "Réveil", body: '<circle cx="12" cy="13" r="7.5"/><path d="M12 13V9M12 13l2.5 2M4.5 4 2.5 6M19.5 4l2 2"/><circle cx="12" cy="13" r="1" fill="currentColor"/>' },
  "timer": { label: "Minuteur", body: '<circle cx="12" cy="13.5" r="7.5"/><path d="M12 13.5V9.5M9.5 2.5h5"/><circle cx="12" cy="13.5" r="1" fill="currentColor"/>' },
  "house": { label: "Maison", body: '<path d="M3.5 11.5 12 4l8.5 7.5v9h-17z"/><rect x="10" y="14.5" width="4" height="6" rx="0.5" fill="currentColor"/>' },
  "coffee": { label: "Pause café", body: '<path d="M4 9.5h13V14a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z" fill="currentColor"/><path d="M17 11h1.5a2.5 2.5 0 0 1 0 5H17M8 3v3M12.5 3v3"/>' },
  "bulb": { label: "Ampoule", body: '<path d="M8.6 14.6a6 6 0 1 1 6.8 0c-.6.5-.9 1.1-.9 1.9v.5h-5v-.5c0-.8-.3-1.4-.9-1.9z" fill="currentColor"/><path d="M9.5 20h5M10.8 22.5h2.4"/>' },
  "lamp": { label: "Lampe", body: '<path d="M8.5 3.5h7l3.5 8.5H5z" fill="currentColor"/><path d="M12 12v8M8 20.5h8"/>' },
  "sun": { label: "Luminosité", body: '<circle cx="12" cy="12" r="4" fill="currentColor"/><path d="M12 2.5V5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8"/>' },
  "moon": { label: "Nuit", body: '<path d="M20 14.5A8.5 8.5 0 1 1 9.5 4 6.8 6.8 0 0 0 20 14.5z" fill="currentColor"/>' },
  "grid": { label: "Pavé de boutons", body: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.8" fill="currentColor"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.8"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.8"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.8"/>' },
  "search": { label: "Chercher", body: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>' },
  "title": { label: "Titre", body: '<path d="M5 7V5h14v2"/><path d="M12 5v14"/><path d="M9.5 19h5"/>' },
  "copy": { label: "Dupliquer", body: '<rect x="8.5" y="8.5" width="11.5" height="11.5" rx="2.5"/><path d="M15.5 8.5V6.5A2.5 2.5 0 0 0 13 4H6.5A2.5 2.5 0 0 0 4 6.5V13a2.5 2.5 0 0 0 2.5 2.5h2"/>' },
  "trash": { label: "Supprimer", body: '<path d="M4.5 7h15"/><path d="M9.5 7V5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v2"/><path d="M6.5 7l.8 11a2 2 0 0 0 2 1.9h5.4a2 2 0 0 0 2-1.9l.8-11"/><path d="M10.2 11v5M13.8 11v5"/>' },
  "plus": { label: "Plus", body: '<path d="M12 5v14M5 12h14"/>' },
  "chevron-down": { label: "Déplier", body: '<path d="M6 9.5l6 6 6-6"/>' },
  "chevron-up": { label: "Replier", body: '<path d="M6 14.5l6-6 6 6"/>' },
  "chevron-left": { label: "Retour", body: '<path d="M14.5 6l-6 6 6 6"/>' },
  "brush": { label: "Apparence", body: '<path d="M14.5 4.5l5 5-8.5 8.5H6v-5z"/><path d="M12.5 6.5l5 5"/><path d="M6 18c0 1.7-1.3 3-3 3"/>' },
  "book": { label: "Bibliothèque", body: '<path d="M5 5.5A2.5 2.5 0 0 1 7.5 3H19v15H7.5A2.5 2.5 0 0 0 5 20.5z"/><path d="M5 20.5A2.5 2.5 0 0 0 7.5 21H19v-3"/><path d="M9 7.5h6"/>' },
  "image": { label: "Image", body: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M3.5 17l5-5 4 4 3-3 5 5"/><circle cx="15.5" cy="9" r="1.5" fill="currentColor"/>' },
};

// Les icônes proposées dans le sélecteur, par thème. Celles de l'interface (recherche, image,
// formulaire de bouton) n'y figurent pas.
export const ICON_THEMES: readonly (readonly [caption: string, names: readonly string[]])[] = [
  ["Régie", ["link", "sidetone", "fader", "meter", "equalizer", "compressor", "gate", "pad", "long-press"]],
  ["Son", ["mic", "mic-off", "headphones", "speaker", "volume", "volume-low", "mute", "bell", "bell-off", "sliders", "megaphone", "radio"]],
  ["Musique", ["music", "play", "pause", "play-pause", "stop", "skip-back", "skip-forward", "shuffle", "repeat", "guitar", "piano", "drum", "disc", "playlist"]],
  ["Jeu et discussion", ["gamepad", "joystick", "dice", "trophy", "swords", "car", "chat", "phone", "video", "users", "headset", "ghost"]],
  ["PC et écran", ["monitor", "laptop", "keyboard", "mouse", "globe", "folder", "camera", "movie", "tv", "lock", "power", "settings"]],
  ["Divers", ["star", "heart", "zap", "flame", "check", "x", "alert", "alarm", "timer", "house", "coffee", "moon", "bulb", "lamp", "sun"]],
];

const NAME_PREFIX = "icon:";   // la même écriture que sur le PC (config.go)

// Le dessin d'une icône, par son nom ; rien pour un nom que cette version ne connaît pas.
export const findIcon = (name: string): Icon | undefined => (Object.hasOwn(ICONS, name) ? ICONS[name] : undefined);
// Une icône de Régie s'enregistre « icon:mic » ; tout autre texte est un émoji.
export const iconName = (value: string | undefined) => (value?.startsWith(NAME_PREFIX) ? value.slice(NAME_PREFIX.length) : "");
export const iconValue = (name: string) => `${NAME_PREFIX}${name}`;
// Y a-t-il quelque chose à dessiner ? Un nom inconnu ne donne rien.
export function isDrawable(value: string | undefined): value is string {
  const name = iconName(value);
  return name ? findIcon(name) !== undefined : Boolean(value);
}
// Ce qu'on dit d'une icône enregistrée : son nom en clair, ou l'émoji lui-même.
export const iconCaption = (value: string) => findIcon(iconName(value))?.label ?? (iconName(value) ? "Icône inconnue" : value);
