import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, appPassword, isLocalRequest, safeEqual, sessionToken } from "@/lib/auth";

/**
 * Access control for every page and API route.
 *
 * - APP_PASSWORD set: a signed session cookie is required (see /login).
 * - APP_PASSWORD not set: only requests made directly to localhost are served,
 *   so an instance exposed to a network or the internet never leaks grades,
 *   course files or API keys by accident.
 */
export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const isApi = pathname.startsWith("/api/");
  const password = appPassword();

  if (!password) {
    if (isLocalRequest(request.headers, request.nextUrl.hostname)) return NextResponse.next();
    const message =
      "This Study Hub is locked. Set the APP_PASSWORD environment variable on the server to enable sign-in.";
    return isApi
      ? NextResponse.json({ error: { code: "locked", message } }, { status: 503 })
      : new NextResponse(message, { status: 503, headers: { "content-type": "text/plain; charset=utf-8" } });
  }

  if (pathname === "/login" || pathname.startsWith("/api/auth/")) return NextResponse.next();

  const cookie = request.cookies.get(SESSION_COOKIE)?.value ?? "";
  if (cookie && safeEqual(cookie, await sessionToken(password))) return NextResponse.next();

  if (isApi) {
    return NextResponse.json(
      { error: { code: "signed_out", message: "Your session expired. Reload the page and sign in again." } },
      { status: 401 },
    );
  }
  const login = new URL("/login", request.url);
  if (pathname !== "/") login.searchParams.set("next", pathname);
  return NextResponse.redirect(login);
}

export const config = {
  // Everything except Next.js internals and static assets.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|ico|webp)$).*)"],
};
