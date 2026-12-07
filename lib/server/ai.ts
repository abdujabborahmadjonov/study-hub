import "server-only";

import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { embedMany } from "ai";
import { EMBEDDING_MODEL, MODEL_ID_PATTERN } from "@/lib/models";
import type { Provider } from "@/lib/types";
import { getSetting } from "./settings";

export class AiConfigError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
    this.name = "AiConfigError";
  }
}

export function providerAvailability(): Record<Provider, boolean> {
  return {
    anthropic: !!getSetting("ANTHROPIC_API_KEY"),
    openai: !!getSetting("OPENAI_API_KEY"),
  };
}

/** Build a language model from the user's own key. Keys stay on the server. */
export function resolveChatModel(provider: Provider, modelId: string) {
  if (!MODEL_ID_PATTERN.test(modelId)) {
    throw new AiConfigError(`"${modelId}" is not a valid model ID.`);
  }
  if (provider === "anthropic") {
    const apiKey = getSetting("ANTHROPIC_API_KEY");
    if (!apiKey) {
      throw new AiConfigError("ANTHROPIC_API_KEY is not set. Add it to .env.local or in Settings.");
    }
    return createAnthropic({ apiKey })(modelId);
  }
  if (provider === "openai") {
    const apiKey = getSetting("OPENAI_API_KEY");
    if (!apiKey) {
      throw new AiConfigError("OPENAI_API_KEY is not set. Add it to .env.local or in Settings.");
    }
    return createOpenAI({ apiKey })(modelId);
  }
  throw new AiConfigError(`Unknown provider "${provider}".`);
}

export function embeddingsAvailable(): boolean {
  return !!getSetting("OPENAI_API_KEY");
}

/** Embed texts with OpenAI. Callers must check `embeddingsAvailable()` first. */
export async function embedTexts(texts: string[]): Promise<Float32Array[]> {
  const apiKey = getSetting("OPENAI_API_KEY");
  if (!apiKey) throw new AiConfigError("OPENAI_API_KEY is required for embeddings.");
  const model = createOpenAI({ apiKey }).embeddingModel(EMBEDDING_MODEL);
  const { embeddings } = await embedMany({
    model,
    // text-embedding-3-small accepts ~8k tokens; chunks are far smaller, this is a guard.
    values: texts.map((t) => t.slice(0, 8000)),
    maxParallelCalls: 2,
  });
  return embeddings.map((e) => Float32Array.from(e));
}

export function toBlob(vector: Float32Array): Buffer {
  return Buffer.from(vector.buffer, vector.byteOffset, vector.byteLength);
}

export function fromBlob(blob: Buffer): Float32Array {
  // Copy: better-sqlite3 buffers are not guaranteed to be 4-byte aligned.
  const copy = new Uint8Array(blob.byteLength);
  copy.set(blob);
  return new Float32Array(copy.buffer);
}
