import BlurText from "../bits/BlurText";
import { useCalm } from "../hooks/useCalm";

// Le titre du morceau : à chaque changement de piste, ses mots arrivent l'un après l'autre.
export function TrackTitle({ title }: { title: string }) {
  const calm = useCalm();
  if (calm) return title;
  return <BlurText key={title} text={title} trigger="load" direction="bottom" delay={50} stepDuration={0.28} blur={6} distance={12} />;
}
