import type { Channel } from "../types";
import { displayName } from "../lib/format";
import { findIcon, iconName } from "../lib/icons";

const FILL = ' fill="currentColor"';

interface GlyphProps {
  name: string;
  outline?: boolean;   // en trait seulement : l'allure d'un bouton éteint
}

// Une icône de Régie, à la taille du texte qui l'entoure.
export function Glyph({ name, outline }: GlyphProps) {
  const icon = findIcon(name);
  if (!icon) return null;
  const body = outline ? icon.outline ?? icon.body.replaceAll(FILL, "") : icon.body;
  // Le dessin vient du code de l'application, jamais d'une saisie.
  return <svg className="glyph" viewBox="0 0 24 24" aria-hidden="true" data-icon={name} data-outline={outline || undefined} dangerouslySetInnerHTML={{ __html: body }} />;
}

// Une icône telle qu'elle est enregistrée : icône de Régie, ou émoji.
export function IconMark({ value, outline }: { value: string | undefined; outline?: boolean }) {
  const name = iconName(value);
  return name ? <Glyph name={name} outline={outline} /> : <>{value}</>;
}

// Le nom d'une voie, précédé de son icône de Régie. Un émoji fait déjà partie du nom.
export function ChannelName({ channel }: { channel: Channel }) {
  const name = iconName(channel.icon);
  return (
    <>
      {name && <span className="channel-icon"><Glyph name={name} /></span>}
      {displayName(channel)}
    </>
  );
}
