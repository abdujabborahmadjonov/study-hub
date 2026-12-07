"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { timeAgo } from "@/lib/format";
import type { SyncResponse } from "@/lib/types";
import { ApiError, fetchJson, sendJson, useApp, useNow } from "./app-context";
import { CheckIcon, DatabaseIcon } from "./icons";
import { Badge, Button, Spinner, cx } from "./ui";

/** "Sync & Index Course Data" button with a progress popover. */
export function SyncPanel() {
  const { settingsVersion } = useApp();
  const now = useNow(30_000);
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<SyncResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  const running = data?.progress.status === "running";

  const load = useCallback(() => {
    fetchJson<SyncResponse>("/api/sync")
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : "Could not load sync status."));
  }, []);

  useEffect(load, [load, settingsVersion]);

  // Poll while a sync is running.
  useEffect(() => {
    if (!running) return;
    const id = setInterval(load, 1200);
    return () => clearInterval(id);
  }, [running, load]);

  // Close the popover on outside click / Escape.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const start = async () => {
    setError(null);
    try {
      setData(await sendJson<SyncResponse>("/api/sync", "POST"));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not start the sync.");
    }
  };

  const progress = data?.progress;
  const stats = data?.stats;
  const courseFraction =
    progress && progress.coursesTotal > 0
      ? (progress.coursesDone + (progress.itemsTotal > 0 ? progress.itemsDone / progress.itemsTotal : 0)) /
        progress.coursesTotal
      : 0;
  const embedding = running && progress?.phase === "Creating embeddings";
  const percent = embedding
    ? progress!.itemsTotal > 0
      ? Math.round((progress!.itemsDone / progress!.itemsTotal) * 100)
      : 100
    : Math.min(99, Math.round(courseFraction * 100));

  return (
    <div ref={rootRef} className="relative">
      <Button onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-haspopup="dialog">
        {running ? <Spinner className="h-3.5 w-3.5" /> : <DatabaseIcon size={15} />}
        <span className="hidden md:inline">{running ? `Syncing ${percent}%` : "Sync & Index"}</span>
      </Button>

      {open && (
        <div
          role="dialog"
          aria-label="Sync and index course data"
          className="absolute right-0 top-full z-30 mt-2 w-[min(24rem,calc(100vw-2rem))] rounded-xl border border-zinc-200 bg-white p-4 shadow-xl dark:border-zinc-700 dark:bg-zinc-900"
        >
          <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Course knowledge base</h3>
          <p className="mt-1 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
            Downloads syllabi, assignment descriptions and rubrics, pages, announcements and PDF / DOCX / PPTX / TXT
            files from your active courses and indexes them on this machine for the AI tutor.
          </p>

          {stats && (
            <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
              {[
                ["Documents", stats.documents],
                ["Passages", stats.chunks],
                ["Embedded", stats.embeddedChunks],
              ].map(([label, value]) => (
                <div key={label} className="rounded-lg bg-zinc-50 px-2 py-2 dark:bg-zinc-800/60">
                  <dd className="text-base font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                    {Number(value).toLocaleString()}
                  </dd>
                  <dt className="text-[11px] text-zinc-500">{label}</dt>
                </div>
              ))}
            </dl>
          )}

          {progress && progress.status !== "idle" && (
            <div className="mt-3">
              <div className="flex items-center justify-between text-xs">
                <span className="min-w-0 truncate font-medium text-zinc-700 dark:text-zinc-300">
                  {running
                    ? `${progress.currentCourse ? `${progress.currentCourse}: ` : ""}${progress.phase}`
                    : progress.status === "done"
                      ? "Sync complete"
                      : "Sync stopped"}
                </span>
                {running && (
                  <span className="ml-2 shrink-0 tabular-nums text-zinc-500">
                    {embedding ? "embeddings" : `course ${Math.min(progress.coursesDone + 1, progress.coursesTotal)}/${progress.coursesTotal}`}
                  </span>
                )}
              </div>
              <div
                role="progressbar"
                aria-valuenow={running ? percent : 100}
                aria-valuemin={0}
                aria-valuemax={100}
                className="mt-1.5 h-2 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800"
              >
                <div
                  className={cx(
                    "h-full rounded-full transition-all duration-500",
                    progress.status === "error" ? "bg-red-500" : "bg-emerald-500",
                  )}
                  style={{ width: `${running ? percent : 100}%` }}
                />
              </div>
              <p className="mt-1.5 text-[11px] text-zinc-500">
                {progress.indexed} indexed · {progress.unchanged} unchanged · {progress.skipped.length} skipped
                {progress.embeddings === "openai" && ` · ${progress.embedded} embedded`}
              </p>
            </div>
          )}

          {progress && progress.errors.length > 0 && (
            <ul className="scroll-thin mt-2 max-h-24 space-y-1 overflow-y-auto rounded-lg bg-red-50 p-2 text-[11px] text-red-800 dark:bg-red-950/40 dark:text-red-300">
              {progress.errors.map((e, i) => (
                <li key={i}>{e}</li>
              ))}
            </ul>
          )}

          {progress && progress.skipped.length > 0 && (
            <details className="mt-2 text-xs">
              <summary className="cursor-pointer text-zinc-600 dark:text-zinc-400">
                {progress.skipped.length} file{progress.skipped.length === 1 ? "" : "s"} skipped
              </summary>
              <ul className="scroll-thin mt-1 max-h-32 space-y-1 overflow-y-auto">
                {progress.skipped.map((s, i) => (
                  <li key={i} className="text-[11px] text-zinc-500">
                    <span className="font-medium text-zinc-700 dark:text-zinc-300">{s.title}</span>
                    <span>
                      {" "}
                      ({s.course}) — {s.reason}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          )}

          {error && <p className="mt-2 text-xs text-red-600 dark:text-red-400">{error}</p>}

          <div className="mt-3 flex items-center justify-between gap-2">
            <div className="text-[11px] text-zinc-500">
              {stats?.lastSyncedAt ? (
                <span className="inline-flex items-center gap-1">
                  <CheckIcon size={12} className="text-emerald-600" /> Last synced {timeAgo(stats.lastSyncedAt, now)}
                </span>
              ) : (
                "Not synced yet"
              )}
            </div>
            <Button variant="primary" onClick={start} disabled={running} className="shrink-0 whitespace-nowrap">
              {running ? "Syncing…" : "Sync & Index Course Data"}
            </Button>
          </div>

          <p className="mt-2 flex flex-wrap items-center gap-1 text-[11px] text-zinc-500">
            Search:
            <Badge tone="green">keyword (BM25)</Badge>
            {stats && stats.embeddedChunks > 0 ? (
              <Badge tone="green">+ semantic (OpenAI embeddings)</Badge>
            ) : (
              <span>Add an OpenAI key to also get semantic search.</span>
            )}
          </p>

          {stats && stats.courses.length > 0 && (
            <details className="mt-2 text-xs">
              <summary className="cursor-pointer text-zinc-600 dark:text-zinc-400">Indexed by course</summary>
              <ul className="mt-1 space-y-0.5">
                {stats.courses.map((c) => (
                  <li key={c.id} className="flex justify-between gap-2 text-[11px] text-zinc-500">
                    <span className="truncate">{c.courseCode || c.name}</span>
                    <span className="shrink-0 tabular-nums">
                      {c.documents} docs · {c.chunks} passages
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
