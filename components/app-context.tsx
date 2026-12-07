"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { ApiErrorBody, ChatFocus } from "@/lib/types";

// ---- fetch helpers ---------------------------------------------------------------

export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

export async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { cache: "no-store", ...init });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new ApiError("network", "Could not reach the app server. Is it still running?", 0);
  }
  const body = (await res.json().catch(() => null)) as (T & Partial<ApiErrorBody>) | null;
  if (!res.ok) {
    const code = body?.error?.code ?? "internal";
    if (code === "signed_out" && typeof window !== "undefined") window.location.assign("/login");
    throw new ApiError(code, body?.error?.message ?? `Request failed (${res.status}).`, res.status);
  }
  return body as T;
}

export function sendJson<T>(url: string, method: "POST" | "PUT" | "DELETE", body: unknown = {}): Promise<T> {
  return fetchJson<T>(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

// ---- app-wide state ----------------------------------------------------------------

type AppState = {
  /** Incremented by "Refresh data"; every `useApi` hook refetches with `fresh=1`. */
  refreshVersion: number;
  refresh: () => void;
  /** Number of `useApi` requests currently in flight. */
  pending: number;
  trackPending: (delta: number) => void;
  lastUpdated: number | null;
  markUpdated: () => void;

  chatOpen: boolean;
  setChatOpen: (open: boolean) => void;
  /** "all" or a Canvas course id. */
  chatCourse: string;
  setChatCourse: (course: string) => void;
  /** Open the chat scoped to a course, optionally with a ready-to-send prompt. */
  askAi: (opts: { courseId?: number; prompt?: string }) => void;
  pendingPrompt: string | null;
  consumePrompt: () => string | null;

  /** "Teach me this file": opens the chat as a lesson on one course file. */
  teachFile: (focus: ChatFocus, conversationId?: string | null) => void;
  teachRequest: TeachRequest | null;
  consumeTeach: () => TeachRequest | null;
  /** Bumped after a lesson turn or a progress change, so file lists refresh their marks. */
  lessonVersion: number;
  bumpLessons: () => void;

  settingsOpen: boolean;
  setSettingsOpen: (open: boolean) => void;
  /** Bumped when settings are saved, so key-dependent UI re-reads its status. */
  settingsVersion: number;
  bumpSettings: () => void;
};

/** `conversationId` resumes an existing lesson instead of starting a new one. */
export type TeachRequest = { focus: ChatFocus; conversationId: string | null };

const AppContext = createContext<AppState | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [pending, setPending] = useState(0);
  const [lastUpdated, setLastUpdated] = useState<number | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatCourse, setChatCourse] = useState("all");
  const [pendingPrompt, setPendingPrompt] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsVersion, setSettingsVersion] = useState(0);
  const promptRef = useRef<string | null>(null);
  const [teachRequest, setTeachRequest] = useState<TeachRequest | null>(null);
  const teachRef = useRef<TeachRequest | null>(null);
  const [lessonVersion, setLessonVersion] = useState(0);

  const refresh = useCallback(() => setRefreshVersion((v) => v + 1), []);
  const trackPending = useCallback((delta: number) => setPending((n) => Math.max(0, n + delta)), []);
  const markUpdated = useCallback(() => setLastUpdated(Date.now()), []);
  const bumpSettings = useCallback(() => {
    setSettingsVersion((v) => v + 1);
    setRefreshVersion((v) => v + 1);
  }, []);

  const askAi = useCallback((opts: { courseId?: number; prompt?: string }) => {
    if (opts.courseId) setChatCourse(String(opts.courseId));
    if (opts.prompt) {
      promptRef.current = opts.prompt;
      setPendingPrompt(opts.prompt);
    }
    setChatOpen(true);
  }, []);

  const teachFile = useCallback((focus: ChatFocus, conversationId: string | null = null) => {
    const request = { focus, conversationId };
    teachRef.current = request;
    setTeachRequest(request);
    setChatCourse(String(focus.courseId));
    setChatOpen(true);
  }, []);

  const consumeTeach = useCallback(() => {
    const request = teachRef.current;
    teachRef.current = null;
    setTeachRequest(null);
    return request;
  }, []);

  const bumpLessons = useCallback(() => setLessonVersion((v) => v + 1), []);

  const consumePrompt = useCallback(() => {
    const prompt = promptRef.current;
    promptRef.current = null;
    setPendingPrompt(null);
    return prompt;
  }, []);

  const value = useMemo<AppState>(
    () => ({
      refreshVersion,
      refresh,
      pending,
      trackPending,
      lastUpdated,
      markUpdated,
      chatOpen,
      setChatOpen,
      chatCourse,
      setChatCourse,
      askAi,
      pendingPrompt,
      consumePrompt,
      teachFile,
      teachRequest,
      consumeTeach,
      lessonVersion,
      bumpLessons,
      settingsOpen,
      setSettingsOpen,
      settingsVersion,
      bumpSettings,
    }),
    [
      refreshVersion,
      refresh,
      pending,
      trackPending,
      lastUpdated,
      markUpdated,
      chatOpen,
      chatCourse,
      askAi,
      pendingPrompt,
      consumePrompt,
      teachFile,
      teachRequest,
      consumeTeach,
      lessonVersion,
      bumpLessons,
      settingsOpen,
      settingsVersion,
      bumpSettings,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppState {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used inside <AppProvider>");
  return ctx;
}

// ---- data hook ---------------------------------------------------------------------

export type ApiState<T> = {
  data: T | null;
  error: ApiError | null;
  loading: boolean;
  reload: () => void;
};

/**
 * Fetch JSON from one of the app's API routes. Refetches when the URL changes,
 * when "Refresh data" is pressed (bypassing the server cache), or on `reload()`.
 * Pass `null` to skip fetching (e.g. a tab that has not been opened yet).
 */
export function useApi<T>(url: string | null): ApiState<T> {
  const { refreshVersion, trackPending, markUpdated } = useApp();
  const [tick, setTick] = useState(0);
  const [state, setState] = useState<{ data: T | null; error: ApiError | null; loading: boolean; url: string | null }>({
    data: null,
    error: null,
    loading: !!url,
    url,
  });

  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    const fresh = refreshVersion > 0 || tick > 0;
    const target = fresh ? `${url}${url.includes("?") ? "&" : "?"}fresh=1` : url;

    trackPending(1);
    // Keep showing the previous data for the same URL while refetching.
    setState((s) => ({ data: s.url === url ? s.data : null, error: null, loading: true, url }));

    fetchJson<T>(target, { signal: controller.signal })
      .then((data) => {
        setState({ data, error: null, loading: false, url });
        markUpdated();
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        const error = err instanceof ApiError ? err : new ApiError("internal", String(err), 0);
        setState((s) => ({ data: s.url === url ? s.data : null, error, loading: false, url }));
      })
      .finally(() => trackPending(-1));

    return () => controller.abort();
  }, [url, refreshVersion, tick, trackPending, markUpdated]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data: state.data, error: state.error, loading: state.loading, reload };
}

/**
 * A clock that re-renders once a minute, for countdown badges. Starts at 0 and
 * is set after mount, so server-rendered HTML never contains a stale time.
 */
export function useNow(intervalMs = 60_000): number {
  const [now, setNow] = useState(0);
  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}
