export async function compressEvidenceImage(file: File): Promise<File> {
  if (!file.type.startsWith("image/") || file.type === "image/svg+xml") {
    throw new Error(`${file.name}: selecciona una fotografía compatible.`);
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error(`${file.name}: no se pudo abrir la fotografía.`));
      image.src = objectUrl;
    });
    if (!img.naturalWidth || !img.naturalHeight) {
      throw new Error(`${file.name}: la fotografía no tiene dimensiones válidas.`);
    }

    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("No se pudo preparar la compresión de la fotografía.");

    let scale = Math.min(1, 1400 / Math.max(img.naturalWidth, img.naturalHeight));
    while (true) {
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((result) => {
          if (!result || result.type !== "image/jpeg") {
            reject(new Error(`${file.name}: no se pudo convertir a JPEG.`));
          } else {
            resolve(result);
          }
        }, "image/jpeg", 0.78);
      });
      if (blob.size <= 350 * 1024) {
        const baseName = file.name.replace(/\.[a-z0-9]+$/i, "");
        return new File([blob], `${baseName}.jpg`, {
          type: "image/jpeg",
          lastModified: Date.now(),
        });
      }
      if (canvas.width === 1 && canvas.height === 1) {
        throw new Error(`${file.name}: no se pudo reducir el tamaño de la fotografía.`);
      }
      scale *= Math.min(0.85, Math.sqrt((350 * 1024) / blob.size) * 0.9);
    }
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
