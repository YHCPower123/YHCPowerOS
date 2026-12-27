/** What a picture of a QR code says. It is read in the browser, so the picture never leaves this computer. */
export async function qrText(file: File): Promise<string | null> {
  const [{ default: read }, picture] = await Promise.all([import('jsqr'), createImageBitmap(file)]);
  try {
    // Big photos are read smaller; a code that is lost that way is tried again as it is.
    for (const scale of new Set([Math.min(1, 1200 / Math.max(picture.width, picture.height)), 1])) {
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(picture.width * scale); canvas.height = Math.round(picture.height * scale);
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(picture, 0, 0, canvas.width, canvas.height);
      const { data, width, height } = context.getImageData(0, 0, canvas.width, canvas.height);
      const found = read(data, width, height)?.data.trim();
      if (found) return found;
    }
    return null;
  } finally { picture.close(); }
}
