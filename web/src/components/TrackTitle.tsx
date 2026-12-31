import { useEffect, useState } from "react";
import BlurText from "../bits/BlurText";
import { useCalm } from "../hooks/useCalm";

// Au changement de piste, le lecteur du PC annonce le nouveau morceau en plusieurs fois (un
// titre vide, puis le vrai). On attend que le titre tienne un instant avant de l'animer :
// une seule arrivée, sans clignotement.
const SETTLE_MS = 350;

function useSettled(value: string): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    if (value === settled) return;
    const timer = setTimeout(() => setSettled(value), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [value, settled]);
  return settled;
}

// Le titre du morceau : à chaque changement de piste, ses mots arrivent l'un après l'autre.
export function TrackTitle({ title }: { title: string }) {
  const calm = useCalm();
  const settled = useSettled(title);
  if (calm) return title;
  return <BlurText key={settled} text={settled} trigger="load" direction="bottom" delay={35} stepDuration={0.22} blur={4} distance={8} />;
}
