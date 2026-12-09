import { GoogleGenAI } from "@google/genai";

export const GEMINI_FALLBACK_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.5-flash",
  "gemini-3.1-flash-lite",
] as const;

export const FRIENDLY_AI_SATURATED_MESSAGE =
  "Servidores de Gemini saturados temporalmente (503). Intenta de nuevo en unos segundos.";

export class GeminiClientError extends Error {
  status: number;

  constructor(message: string, status = 503) {
    super(message);
    this.name = "GeminiClientError";
    this.status = status;
  }
}

type GenerateContentParams = Parameters<GoogleGenAI["models"]["generateContent"]>[0];
export type GenerateFallbackRequest = Omit<GenerateContentParams, "model"> & {
  models?: readonly string[];
};

function extractStatusAndMessage(err: unknown): {
  status?: number;
  message: string;
} {
  let status: number | undefined;
  let rawMessage = "";

  if (err && typeof err === "object") {
    const record = err as Record<string, unknown>;
    if (typeof record.status === "number") status = record.status;
    else if (typeof record.code === "number") status = record.code;

    rawMessage =
      typeof record.message === "string"
        ? record.message
        : err instanceof Error
          ? err.message
          : String(err);
  } else {
    rawMessage = String(err ?? "");
  }

  // Si Google devolvió JSON crudo dentro de message, extraer el mensaje limpio
  const jsonStart = rawMessage.indexOf("{");
  if (jsonStart >= 0) {
    try {
      const parsed = JSON.parse(rawMessage.slice(jsonStart)) as {
        error?: { code?: number; message?: string; status?: string };
        code?: number;
        message?: string;
      };
      const inner = parsed.error ?? parsed;
      if (typeof inner.code === "number" && !status) {
        status = inner.code;
      }
      if (typeof inner.message === "string" && inner.message.trim()) {
        rawMessage = inner.message.trim();
      }
    } catch {
      // Continuar con el texto sin parsear
    }
  }

  if (!status) {
    const match = rawMessage.match(/\b(400|401|403|404|429|500|503|504)\b/);
    if (match) status = Number(match[1]);
  }

  return { status, message: rawMessage.trim() };
}

function buildFriendlyGeminiError(err: unknown): GeminiClientError {
  if (err instanceof GeminiClientError) return err;

  const { status, message } = extractStatusAndMessage(err);
  const is429 =
    status === 429 ||
    /RESOURCE_EXHAUSTED|rate limit|quota/i.test(message);
  if (is429) {
    return new GeminiClientError(
      "Límite de cuota de Gemini alcanzado (429). Espera 1 minuto o revisa tu cuota en Google AI Studio.",
      429
    );
  }

  const is503 =
    status === 503 ||
    /UNAVAILABLE|high demand|overloaded/i.test(message);
  if (is503) {
    return new GeminiClientError(
      "Servidores de Gemini saturados temporalmente (503). Intenta de nuevo en unos segundos.",
      503
    );
  }

  const cleanSummary = message
    .replace(/\{[\s\S]*\}/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 140);
  const codeLabel = status ?? "500";
  return new GeminiClientError(
    `Error de IA (${codeLabel}): ${cleanSummary || "No se pudo completar la solicitud."}`,
    status && status >= 400 && status < 600 ? status : 500
  );
}

export function formatGeminiErrorMessage(
  err: unknown,
  fallback = FRIENDLY_AI_SATURATED_MESSAGE
): string {
  if (!err) return fallback;
  return buildFriendlyGeminiError(err).message;
}

function createGeminiClient(singleAttempt = false): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new GeminiClientError(
      "Falta configurar GEMINI_API_KEY en el servidor.",
      500
    );
  }

  return new GoogleGenAI({
    apiKey,
    ...(singleAttempt ? { httpOptions: { retryOptions: { attempts: 1 } } } : {}),
  });
}

