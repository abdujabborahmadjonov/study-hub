import "server-only";

import { getSetting } from "../settings";

/**
 * Minimal Canvas REST client.
 *
 * - The access token is only ever sent to the configured Canvas origin.
 * - `canvasList` follows RFC 5988 `Link: <...>; rel="next"` headers until the
 *   last page, so long assignment / module / file lists are never truncated.
 * - Throttling (403 "Rate Limit Exceeded" or 429) is retried with backoff, and
 *   concurrency is capped because Canvas charges extra for parallel requests.
 */

export type CanvasErrorCode =
  | "missing_config"
  | "bad_base_url"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "rate_limited"
  | "network"
  | "upstream";

export class CanvasError extends Error {
  constructor(
    public code: CanvasErrorCode,
    message: string,
    public status = 500,
  ) {
    super(message);
    this.name = "CanvasError";
  }
}

export type CanvasConfig = { baseUrl: string; origin: string; token: string };

export function getCanvasConfig(): CanvasConfig {
  const rawUrl = getSetting("CANVAS_BASE_URL");
  const token = getSetting("CANVAS_API_TOKEN");
  if (!rawUrl || !token) {
    const missing = [!rawUrl && "CANVAS_BASE_URL", !token && "CANVAS_API_TOKEN"]
      .filter(Boolean)
      .join(" and ");
    throw new CanvasError(
      "missing_config",
      `${missing} is not set. Add it to .env.local (then restart) or enter it in Settings.`,
      400,
    );
  }

  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`);
  } catch {
    throw new CanvasError("bad_base_url", `CANVAS_BASE_URL "${rawUrl}" is not a valid URL.`, 400);
  }
  const isLocal = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !isLocal) {
    throw new CanvasError(
      "bad_base_url",
      "CANVAS_BASE_URL must use https:// so your token is not sent in clear text.",
      400,
    );
  }
  return { baseUrl: url.origin, origin: url.origin, token };
}

type Query = Record<string, string | number | boolean | undefined | Array<string | number>>;

export function buildUrl(baseUrl: string, path: string, query: Query = {}): string {
  const url = new URL(path.startsWith("http") ? path : `${baseUrl}${path}`);
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const v of value) url.searchParams.append(key, String(v));
    } else {
      url.searchParams.set(key, String(value));
    }
  }
  return url.toString();
}

/** Extract the rel="next" URL from a Link header. */
export function parseNextLink(header: string | null): string | null {
  if (!header) return null;
  for (const part of header.split(",")) {
    const match = part.match(/<([^>]+)>\s*;\s*rel="?([^";]+)"?/);
    if (match && match[2].trim() === "next") return match[1];
  }
  return null;
}

// ---- concurrency limiter -------------------------------------------------

const MAX_CONCURRENT = 4;
let active = 0;
const waiting: Array<() => void> = [];

async function withSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (active >= MAX_CONCURRENT) {
    await new Promise<void>((resolve) => waiting.push(resolve));
  }
  active++;
  try {
    return await fn();
  } finally {
    active--;
    waiting.shift()?.();
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---- core request ----------------------------------------------------------

const MAX_RETRIES = 4;

async function request(url: string, cfg: CanvasConfig): Promise<Response> {
  // Never send the bearer token anywhere but the configured Canvas host.
  if (new URL(url).origin !== cfg.origin) {
    throw new CanvasError("upstream", "Canvas returned a link to a different host; refusing to follow it.");
  }

  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await withSlot(() =>
        fetch(url, {
          headers: { Authorization: `Bearer ${cfg.token}`, Accept: "application/json" },
          cache: "no-store",
          redirect: "error",
          signal: AbortSignal.timeout(30_000),
        }),
      );
    } catch (err) {
      if (attempt < 2) {
        await sleep(500 * (attempt + 1));
        continue;
      }
      throw new CanvasError(
        "network",
        `Could not reach Canvas at ${cfg.origin}. Check CANVAS_BASE_URL and your connection. (${
          err instanceof Error ? err.message : "network error"
        })`,
        502,
      );
    }

    if (res.ok) {
      // Slow down before Canvas starts rejecting requests.
      const remaining = Number(res.headers.get("x-rate-limit-remaining"));
      if (Number.isFinite(remaining) && remaining > 0 && remaining < 100) await sleep(400);
      return res;
    }

    const body = await res.text().catch(() => "");
    const throttled =
      res.status === 429 || (res.status === 403 && /rate limit exceeded/i.test(body));

    if (throttled) {
      if (attempt < MAX_RETRIES) {
        const retryAfter = Number(res.headers.get("retry-after"));
        const wait = Number.isFinite(retryAfter) && retryAfter > 0
          ? Math.min(retryAfter * 1000, 15_000)
          : Math.min(1000 * 2 ** attempt, 8000);
        await sleep(wait + Math.random() * 250);
        continue;
      }
      throw new CanvasError(
        "rate_limited",
        "Canvas is rate-limiting this token. Wait a minute, then press Refresh.",
        429,
      );
    }

    if (res.status >= 500 && attempt < 2) {
      await sleep(700 * (attempt + 1));
      continue;
    }

    throw toCanvasError(res, body);
  }
}

function toCanvasError(res: Response, body: string): CanvasError {
  const message = extractMessage(body);
  if (res.status === 401) {
    // Canvas answers 401 both for bad tokens and for resources you may not view.
    const badToken =
      res.headers.has("www-authenticate") || /invalid access token|expired|revoked/i.test(body);
    return badToken
      ? new CanvasError(
          "unauthorized",
          "Canvas rejected the access token. It is invalid, expired or was deleted. Generate a new one under Account → Settings → New Access Token.",
          401,
        )
      : new CanvasError("forbidden", message || "You don't have permission to view this in Canvas.", 403);
  }
  if (res.status === 403) {
    return new CanvasError("forbidden", message || "Canvas denied access to this resource.", 403);
  }
  if (res.status === 404) {
    return new CanvasError("not_found", message || "Canvas could not find that resource.", 404);
  }
  return new CanvasError("upstream", `Canvas responded with ${res.status}. ${message}`.trim(), 502);
}

function extractMessage(body: string): string {
  try {
    const json = JSON.parse(body);
    const first = Array.isArray(json?.errors) ? json.errors[0]?.message : json?.message;
    return typeof first === "string" ? first : "";
  } catch {
    return "";
  }
}

async function parseJson<T>(res: Response, cfg: CanvasConfig): Promise<T> {
  const type = res.headers.get("content-type") ?? "";
  if (!type.includes("json")) {
    throw new CanvasError(
      "bad_base_url",
      `${cfg.origin} did not answer like a Canvas server. CANVAS_BASE_URL should be the address you see when logged in to Canvas (for example https://canvas.ualberta.ca).`,
      400,
    );
  }
  // Canvas prefixes some responses with `while(1);` as a JSON-hijacking guard.
  const text = (await res.text()).replace(/^while\(1\);/, "");
  return JSON.parse(text) as T;
}

