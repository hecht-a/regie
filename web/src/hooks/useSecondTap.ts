import { useCallback, useEffect, useRef, useState } from "react";

const ARMED_MS = 3000;   // délai pour confirmer une action à deux appuis

// Action à deux appuis : le premier arme le bouton (qui pose alors sa question), le
// second, dans les trois secondes, agit. `press` rend vrai quand l'action est confirmée.
export function useSecondTap(): [armed: boolean, press: () => boolean] {
  const [armed, setArmed] = useState(false);
  const armedNow = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const arm = useCallback((value: boolean) => {
    armedNow.current = value;
    setArmed(value);
  }, []);

  useEffect(() => () => clearTimeout(timer.current), []);

  const press = useCallback(() => {
    clearTimeout(timer.current);
    if (armedNow.current) {
      arm(false);
      return true;
    }
    arm(true);
    timer.current = setTimeout(() => arm(false), ARMED_MS);
    return false;
  }, [arm]);

  return [armed, press];
}
