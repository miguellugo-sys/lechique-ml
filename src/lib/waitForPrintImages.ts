export async function waitForPrintImages(root: ParentNode, timeoutMs = 30000): Promise<void> {
  const images = Array.from(root.querySelectorAll("img"));
  await Promise.all(images.map((img) => new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timeout);
      img.removeEventListener("load", check);
      img.removeEventListener("error", fail);
    };
    const fail = () => {
      cleanup();
      reject(new Error("No se pudo cargar una imagen del reporte para imprimir."));
    };
    const check = () => {
      if (!img.complete) return;
      if (img.naturalWidth === 0) return fail();
      cleanup();
      resolve();
    };
    const timeout = setTimeout(fail, timeoutMs);
    img.loading = "eager";
    img.decoding = "sync";
    img.addEventListener("load", check);
    img.addEventListener("error", fail);
    check();
  })));
}
