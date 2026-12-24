import { KeyboardSensor, PointerActivationConstraints, PointerSensor } from "@dnd-kit/dom";

// Capteurs communs aux listes réordonnables (voies, lignes de boutons macro). Le glissé
// démarre dès que le doigt bouge : il part d'un mode ou d'une poignée déjà explicites.
export const dragSensors = [
  PointerSensor.configure({ activationConstraints: [new PointerActivationConstraints.Distance({ value: 4 })] }),
  KeyboardSensor,
];
