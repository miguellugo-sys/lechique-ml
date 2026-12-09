import assert from "node:assert/strict";
import test from "node:test";
import { waitForPrintImages } from "../src/lib/waitForPrintImages.ts";

class ImageMock extends EventTarget {
  complete = false;
  naturalWidth = 0;
}

test("waits for every image and requests eager synchronous decoding", async () => {
  const loaded = new ImageMock();
  loaded.complete = true;
  loaded.naturalWidth = 20;
  const pending = new ImageMock();
  let finished = false;
  const promise = waitForPrintImages({ querySelectorAll: () => [loaded, pending] }).then(() => { finished = true; });
  await Promise.resolve();
  assert.equal(finished, false);
  assert.equal(pending.loading, "eager");
  assert.equal(pending.decoding, "sync");
  pending.complete = true;
  pending.naturalWidth = 30;
  pending.dispatchEvent(new Event("load"));
  await promise;
  assert.equal(finished, true);
});

test("rejects broken and stalled images instead of printing blanks", async () => {
  const broken = new ImageMock();
  broken.complete = true;
  await assert.rejects(waitForPrintImages({ querySelectorAll: () => [broken] }), /No se pudo cargar/);
  await assert.rejects(waitForPrintImages({ querySelectorAll: () => [new ImageMock()] }, 5), /No se pudo cargar/);
});