// ---- short-lived response cache -------------------------------------------

type CacheEntry = { expires: number; value: unknown };
const globalCache = globalThis as unknown as { __canvasCache?: Map<string, CacheEntry> };
const cache = (globalCache.__canvasCache ??= new Map());
const CACHE_TTL_MS = 90_000;

export type FetchOptions = {
  /** Skip the in-memory cache (used by the Refresh button and by sync). */
  fresh?: boolean;
  /** Safety valve against runaway pagination. */
  maxPages?: number;
};

function cacheKey(cfg: CanvasConfig, url: string) {
  return `${cfg.token.slice(-6)}|${url}`;
}

async function cached<T>(cfg: CanvasConfig, url: string, opts: FetchOptions, load: () => Promise<T>): Promise<T> {
  const key = cacheKey(cfg, url);
  if (!opts.fresh) {
    const hit = cache.get(key);
    if (hit && hit.expires > Date.now()) return hit.value as T;
  }
  const value = await load();
  cache.set(key, { expires: Date.now() + CACHE_TTL_MS, value });
  if (cache.size > 500) {
    const now = Date.now();
    for (const [k, v] of cache) if (v.expires < now) cache.delete(k);
  }
  return value;
}

export function clearCanvasCache() {
  cache.clear();
}

// ---- public API -------------------------------------------------------------

/** GET a single JSON object. */
export async function canvasGet<T>(path: string, query: Query = {}, opts: FetchOptions = {}): Promise<T> {
  const cfg = getCanvasConfig();
  const url = buildUrl(cfg.baseUrl, path, query);
  return cached(cfg, url, opts, async () => parseJson<T>(await request(url, cfg), cfg));
}

/** GET a paginated collection, following `Link: rel="next"` to the end. */
export async function canvasList<T>(path: string, query: Query = {}, opts: FetchOptions = {}): Promise<T[]> {
  const cfg = getCanvasConfig();
  const firstUrl = buildUrl(cfg.baseUrl, path, { per_page: 100, ...query });
  const maxPages = opts.maxPages ?? 100;

  return cached(cfg, firstUrl, opts, async () => {
    const items: T[] = [];
    let url: string | null = firstUrl;
    for (let page = 0; url && page < maxPages; page++) {
      const res = await request(url, cfg);
      const data = await parseJson<T[] | Record<string, unknown>>(res, cfg);
      if (!Array.isArray(data)) {
        throw new CanvasError("upstream", "Canvas returned an unexpected response shape.");
      }
      items.push(...data);
      url = parseNextLink(res.headers.get("link"));
    }
    return items;
  });
}

/**
 * Download a file's bytes. Canvas file URLs redirect to a storage host, so
 * redirects are followed manually and the token is only attached while the
 * request is still on the Canvas origin.
 */
export async function canvasDownload(fileUrl: string, maxBytes: number): Promise<Buffer> {
  const cfg = getCanvasConfig();
  let url = fileUrl;
  for (let hop = 0; hop < 6; hop++) {
    const target = new URL(url);
    const sameOrigin = target.origin === cfg.origin;
    if (target.protocol !== "https:" && !sameOrigin) {
      throw new CanvasError("upstream", "Refusing to download a file over an insecure connection.");
    }
    const res = await withSlot(() =>
      fetch(url, {
        headers: sameOrigin ? { Authorization: `Bearer ${cfg.token}` } : {},
        redirect: "manual",
        cache: "no-store",
        signal: AbortSignal.timeout(120_000),
      }),
    );
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get("location");
      if (!next) break;
      url = new URL(next, url).toString();
      continue;
    }
    if (!res.ok) throw toCanvasError(res, await res.text().catch(() => ""));

    const declared = Number(res.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new CanvasError("upstream", "File is larger than the configured size limit.");
    }
    // Stream so an oversized file is abandoned instead of buffered.
    const reader = res.body?.getReader();
    if (!reader) return Buffer.from(await res.arrayBuffer());
    const parts: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new CanvasError("upstream", "File is larger than the configured size limit.");
      }
      parts.push(value);
    }
    return Buffer.concat(parts);
  }
  throw new CanvasError("upstream", "Too many redirects while downloading a Canvas file.");
}
