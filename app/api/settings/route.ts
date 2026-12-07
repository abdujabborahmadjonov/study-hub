import { providerAvailability } from "@/lib/server/ai";
import { clearCanvasCache } from "@/lib/server/canvas/client";
import { HttpError, route } from "@/lib/server/http";
import {
  DEFAULT_MAX_FILE_MB,
  SETTING_KEYS,
  describeSettings,
  getSetting,
  setSetting,
  type SettingKey,
} from "@/lib/server/settings";
import type { SettingsResponse } from "@/lib/types";

function snapshot(): SettingsResponse {
  return {
    // Secrets are masked server-side; full values are never sent to the browser.
    settings: describeSettings(),
    providers: providerAvailability(),
    canvasConfigured: !!getSetting("CANVAS_BASE_URL") && !!getSetting("CANVAS_API_TOKEN"),
    defaultMaxFileMb: DEFAULT_MAX_FILE_MB,
  };
}

export const GET = route(async () => snapshot());

/** Body: `{ values: { KEY: "new value" | null } }`. `null` or "" removes the override. */
export const PUT = route(async (req) => {
  const body = (await req.json().catch(() => null)) as { values?: Record<string, unknown> } | null;
  if (!body?.values || typeof body.values !== "object") throw new HttpError(400, "Missing values.");

  for (const [key, value] of Object.entries(body.values)) {
    if (!SETTING_KEYS.includes(key as SettingKey)) throw new HttpError(400, `Unknown setting "${key}".`);
    if (value !== null && typeof value !== "string") throw new HttpError(400, `"${key}" must be text.`);
    if (typeof value === "string" && value.length > 500) throw new HttpError(400, `"${key}" is too long.`);
    if (key === "MAX_FILE_MB" && value && !(Number(value) > 0)) {
      throw new HttpError(400, "File size limit must be a positive number.");
    }
    setSetting(key as SettingKey, value as string | null);
  }
  clearCanvasCache();
  return snapshot();
});
