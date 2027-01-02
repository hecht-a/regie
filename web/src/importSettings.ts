import { importTransferred } from "./lib/transfer";

// Chargé en tout premier par main.tsx : les réglages apportés par le lien de passage en
// connexion sécurisée doivent être rangés avant que l'appli ne lise ceux de l'appareil.
importTransferred();
