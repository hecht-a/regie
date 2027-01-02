// Réglages retenus par appareil. Le stockage peut être indisponible (navigation privée) :
// la valeur n'est alors simplement pas retenue d'une ouverture à l'autre.

export const STORAGE_KEYS = {
  locked: "regie-locked",
  macrosWidth: "regie-macros-width",
  welcomeDismissed: "regie-welcome-dismissed",
  padView: "regie-pad-view",
  iconStroke: "regie-icon-stroke",
  padStyle: "regie-pad-style",
  padShape: "regie-pad-shape",
  layoutLock: "regie-layout-lock",
  pinned: "regie-pinned",
  restDelay: "regie-rest-delay",
  theme: "regie-theme",
  skin: "regie-skin",
  font: "regie-font",
  shortcuts: "regie-shortcuts",
  shortcutCount: "regie-shortcut-count",
  stripPlayer: "regie-strip-player",
  restExit: "regie-rest-exit",
  consoleMacros: "regie-console-macros",
  openFolders: "regie-open-folders",
  animations: "regie-animations",
  restAurora: "regie-rest-aurora",
  awake: "regie-awake",
} as const;

type StorageKey = (typeof STORAGE_KEYS)[keyof typeof STORAGE_KEYS];

export function readStored(key: StorageKey): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function store(key: StorageKey, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Stockage indisponible : la valeur ne survivra pas au rechargement.
  }
}

export const readFlag = (key: StorageKey) => readStored(key) === "1";
// Un réglage allumé d'origine : seul un refus retenu l'éteint.
export const readFlagOn = (key: StorageKey) => readStored(key) !== "0";
export const storeFlag = (key: StorageKey, value: boolean) => store(key, value ? "1" : "0");
