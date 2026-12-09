import { test } from "node:test";
import assert from "node:assert/strict";
import { GEMINI_FALLBACK_MODELS, GeminiClientError, generateWarehouseWithRetry, retryWarehouseGemini } from "../src/lib/geminiClient.ts";

test("reintenta 500, 429 y 503 con pausas progresivas y usa respaldo tras saturación", async () => {
  const calls = [];
  const waits = [];
  const statuses = [500, 429, 503];
  const result = await retryWarehouseGemini(async (model) => {
    calls.push(model);
    if (statuses.length) throw { status: statuses.shift(), message: "Temporal" };
    return "correcto";
  }, async (ms) => { waits.push(ms); });
  assert.equal(result, "correcto");
  assert.deepEqual(waits, [1200, 2500]);
  assert.deepEqual(calls, [GEMINI_FALLBACK_MODELS[0], GEMINI_FALLBACK_MODELS[0], GEMINI_FALLBACK_MODELS[0], "gemini-2.5-flash-lite"]);
});

test("deja de reintentar al recuperar el modelo principal", async () => {
  const calls = [];
  const waits = [];
  const result = await retryWarehouseGemini(async (model) => {
    calls.push(model);
    if (calls.length < 3) throw { status: 503, message: "UNAVAILABLE" };
    return "correcto";
  }, async (ms) => { waits.push(ms); });
  assert.equal(result, "correcto");
  assert.equal(calls.length, 3);
  assert.deepEqual(waits, [1200, 2500]);
});

test("conserva el cambio de modelo por 404 y reintenta el siguiente", async () => {
  const calls = [];
  const waits = [];
  const result = await retryWarehouseGemini(async (model) => {
    calls.push(model);
    if (model === GEMINI_FALLBACK_MODELS[0]) throw { status: 404, message: "not found" };
    if (calls.length === 2) throw { status: 503, message: "UNAVAILABLE" };
    return "correcto";
  }, async (ms) => { waits.push(ms); });
  assert.equal(result, "correcto");
  assert.deepEqual(calls, [GEMINI_FALLBACK_MODELS[0], GEMINI_FALLBACK_MODELS[1], GEMINI_FALLBACK_MODELS[1]]);
  assert.deepEqual(waits, [1200]);
});

test("no oculta fallos permanentes ni usa respaldo para una cuota agotada", async () => {
  const calls = [];
  const waits = [];
  await assert.rejects(() => retryWarehouseGemini(async (model) => {
    calls.push(model);
    throw { status: 429, message: "quota" };
  }, async (ms) => { waits.push(ms); }), (error) => error instanceof GeminiClientError && error.status === 429);
  assert.equal(calls.length, 3);
  assert.deepEqual(waits, [1200, 2500]);
  let permanentCalls = 0;
  await assert.rejects(() => retryWarehouseGemini(async () => {
    permanentCalls++;
    throw { status: 403, message: "API key not found" };
  }, async () => assert.fail("no debe esperar")), (error) => error instanceof GeminiClientError && error.status === 403);
  assert.equal(permanentCalls, 1);
});

test("informa el error si falla el modelo de respaldo", async () => {
  let calls = 0;
  await assert.rejects(() => retryWarehouseGemini(async () => {
    calls++;
    throw { status: calls === 4 ? 429 : 503, message: "error" };
  }, async () => {}), (error) => error instanceof GeminiClientError && error.status === 429);
  assert.equal(calls, 4);
});

test("el SDK envía solo tres solicitudes principales y una de respaldo con el mismo contenido", async () => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.GEMINI_API_KEY;
  const calls = [];
  process.env.GEMINI_API_KEY = "test-key";
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), body: JSON.parse(options.body) });
    if (calls.length <= 3) {
      return Response.json({ error: { code: 503, status: "UNAVAILABLE", message: "overloaded" } }, { status: 503 });
    }
    return Response.json({ candidates: [{ content: { role: "model", parts: [{ text: "ok" }] } }] });
  };
  try {
    const response = await generateWarehouseWithRetry({
      contents: [{ inlineData: { mimeType: "image/jpeg", data: "AQID" } }, "Prueba"],
      config: { responseMimeType: "application/json" },
    });
    assert.equal(response.text, "ok");
    assert.equal(calls.length, 4);
    assert.match(calls[3].url, /gemini-2\.5-flash-lite/);
    for (const call of calls) assert.deepEqual(call.body, calls[0].body);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalKey;
  }
});
