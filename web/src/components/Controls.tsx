import type { ReactNode } from "react";
import RubberSegment from "../bits/RubberSegment";
import SquishSwitch from "../bits/SquishSwitch";
import { useCalm } from "../hooks/useCalm";

// Interrupteur et sélecteur de Régie, animés par React Bits : mêmes tailles et mêmes
// couleurs qu'avant, le mouvement en plus. Animations éteintes, ils changent d'état d'un coup.

const SWITCH_WIDTH = 46;
const SWITCH_HEIGHT = 28;

interface ToggleProps {
  id: string;
  label: string;      // nom lu par un lecteur d'écran
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}

export function Toggle({ id, label, checked, disabled, onChange }: ToggleProps) {
  const calm = useCalm();
  return (
    <SquishSwitch
      id={id}
      ariaLabel={label}
      checked={checked}
      disabled={disabled}
      onChange={onChange}
      calm={calm}
      width={SWITCH_WIDTH}
      height={SWITCH_HEIGHT}
      radius={SWITCH_HEIGHT / 2}
      hoverScale={1}
      trackColor="var(--control)"
      trackOnColor="var(--accent)"
      thumbColor="var(--muted)"
      thumbOnColor="#fff"
    />
  );
}

interface SwitchLineProps extends Omit<ToggleProps, "label"> {
  title: string;
  detail: ReactNode;
}

// Un réglage qu'on allume ou qu'on éteint, avec ce qu'il change en une ligne.
export function SwitchLine({ title, detail, ...toggle }: SwitchLineProps) {
  return (
    <label className="editor-line switch-line">
      <span className="editor-line-text"><b>{title}</b><small>{detail}</small></span>
      <Toggle label={title} {...toggle} />
    </label>
  );
}

interface SegmentedProps<T extends string> {
  id: string;
  label: string;
  value: T;
  options: readonly (readonly [value: T, caption: string])[];
  onChange: (value: T) => void;
  accent?: boolean;   // l'option choisie prend la couleur d'accent (tiroir du pavé)
}

const PLAIN = { trackColor: "var(--bg)", thumbColor: "var(--control)", textColor: "var(--muted)", activeTextColor: "var(--text)" };
const ACCENT = { trackColor: "var(--control)", thumbColor: "var(--accent)", textColor: "var(--muted)", activeTextColor: "#fff" };

// Quelques choix courts, tous visibles : une bande de boutons plutôt qu'une liste déroulante.
export function Segmented<T extends string>({ id, label, value, options, onChange, accent }: SegmentedProps<T>) {
  const calm = useCalm();
  return (
    <RubberSegment
      id={id}
      aria-label={label}
      value={value}
      items={options.map(([key, caption]) => ({ value: key, label: caption }))}
      onChange={next => onChange(next as T)}
      calm={calm}
      radius={12}
      inset={4}
      {...(accent ? ACCENT : PLAIN)}
    />
  );
}
