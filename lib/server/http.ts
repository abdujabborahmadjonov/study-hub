import "server-only";

import { connection } from "next/server";
import type { ApiErrorBody } from "@/lib/types";
import { AiConfigError } from "./ai";
import { CanvasError } from "./canvas/client";

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public code = "bad_request",
  ) {
    super(message);
  }
}

export function errorResponse(err: unknown): Response {
  let status = 500;
  let code = "internal";
  let message = "Something went wrong on the server.";

  if (err instanceof CanvasError) {
    status = err.status;
    code = err.code;
    message = err.message;
  } else if (err instanceof AiConfigError) {
    status = err.status;
    code = "ai_config";
    message = err.message;
  } else if (err instanceof HttpError) {
    status = err.status;
    code = err.code;
    message = err.message;
  } else {
    console.error(err);
    if (err instanceof Error) message = err.message;
  }
  const body: ApiErrorBody = { error: { code, message } };
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/**
 * Wrap a route handler: always runs at request time (never prerendered), returns
 * JSON, and converts thrown errors into `{ error: { code, message } }`.
 */
export function route<Ctx>(handler: (req: Request, ctx: Ctx) => Promise<unknown>) {
  return async (req: Request, ctx: Ctx): Promise<Response> => {
    await connection();
    try {
      if (req.method !== "GET" && req.method !== "HEAD") assertTrustedWrite(req);
      const result = await handler(req, ctx);
      if (result instanceof Response) return result;
      return Response.json(result, { headers: { "Cache-Control": "no-store" } });
    } catch (err) {
      return errorResponse(err);
    }
  };
}

/**
 * CSRF guard for state-changing requests: they must come from this app's own
 * pages. Browsers cannot send a cross-site JSON request without a CORS
 * preflight, and when an Origin header is present it must match the host.
 */
export function assertTrustedWrite(req: Request) {
  const type = req.headers.get("content-type") ?? "";
  if (!type.toLowerCase().includes("application/json")) {
    throw new HttpError(415, "Expected a JSON request.", "unsupported_media_type");
  }
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (origin && host) {
    let originHost = "";
    try {
      originHost = new URL(origin).host;
    } catch {
      // fall through to the mismatch error
    }
    if (originHost !== host) throw new HttpError(403, "Cross-site request blocked.", "forbidden");
  }
}

/** `?fresh=1` bypasses the short server-side Canvas cache (Refresh button). */
export function fetchOptions(req: Request) {
  return { fresh: new URL(req.url).searchParams.get("fresh") === "1" };
}

export function parseCourseId(value: string): number {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, "Invalid course id.");
  return id;
}
