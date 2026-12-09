import assert from "node:assert/strict";
import test from "node:test";
import { compressEvidenceImage } from "../src/lib/imageCompression.ts";

test("compresses portrait photos to JPEG, scaling again when necessary", async () => {
  const originalImage = globalThis.Image;
  const originalDocument = globalThis.document;
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  const sizes = [];
  let revoked = false;
  try {
    URL.createObjectURL = () => "blob:test";
    URL.revokeObjectURL = () => { revoked = true; };
    globalThis.Image = class {
      naturalWidth = 1000;
      naturalHeight = 2000;
      set src(value) { if (value) queueMicrotask(() => this.onload()); }
    };
    const canvas = {
      width: 0, height: 0,
      getContext: () => ({ fillRect() {}, drawImage() {} }),
      toBlob(callback, type, quality) {
        sizes.push([this.width, this.height, type, quality]);
        callback(new Blob([new Uint8Array(sizes.length === 1 ? 400 * 1024 : 300 * 1024)], { type }));
      },
    };
    globalThis.document = { createElement: () => canvas };
    const output = await compressEvidenceImage(new File(["x"], "foto.png", { type: "image/png" }));
    assert.deepEqual(sizes[0], [700, 1400, "image/jpeg", 0.78]);
    assert.ok(sizes[1][1] < 1400);
    assert.equal(output.type, "image/jpeg");
    assert.equal(output.name, "foto.jpg");
    assert.ok(output.size <= 350 * 1024);
    assert.equal(revoked, true);
  } finally {
    globalThis.Image = originalImage;
    globalThis.document = originalDocument;
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
  }
});

test("rejects images that cannot be decoded instead of uploading originals", async () => {
  const originalImage = globalThis.Image;
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  let revoked = false;
  try {
    URL.createObjectURL = () => "blob:test";
    URL.revokeObjectURL = () => { revoked = true; };
    globalThis.Image = class {
      set src(value) { if (value) queueMicrotask(() => this.onerror()); }
    };
    await assert.rejects(compressEvidenceImage(new File(["x"], "bad.jpg", { type: "image/jpeg" })), /no se pudo abrir/);
    assert.equal(revoked, true);
  } finally {
    globalThis.Image = originalImage;
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
  }
});
