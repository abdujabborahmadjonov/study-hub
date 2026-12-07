import "server-only";

import { eq } from "drizzle-orm";
import { getDb, schema } from "./db";

/**
 * Configuration lookup: a value saved in the Settings modal (SQLite) wins,
 * otherwise the matching variable from .env.local is used.
 * Secrets never leave the server; the browser only ever sees masked hints.
 */

export const SETTING_KEYS = [
  "CANVAS_BASE_URL",
  "CANVAS_API_TOKEN",
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "MAX_FILE_MB",
] as const;

export type SettingKey = (typeof SETTING_KEYS)[number];

const SECRET_KEYS: SettingKey[] = [
  "CANVAS_API_TOKEN",
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
];

export const DEFAULT_MAX_FILE_MB = 25;

function stored(key: SettingKey): string | undefined {
  const row = getDb()
    .select()
    .from(schema.settings)
    .where(eq(schema.settings.key, key))
    .get();
  const value = row?.value?.trim();
  return value ? value : undefined;
}

export function getSetting(key: SettingKey): string | undefined {
  return stored(key) ?? (process.env[key]?.trim() || undefined);
}

export function setSetting(key: SettingKey, value: string | null) {
  const db = getDb();
  const trimmed = value?.trim();
  if (!trimmed) {
    db.delete(schema.settings).where(eq(schema.settings.key, key)).run();
    return;
  }
  db.insert(schema.settings)
    .values({ key, value: trimmed, updatedAt: Date.now() })
    .onConflictDoUpdate({
      target: schema.settings.key,
      set: { value: trimmed, updatedAt: Date.now() },
    })
    .run();
}

export function getMaxFileBytes(): number {
  const mb = Number(getSetting("MAX_FILE_MB"));
  const safe = Number.isFinite(mb) && mb > 0 ? Math.min(mb, 200) : DEFAULT_MAX_FILE_MB;
  return safe * 1024 * 1024;
}

function mask(value: string): string {
  return value.length <= 8 ? "••••" : `••••${value.slice(-4)}`;
}

export type SettingStatus = {
  key: SettingKey;
  /** Where the active value comes from. */
  source: "settings" | "env" | "none";
  isSecret: boolean;
  /** Full value for non-secrets, masked hint for secrets. */
  display: string | null;
};

/** Safe-to-serialize view of the current configuration. */
export function describeSettings(): SettingStatus[] {
  return SETTING_KEYS.map((key) => {
    const fromDb = stored(key);
    const fromEnv = process.env[key]?.trim() || undefined;
    const active = fromDb ?? fromEnv;
    const isSecret = SECRET_KEYS.includes(key);
    return {
      key,
      source: fromDb ? "settings" : fromEnv ? "env" : "none",
      isSecret,
      display: active ? (isSecret ? mask(active) : active) : null,
    };
  });
}