export async function generateWithFallback(
  request: GenerateFallbackRequest
): Promise<Awaited<ReturnType<GoogleGenAI["models"]["generateContent"]>>> {
  const ai = createGeminiClient();
  const { models = GEMINI_FALLBACK_MODELS, ...baseRequest } = request;

  let lastError: unknown = null;

  for (const model of models) {
    try {
      return await ai.models.generateContent({
        ...baseRequest,
        model,
      });
    } catch (err) {
      const { status, message } = extractStatusAndMessage(err);
      const is404 =
        status === 404 || /not found|no longer available/i.test(message);
      console.warn(
        `[geminiClient] Falló modelo ${model} (${status ?? "error"}): ${message.slice(0, 160)}`
      );
      if (!lastError || !is404) {
        lastError = err;
      }
      if (is404) {
        continue;
      }
    }
  }

  console.error("[geminiClient] Todos los modelos Gemini fallaron:", lastError);
  throw buildFriendlyGeminiError(lastError);
}

export async function retryWarehouseGemini<T>(
  generate: (model: string) => Promise<T>,
  wait: (milliseconds: number) => Promise<void> = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
  budgetMs = 25000
): Promise<T> {
  const delays = [1200, 2500];
  const deadline = Date.now() + budgetMs;
  const timeBudgetError = () => new GeminiClientError("Gemini tardó demasiado en responder (503). Intenta de nuevo en unos segundos.", 503);
  let lastNotFound: unknown;

  for (const model of GEMINI_FALLBACK_MODELS) {
    for (let attempt = 0; attempt <= delays.length; attempt++) {
      try {
        if (Date.now() > deadline) throw timeBudgetError();
        return await generate(model);
      } catch (error) {
        if (error instanceof GeminiClientError) throw error;
        const { status, message } = extractStatusAndMessage(error);
        const is404 = status === 404 || (status === undefined && /not found|no longer available/i.test(message));
        const code = (status === 504 ? 503 : status) ?? (/UNAVAILABLE|high demand|overloaded|timeout|timed out|abort/i.test(message) ? 503
          : /RESOURCE_EXHAUSTED|rate limit|quota/i.test(message) ? 429 : undefined);
        console.warn(`[geminiClient] OCR de Pedidos: falló ${model} (${code ?? "error"}), intento ${attempt + 1}.`);
        if (is404) {
          lastNotFound = error;
          break;
        }
        if (code !== 429 && code !== 500 && code !== 503) throw buildFriendlyGeminiError(error);
        if (attempt < delays.length) {
          await wait(delays[attempt]);
          continue;
        }
        if (code !== 503) throw buildFriendlyGeminiError(error);
        let backupError: unknown = error;
        for (const backup of GEMINI_FALLBACK_MODELS.filter((candidate) => candidate !== model)) {
          if (Date.now() > deadline) { backupError = timeBudgetError(); break; }
          try {
            return await generate(backup);
          } catch (fallbackError) {
            const { status: backupStatus, message: backupMessage } = extractStatusAndMessage(fallbackError);
            backupError = fallbackError;
            if (backupStatus === 404 || (backupStatus === undefined && /not found|no longer available/i.test(backupMessage))) continue;
            break;
          }
        }
        console.error("[geminiClient] Falló el modelo de respaldo del OCR de Pedidos.");
        throw buildFriendlyGeminiError(backupError);
      }
    }
  }
  console.error("[geminiClient] No hay modelos principales disponibles para el OCR de Pedidos.");
  throw buildFriendlyGeminiError(lastNotFound);
}

export async function generateWarehouseWithRetry(
  request: Omit<GenerateContentParams, "model">
): Promise<Awaited<ReturnType<GoogleGenAI["models"]["generateContent"]>>> {
  const ai = createGeminiClient(true);
  return retryWarehouseGemini((model) => ai.models.generateContent({
    ...request,
    model,
    config: {
      ...request.config,
      httpOptions: { ...request.config?.httpOptions, timeout: 30000, retryOptions: { attempts: 1 } },
    },
  }));
}
