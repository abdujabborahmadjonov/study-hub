/**
 * Optional password gate, used when the app is reachable from other machines
 * (for example a hosted deployment). Set APP_PASSWORD to enable it.
 *
 * Runs in both the proxy and route handlers, so it only uses Web Crypto.
 */

export const SESSION_COOKIE = "study_hub_session";
export const SESSION_MAX_AGE = 60 * 60 * 24 * 30; // 30 days

const encoder = new TextEncoder();

function toHex(buffer: ArrayBuffer): string {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The cookie value is an HMAC keyed by the password, so it cannot be forged without it. */
export async function sessionToken(password: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return toHex(await crypto.subtle.sign("HMAC", key, encoder.encode("canvas-study-hub/session/v1")));
}

/** Constant-time string comparison. */
export function safeEqual(a: string, b: string): boolean {
  const x = encoder.encode(a);
  const y = encoder.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

export function appPassword(): string | null {
  const value = process.env.APP_PASSWORD?.trim();
  return value ? value : null;
}

export function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host === "::1" || host.endsWith(".localhost");
}

function isLoopbackAddress(address: string): boolean {
  const ip = address.trim().toLowerCase().replace(/^\[|\]$/g, "");
  return ip === "::1" || ip.startsWith("127.") || ip.startsWith("::ffff:127.");
}

/**
 * True only for requests made on this machine: the Host is a loopback name and
 * every hop Next.js recorded (it fills X-Forwarded-For with the socket address)
 * is a loopback address. Anything arriving through a reverse proxy or from
 * another device fails this and therefore needs APP_PASSWORD.
 */
export function isLocalRequest(headers: Headers, hostname: string): boolean {
  if (!isLoopbackHost(hostname)) return false;
  const forwardedHost = headers.get("x-forwarded-host");
  if (forwardedHost && !isLoopbackHost(forwardedHost.split(",")[0].trim().replace(/:\d+$/, ""))) return false;
  const forwardedFor = headers.get("x-forwarded-for");
  if (forwardedFor && !forwardedFor.split(",").every(isLoopbackAddress)) return false;
  return true;
}
