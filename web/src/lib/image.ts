// Image d'un bouton. La tablette la réduit elle-même avant de l'envoyer : le PC reçoit une
// petite image PNG, sans les informations que porte une photo (lieu, date, appareil).

const IMAGE_SIDE = 256;   // côté maximal de l'image envoyée, en pixels

export const macroImageUrl = (id: string) => `/api/macros/image?id=${encodeURIComponent(id)}`;

function loadImage(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const picture = new Image();
    picture.onload = () => {
      URL.revokeObjectURL(url);
      resolve(picture);
    };
    picture.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Ce fichier n'est pas une image lisible"));
    };
    picture.src = url;
  });
}

// Réduit une image choisie sur l'appareil et l'envoie au PC ; rend son empreinte.
export async function uploadMacroImage(file: Blob): Promise<string> {
  const picture = await loadImage(file);
  const scale = Math.min(1, IMAGE_SIDE / Math.max(picture.naturalWidth, picture.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(picture.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(picture.naturalHeight * scale));
  canvas.getContext("2d")?.drawImage(picture, 0, 0, canvas.width, canvas.height);
  const reduced = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"));
  if (!reduced) throw new Error("Cette image n'a pas pu être préparée");
  const response = await fetch("/api/macros/image", { method: "POST", headers: { "Content-Type": "image/png" }, body: reduced });
  if (!response.ok) throw new Error(await response.text());
  return ((await response.json()) as { id: string }).id;
}
