import Counter from "../bits/Counter";
import { useCalm } from "../hooks/useCalm";
import { formatGain, formatNumber } from "../lib/format";

const ROLL_SECONDS = 0.4;

interface Props {
  gain: number;
  className: string;
  still?: boolean;   // le fader est sous le doigt : les chiffres suivent sans délai
}

// Le gain d'une voie, en chiffres. Quand il change sans qu'on le tienne (une scène, un
// bouton, un autre appareil), les chiffres roulent jusqu'à leur nouvelle valeur.
export function GainReadout({ gain, className, still }: Props) {
  const calm = useCalm();
  const sign = gain > 0 ? "+" : gain < 0 ? "−" : "";
  return (
    <output className={className} aria-label={formatGain(gain)}>
      {calm || still
        ? formatNumber(gain)
        : <Counter value={Math.abs(gain)} decimals={1} locale="fr-FR" prefix={sign} duration={ROLL_SECONDS} bounce={0} stagger={0} motionBlur={false} intro={false} fontSize="inherit" />}
      <small> dB</small>
    </output>
  );
}
