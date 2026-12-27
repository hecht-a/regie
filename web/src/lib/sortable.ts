import { KeyboardSensor, PointerActivationConstraints, PointerSensor } from "@dnd-kit/dom";

// Capteurs communs aux listes réordonnables (voies, lignes de boutons macro). Le glissé
// démarre dès que le doigt bouge : il part d'un mode ou d'une poignée déjà explicites.
// Dans la console, le nom d'une voie sert de poignée sans mode à ouvrir : le doigt doit
// glisser franchement, un appui ou un appui long n'y déplacent rien.
export const nameDragSensors = [
  PointerSensor.configure({ activationConstraints: [new PointerActivationConstraints.Distance({ value: 10 })] }),
  KeyboardSensor,
];

export const dragSensors = [
  PointerSensor.configure({ activationConstraints: [new PointerActivationConstraints.Distance({ value: 4 })] }),
  KeyboardSensor,
];
