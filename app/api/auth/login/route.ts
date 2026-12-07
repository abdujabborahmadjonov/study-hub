import { NextResponse } from "next/server";
import { SESSION_COOKIE, SESSION_MAX_AGE, appPassword, safeEqual, sessionToken } from "@/lib/auth";
import { HttpError, route } from "@/lib/server/http";

// Slow down password guessing: a handful of attempts per client per minute.
const attempts = new Map<string, { count: number; resetAt: number }>();
const MAX_ATTEMPTS = 8;

function clientKey(req: Request): string {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
}

export const POST = route(async (req) => {
  const password = appPassword();
  if (!password) throw new HttpError(400, "No APP_PASSWORD is configured, so sign-in is not required.");

  const key = clientKey(req);
  const now = Date.now();
  const entry = attempts.get(key);
  if (entry && entry.resetAt > now && entry.count >= MAX_ATTEMPTS) {
    throw new HttpError(429, "Too many attempts. Wait a minute and try again.", "rate_limited");
  }

  const body = (await req.json().catch(() => null)) as { password?: unknown } | null;
  const given = typeof body?.password === "string" ? body.password : "";
  if (!given || !safeEqual(given, password)) {
    attempts.set(key, {
      count: entry && entry.resetAt > now ? entry.count + 1 : 1,
      resetAt: entry && entry.resetAt > now ? entry.resetAt : now + 60_000,
    });
    throw new HttpError(401, "Incorrect password.", "unauthorized");
  }
  attempts.delete(key);

  const secure = new URL(req.url).protocol === "https:" || req.headers.get("x-forwarded-proto") === "https";
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, await sessionToken(password), {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: SESSION_MAX_AGE,
  });
  return res;
});
