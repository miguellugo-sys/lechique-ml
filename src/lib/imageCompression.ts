/**
 * Redimensiona y comprime imágenes grandes (> 1600px de ancho) en el navegador
 * manteniendo buena nitidez y acelerando subidas múltiples a Supabase Storage.
 */
export async function compressEvidenceImage(
  file: File,
  maxWidth = 1600,
  quality = 0.82
): Promise<File> {
  if (
    typeof window === "undefined" ||
    !file.type.startsWith("image/") ||
    file.type === "image/svg+xml"
  ) {
    return file;
  }

  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();

    img.onload = () => {
      try {
        const { naturalWidth, naturalHeight } = img;
        if (!naturalWidth || !naturalHeight) {
          URL.revokeObjectURL(objectUrl);
          resolve(file);
          return;
        }

        const needsResize = naturalWidth > maxWidth;
        const targetWidth = needsResize ? maxWidth : naturalWidth;
        const targetHeight = needsResize
          ? Math.round((naturalHeight * maxWidth) / naturalWidth)
          : naturalHeight;

        // Si ya es pequeña en dimensiones y peso (< 450 KB), no recomprimir
        if (!needsResize && file.size <= 450 * 1024) {
          URL.revokeObjectURL(objectUrl);
          resolve(file);
          return;
        }

        const canvas = document.createElement("canvas");
        canvas.width = targetWidth;
        canvas.height = targetHeight;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          URL.revokeObjectURL(objectUrl);
          resolve(file);
          return;
        }

        ctx.drawImage(img, 0, 0, targetWidth, targetHeight);
        canvas.toBlob(
          (blob) => {
            URL.revokeObjectURL(objectUrl);
            if (!blob || (!needsResize && blob.size >= file.size)) {
              resolve(file);
              return;
            }
            const baseName = file.name.replace(/\.[a-z0-9]+$/i, "");
            resolve(
              new File([blob], `${baseName}.jpg`, {
                type: "image/jpeg",
                lastModified: Date.now(),
              })
            );
          },
          "image/jpeg",
          quality
        );
      } catch {
        URL.revokeObjectURL(objectUrl);
        resolve(file);
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(file);
    };

    img.src = objectUrl;
  });
}
