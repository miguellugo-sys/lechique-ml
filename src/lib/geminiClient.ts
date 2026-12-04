import { GoogleGenAI } from "@google/genai";

export const GEMINI_FALLBACK_MODELS = [
  "gemini-2.5-flash-lite",
  "gemini-2.5-flash",
  "gemini-2.0-flash",
] as const;

export const FRIENDLY_AI_SATURATED_MESSAGE =
  "Los servidores de IA están saturados en este momento. Intenta de nuevo en unos segundos.";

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
  if (err && typeof err === "object") {
    const record = err as Record<string, unknown>;
    const status =
      typeof record.status === "number"
        ? record.status
        : typeof record.code === "number"
          ? record.code
          : undefined;
    const message =
      typeof record.message === "string"
        ? record.message
        : err instanceof Error
          ? err.message
          : String(err);
    return { status, message };
  }
  return { message: String(err ?? "") };
}

function isRateOrDemandError(err: unknown): boolean {
  const { status, message } = extractStatusAndMessage(err);
  if (status === 503 || status === 429) return true;
  return /\b(503|429)\b|UNAVAILABLE|RESOURCE_EXHAUSTED|high demand|overloaded|rate limit|quota/i.test(
    message
  );
}

function isModelUnavailableError(err: unknown): boolean {
  const { status, message } = extractStatusAndMessage(err);
  if (status === 404) return true;
  return /\b404\b|NOT_FOUND|model.*not found|is not found for API version/i.test(
    message
  );
}

export function formatGeminiErrorMessage(
  err: unknown,
  fallback = FRIENDLY_AI_SATURATED_MESSAGE
): string {
  if (err instanceof GeminiClientError) {
    return err.message;
  }
  if (isRateOrDemandError(err)) {
    return FRIENDLY_AI_SATURATED_MESSAGE;
  }
  return fallback;
}

export async function generateWithFallback(
  request: GenerateFallbackRequest
): Promise<Awaited<ReturnType<GoogleGenAI["models"]["generateContent"]>>> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new GeminiClientError(
      "Falta configurar GEMINI_API_KEY en el servidor.",
      500
    );
  }

  const ai = new GoogleGenAI({ apiKey });
  const { models = GEMINI_FALLBACK_MODELS, ...baseRequest } = request;

  let lastError: unknown = null;
  let sawTransientError = false;

  for (const model of models) {
    try {
      return await ai.models.generateContent({
        ...baseRequest,
        model,
      });
    } catch (err) {
      lastError = err;
      const { status, message } = extractStatusAndMessage(err);

      if (isRateOrDemandError(err)) {
        sawTransientError = true;
        console.warn(
          `[geminiClient] Modelo ${model} saturado/no disponible (${status ?? "503/429"}): saltando al siguiente modelo.`,
          message
        );
        continue;
      }

      if (isModelUnavailableError(err)) {
        console.warn(
          `[geminiClient] Modelo ${model} no encontrado (${status ?? "404"}): saltando al siguiente modelo.`,
          message
        );
        continue;
      }

      console.warn(
        `[geminiClient] Error con modelo ${model}: saltando al siguiente modelo.`,
        message
      );
    }
  }

  console.error("[geminiClient] Todos los modelos Gemini fallaron:", lastError);
  throw new GeminiClientError(
    FRIENDLY_AI_SATURATED_MESSAGE,
    sawTransientError ? 503 : 500
  );
}
