"use client";

import { useEffect, useRef, useState } from "react";
import type { SettingsResponse } from "@/lib/types";
import { ApiError, fetchJson, sendJson, useApp } from "./app-context";
import { CloseIcon } from "./icons";
import { Badge, Button, cx, inputClass } from "./ui";

type Field = {
  key: string;
  label: string;
  help: string;
  placeholder: string;
  secret: boolean;
};

const FIELDS: Field[] = [
  {
    key: "CANVAS_BASE_URL",
    label: "Canvas address",
    help: "The address in your browser when you are logged in to Canvas.",
    placeholder: "https://canvas.ualberta.ca",
    secret: false,
  },
  {
    key: "CANVAS_API_TOKEN",
    label: "Canvas access token",
    help: "Canvas → Account → Settings → New Access Token.",
    placeholder: "Paste a new token",
    secret: true,
  },
  {
    key: "ANTHROPIC_API_KEY",
    label: "Anthropic API key",
    help: "For Claude models. Create one at platform.claude.com.",
    placeholder: "sk-ant-…",
    secret: true,
  },
  {
    key: "OPENAI_API_KEY",
    label: "OpenAI API key",
    help: "For GPT models, and for semantic search embeddings.",
    placeholder: "sk-…",
    secret: true,
  },
  {
    key: "MAX_FILE_MB",
    label: "Skip files larger than (MB)",
    help: "Large textbook scans and recordings are skipped during sync.",
    placeholder: "25",
    secret: false,
  },
];

const SOURCE_LABEL = { settings: "Saved here", env: "From environment", none: "Not set" } as const;

export function SettingsModal() {
  const { settingsOpen, setSettingsOpen, bumpSettings } = useApp();
  const [data, setData] = useState<SettingsResponse | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (settingsOpen && !dialog.open) {
      dialog.showModal();
      setDrafts({});
      setMessage(null);
      fetchJson<SettingsResponse>("/api/settings")
        .then(setData)
        .catch((err) => setMessage({ kind: "error", text: err instanceof ApiError ? err.message : "Could not load settings." }));
    } else if (!settingsOpen && dialog.open) {
      dialog.close();
    }
  }, [settingsOpen]);

  const save = async (values: Record<string, string | null>) => {
    if (Object.keys(values).length === 0) return;
    setSaving(true);
    setMessage(null);
    try {
      setData(await sendJson<SettingsResponse>("/api/settings", "PUT", { values }));
      setDrafts({});
      setMessage({ kind: "ok", text: "Saved." });
      bumpSettings();
    } catch (err) {
      setMessage({ kind: "error", text: err instanceof ApiError ? err.message : "Could not save settings." });
    } finally {
      setSaving(false);
    }
  };

  const changed = Object.fromEntries(Object.entries(drafts).filter(([, v]) => v.trim() !== ""));

  return (
    <dialog
      ref={dialogRef}
      onClose={() => setSettingsOpen(false)}
      onClick={(e) => e.target === dialogRef.current && setSettingsOpen(false)}
      aria-labelledby="settings-title"
      className="m-auto w-[min(34rem,calc(100vw-2rem))] rounded-2xl border border-zinc-200 bg-white p-0 text-zinc-900 shadow-2xl backdrop:bg-black/50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save(changed);
        }}
      >
        <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-3.5 dark:border-zinc-800">
          <h2 id="settings-title" className="text-base font-semibold">
            Settings
          </h2>
          <Button variant="ghost" size="sm" onClick={() => setSettingsOpen(false)} aria-label="Close settings">
            <CloseIcon />
          </Button>
        </div>

        <div className="scroll-thin max-h-[65vh] space-y-4 overflow-y-auto px-5 py-4">
          <p className="rounded-lg bg-zinc-50 px-3 py-2 text-xs leading-relaxed text-zinc-600 dark:bg-zinc-800/60 dark:text-zinc-400">
            Keys are stored in the app&apos;s local database on the server and are only used by server-side API routes.
            They are never sent back to the browser. Values saved here override environment variables (<code>.env.local</code>).
          </p>

          {FIELDS.map((field) => {
            const status = data?.settings.find((s) => s.key === field.key);
            const source = status?.source ?? "none";
            return (
              <div key={field.key}>
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor={`setting-${field.key}`} className="text-sm font-medium">
                    {field.label}
                  </label>
                  <span className="flex items-center gap-1.5">
                    <Badge tone={source === "none" ? "neutral" : "green"}>
                      {SOURCE_LABEL[source]}
                      {status?.display && field.secret ? ` ${status.display}` : ""}
                    </Badge>
                    {source === "settings" && (
                      <button
                        type="button"
                        className="text-[11px] text-zinc-500 underline hover:text-red-600"
                        disabled={saving}
                        onClick={() => save({ [field.key]: null })}
                      >
                        Remove
                      </button>
                    )}
                  </span>
                </div>
                <input
                  id={`setting-${field.key}`}
                  type={field.secret ? "password" : "text"}
                  autoComplete="off"
                  spellCheck={false}
                  className={cx(inputClass, "mt-1.5", field.secret && "font-mono")}
                  placeholder={!field.secret && status?.display ? status.display : field.placeholder}
                  value={drafts[field.key] ?? ""}
                  onChange={(e) => setDrafts((d) => ({ ...d, [field.key]: e.target.value }))}
                />
                <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">{field.help}</p>
              </div>
            );
          })}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-zinc-200 px-5 py-3.5 dark:border-zinc-800">
          <p
            role="status"
            className={cx("text-xs", message?.kind === "error" ? "text-red-600 dark:text-red-400" : "text-emerald-700 dark:text-emerald-400")}
          >
            {message?.text}
          </p>
          <div className="flex gap-2">
            <Button onClick={() => setSettingsOpen(false)}>Close</Button>
            <Button type="submit" variant="primary" disabled={saving || Object.keys(changed).length === 0}>
              {saving ? "Saving…" : "Save changes"}
            </Button>
          </div>
        </div>
      </form>
    </dialog>
  );
}
