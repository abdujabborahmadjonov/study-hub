import type { Provider } from "./types";

export type ModelPreset = { id: string; label: string; note?: string };

/**
 * Presets shown in the chat header. Any other model can be used without a code
 * change through the "Custom model ID" field.
 */
export const MODEL_PRESETS: Record<Provider, ModelPreset[]> = {
  anthropic: [
    { id: "claude-opus-5-5", label: "Claude Opus 5.5", note: "most capable" },
    { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", note: "fast + capable" },
    { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", note: "fastest, cheapest" },
    { id: "claude-sonnet-4-6", label: "Claude Sonnet 4.6" },
    { id: "claude-opus-4-6", label: "Claude Opus 4.6" },
    { id: "claude-haiku-4-5", label: "Claude Haiku 4.5" },
  ],
  openai: [
    { id: "gpt-5.2", label: "GPT-5.2" },
    { id: "gpt-4o", label: "GPT-4o" },
    { id: "o3-mini", label: "o3-mini" },
  ],
};

export const PROVIDER_LABELS: Record<Provider, string> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
};

export const DEFAULT_MODEL: Record<Provider, string> = {
  anthropic: "claude-opus-5-5",
  openai: "gpt-5.2",
};

/** Model IDs are passed straight to the provider, so keep them to a safe charset. */
export const MODEL_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:\-/]{1,99}$/;

export function modelLabel(provider: Provider, id: string): string {
  return MODEL_PRESETS[provider].find((m) => m.id === id)?.label ?? id;
}

export const EMBEDDING_MODEL = "text-embedding-3-small";
