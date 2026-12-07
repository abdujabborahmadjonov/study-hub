"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { timeAgo } from "@/lib/format";
import { DEFAULT_MODEL, MODEL_ID_PATTERN, MODEL_PRESETS, PROVIDER_LABELS, modelLabel } from "@/lib/models";
import type {
  ChatMetadata,
  CitedSource,
  ConversationSummary,
  CourseDetail,
  CourseSummary,
  Deadline,
  Provider,
  SettingsResponse,
  SyncResponse,
} from "@/lib/types";
import { ApiError, fetchJson, sendJson, useApi, useApp, useNow } from "./app-context";
import { CloseIcon, HistoryIcon, PlusIcon, SendIcon, SparkIcon, StopIcon, TrashIcon } from "./icons";
import { Badge, Button, ExternalLink, Spinner, cx, inputClass, selectClass } from "./ui";

type ChatMessage = UIMessage<ChatMetadata>;

const CUSTOM = "__custom__";
const STORAGE_KEY = "study-hub:model";

function newId() {
  return crypto.randomUUID().replace(/-/g, "");
}

function textOf(message: ChatMessage): string {
  return message.parts.map((p) => (p.type === "text" ? p.text : "")).join("");
}

// ---- model selection ---------------------------------------------------------------

type ModelChoice = { provider: Provider; preset: string; custom: string };

function loadChoice(): ModelChoice | null {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    if (raw && (raw.provider === "anthropic" || raw.provider === "openai")) {
      return { provider: raw.provider, preset: String(raw.preset ?? ""), custom: String(raw.custom ?? "") };
    }
  } catch {
    // ignore corrupt storage
  }
  return null;
}

function useModelChoice(providers: Record<Provider, boolean> | undefined) {
  const [choice, setChoice] = useState<ModelChoice>({
    provider: "anthropic",
    preset: DEFAULT_MODEL.anthropic,
    custom: "",
  });
  const [restored, setRestored] = useState(false);

  // Restore the last selection after mount (localStorage is not available on the server).
  useEffect(() => {
    const saved = loadChoice();
    if (saved) setChoice(saved);
    setRestored(true);
  }, []);

  // If the selected provider has no key but the other one does, switch to it.
  useEffect(() => {
    if (!providers || !restored) return;
    setChoice((c) => {
      if (providers[c.provider]) return c;
      const other: Provider = c.provider === "anthropic" ? "openai" : "anthropic";
      return providers[other] ? { provider: other, preset: DEFAULT_MODEL[other], custom: "" } : c;
    });
  }, [providers, restored]);

  const update = useCallback((next: ModelChoice) => {
    setChoice(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // storage may be unavailable (private mode)
    }
  }, []);

  const modelId = choice.preset === CUSTOM ? choice.custom.trim() : choice.preset;
  return { choice, update, modelId };
}

function ModelPicker({
  choice,
  onChange,
  providers,
}: {
  choice: ModelChoice;
  onChange: (c: ModelChoice) => void;
  providers: Record<Provider, boolean> | undefined;
}) {
  const customInvalid = choice.preset === CUSTOM && choice.custom.trim() !== "" && !MODEL_ID_PATTERN.test(choice.custom.trim());
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <select
        aria-label="AI provider"
        className={selectClass}
        value={choice.provider}
        onChange={(e) => {
          const provider = e.target.value as Provider;
          onChange({ provider, preset: DEFAULT_MODEL[provider], custom: "" });
        }}
      >
        {(Object.keys(PROVIDER_LABELS) as Provider[]).map((p) => (
          <option key={p} value={p}>
            {PROVIDER_LABELS[p]}
            {providers && !providers[p] ? " (no key)" : ""}
          </option>
        ))}
      </select>
      <select
        aria-label="Model"
        className={cx(selectClass, "min-w-0 flex-1")}
        value={choice.preset}
        onChange={(e) => onChange({ ...choice, preset: e.target.value })}
      >
        {MODEL_PRESETS[choice.provider].map((m) => (
          <option key={m.id} value={m.id}>
            {m.label}
            {m.note ? ` · ${m.note}` : ""}
          </option>
        ))}
        <option value={CUSTOM}>Custom model ID…</option>
      </select>
      {choice.preset === CUSTOM && (
        <input
          aria-label="Custom model ID"
          aria-invalid={customInvalid}
          className={cx(inputClass, "basis-full py-1.5 font-mono text-xs", customInvalid && "outline-2 outline-red-500")}
          placeholder={choice.provider === "anthropic" ? "e.g. claude-sonnet-5-5" : "e.g. gpt-5.2-mini"}
          value={choice.custom}
          spellCheck={false}
          autoCapitalize="off"
          onChange={(e) => onChange({ ...choice, custom: e.target.value })}
        />
      )}
    </div>
  );
}

// ---- messages ------------------------------------------------------------------------

const SOURCE_LABEL: Record<CitedSource["sourceType"], string> = {
  file: "File",
  page: "Page",
  assignment: "Assignment",
  announcement: "Announcement",
  syllabus: "Syllabus",
};

/** Turn "[2]" markers into links to the cited Canvas item. */
function linkCitations(text: string, sources: CitedSource[] | undefined): string {
  if (!sources?.length) return text;
  const byN = new Map(sources.map((s) => [s.n, s]));
  return text.replace(/\[(\d{1,2})\](?!\()/g, (whole, digits: string) => {
    const source = byN.get(Number(digits));
    return source ? `[${digits}](${source.url ?? "#"} "cite:${source.title.replace(/"/g, "'")}")` : whole;
  });
}

function AssistantText({ text, sources }: { text: string; sources?: CitedSource[] }) {
  const content = useMemo(() => linkCitations(text, sources), [text, sources]);
  return (
    <div className="prose-chat">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, title, children }) => {
            const isCite = typeof title === "string" && title.startsWith("cite:");
            return (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                title={isCite ? title.slice(5) : title}
                className={isCite ? "cite" : undefined}
              >
                {children}
              </a>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}

function SourceList({ sources, text }: { sources: CitedSource[]; text: string }) {
  const cited = new Set([...text.matchAll(/\[(\d{1,2})\]/g)].map((m) => Number(m[1])));
  // Show what the answer actually cites; fall back to everything retrieved.
  const shown = sources.filter((s) => cited.has(s.n));
  const list = shown.length > 0 ? shown : sources;
  const [open, setOpen] = useState(false);

  return (
    <div className="mt-2 border-t border-zinc-200 pt-2 dark:border-zinc-700">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="text-[11px] font-medium text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
      >
        {shown.length > 0 ? `${shown.length} source${shown.length === 1 ? "" : "s"} cited` : `${sources.length} sources searched`}
        {open ? " ▾" : " ▸"}
      </button>
      {open && (
        <ol className="mt-1.5 space-y-1">
          {list.map((s) => {
            const detail = [s.courseCode, SOURCE_LABEL[s.sourceType], s.moduleName, s.location].filter(Boolean).join(" · ");
            return (
              <li key={s.n} className="flex gap-2 text-xs">
                <span className="mt-0.5 flex h-4 min-w-4 items-center justify-center rounded bg-emerald-100 px-1 text-[10px] font-semibold text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200">
                  {s.n}
                </span>
                <span className="min-w-0">
                  {s.url ? (
                    <ExternalLink href={s.url} className="font-medium text-zinc-800 hover:underline dark:text-zinc-200">
                      <span className="line-clamp-1">{s.title}</span>
                    </ExternalLink>
                  ) : (
                    <span className="font-medium text-zinc-800 dark:text-zinc-200">{s.title}</span>
                  )}
                  <span className="block text-zinc-500 dark:text-zinc-400">{detail}</span>
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

function MessageBubble({ message, streaming }: { message: ChatMessage; streaming: boolean }) {
  const text = textOf(message);
  if (message.role === "user") {
    return (
      <div className="flex justify-end">
        <div className="max-w-[88%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-emerald-600 px-3.5 py-2 text-sm text-white">
          {text}
        </div>
      </div>
    );
  }
  const meta = message.metadata;
  return (
    <div className="max-w-full rounded-2xl rounded-bl-md bg-zinc-100 px-3.5 py-2.5 text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100">
      {text ? (
        <AssistantText text={text} sources={meta?.sources} />
      ) : (
        <span className="flex items-center gap-2 text-xs text-zinc-500">
          <Spinner className="h-3 w-3" /> Thinking…
        </span>
      )}
      {!streaming && meta?.sources && meta.sources.length > 0 && <SourceList sources={meta.sources} text={text} />}
      {!streaming && meta?.model && (
        <p className="mt-1.5 text-[10px] text-zinc-400">
          {meta.provider ? modelLabel(meta.provider, meta.model) : meta.model}
          {meta.retrieval === "hybrid" && " · keyword + semantic search"}
          {meta.retrieval === "keyword" && " · keyword search"}
          {meta.retrieval === "none" && " · no course material matched"}
        </p>
      )}
    </div>
  );
}

// ---- quick actions -------------------------------------------------------------------

type QuickAction = "summarize" | "plan" | "quiz" | "rubric";

function QuickActions({
  courseScope,
  courseLabel,
  disabled,
  onSend,
  onPrefill,
}: {
  courseScope: string;
  courseLabel: string | null;
  disabled: boolean;
  onSend: (text: string) => void;
  onPrefill: (text: string) => void;
}) {
  const [picker, setPicker] = useState<"quiz" | "rubric" | null>(null);
  const scoped = courseScope !== "all";
  // Loaded lazily, only once a picker is opened.
  const modules = useApi<CourseDetail>(picker === "quiz" && scoped ? `/api/courses/${courseScope}` : null);
  const deadlines = useApi<{ items: Deadline[] }>(picker === "rubric" ? "/api/deadlines" : null);
  const suffix = courseLabel ? ` for ${courseLabel}` : "";

  const run = (action: QuickAction) => {
    if (action === "summarize") return onSend(`Summarize this week's lectures${suffix}.`);
    if (action === "plan") return onSend(`Create a study plan for my upcoming deadlines${suffix}.`);
    if (action === "quiz") {
      if (!scoped) return onPrefill("Quiz me on ");
      return setPicker((p) => (p === "quiz" ? null : "quiz"));
    }
    setPicker((p) => (p === "rubric" ? null : "rubric"));
  };

  const assignments = (deadlines.data?.items ?? [])
    .filter((d) => d.kind !== "quiz" && (!scoped || String(d.courseId) === courseScope))
    .slice(0, 12);

  const chip =
    "rounded-full border border-zinc-200 bg-white px-2.5 py-1 text-xs text-zinc-700 hover:border-emerald-400 hover:text-emerald-700 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:border-emerald-600 dark:hover:text-emerald-300";
  const option =
    "block w-full truncate rounded-md px-2 py-1.5 text-left text-xs text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800";

  return (
    <div>
      <div className="flex flex-wrap gap-1.5">
        <button type="button" className={chip} disabled={disabled} onClick={() => run("summarize")}>
          Summarize this week&apos;s lectures
        </button>
        <button type="button" className={chip} disabled={disabled} onClick={() => run("plan")}>
          Create a study plan for upcoming deadlines
        </button>
        <button type="button" className={chip} disabled={disabled} onClick={() => run("quiz")}>
          Quiz me on [Module]
        </button>
        <button type="button" className={chip} disabled={disabled} onClick={() => run("rubric")}>
          Break down this assignment rubric
        </button>
      </div>

      {picker === "quiz" && (
        <div className="scroll-thin mt-2 max-h-44 overflow-y-auto rounded-lg border border-zinc-200 p-1 dark:border-zinc-700">
          <p className="px-2 py-1 text-[11px] font-medium text-zinc-500">Pick a module</p>
          {modules.loading && <p className="px-2 py-1 text-xs text-zinc-500">Loading modules…</p>}
          {modules.data?.modules.map((m) => (
            <button
              key={m.id}
              type="button"
              className={option}
              onClick={() => {
                setPicker(null);
                onSend(`Quiz me on the module "${m.name}"${suffix}.`);
              }}
            >
              {m.name}
            </button>
          ))}
          {!modules.loading && (modules.data?.modules.length ?? 0) === 0 && (
            <button type="button" className={option} onClick={() => { setPicker(null); onPrefill("Quiz me on "); }}>
              No modules found. Type a topic instead
            </button>
          )}
        </div>
      )}

      {picker === "rubric" && (
        <div className="scroll-thin mt-2 max-h-44 overflow-y-auto rounded-lg border border-zinc-200 p-1 dark:border-zinc-700">
          <p className="px-2 py-1 text-[11px] font-medium text-zinc-500">Pick an assignment</p>
          {deadlines.loading && <p className="px-2 py-1 text-xs text-zinc-500">Loading assignments…</p>}
          {assignments.map((a) => (
            <button
              key={a.id}
              type="button"
              className={option}
              onClick={() => {
                setPicker(null);
                onSend(
                  `Break down the rubric and requirements for the assignment "${a.title}" (${a.courseCode || a.courseName}). What does a top-mark submission need?`,
                );
              }}
            >
              <span className="text-zinc-400">{a.courseCode || a.courseName} · </span>
              {a.title}
            </button>
          ))}
          {!deadlines.loading && assignments.length === 0 && (
            <button
              type="button"
              className={option}
              onClick={() => { setPicker(null); onPrefill("Break down the rubric for "); }}
            >
              No upcoming assignments. Type its name instead
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// ---- one conversation ----------------------------------------------------------------

function ChatSession({
  id,
  initialMessages,
  provider,
  modelId,
  courseScope,
  courseLabel,
  canSend,
  blockedReason,
  indexEmpty,
  onFinished,
}: {
  id: string;
  initialMessages: ChatMessage[];
  provider: Provider;
  modelId: string;
  courseScope: string;
  courseLabel: string | null;
  canSend: boolean;
  blockedReason: string | null;
  indexEmpty: boolean;
  onFinished: () => void;
}) {
  const { pendingPrompt, consumePrompt, chatOpen } = useApp();
  const transport = useMemo(() => new DefaultChatTransport<ChatMessage>({ api: "/api/chat" }), []);
  const { messages, sendMessage, status, stop, error, clearError } = useChat<ChatMessage>({
    id,
    messages: initialMessages,
    transport,
    onFinish: onFinished,
  });

  const [input, setInput] = useState("");
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const busy = status === "submitted" || status === "streaming";

  const send = useCallback(
    (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || busy || !canSend) return;
      clearError();
      void sendMessage({ text: trimmed }, { body: { provider, model: modelId, courseId: courseScope } });
      setInput("");
    },
    [busy, canSend, clearError, sendMessage, provider, modelId, courseScope],
  );

  // A prompt handed over from elsewhere in the app ("Quiz me" on a module, etc.).
  useEffect(() => {
    if (!chatOpen || !pendingPrompt) return;
    const prompt = consumePrompt();
    if (!prompt) return;
    if (canSend && !busy) send(prompt);
    else setInput(prompt);
  }, [chatOpen, pendingPrompt, consumePrompt, canSend, busy, send]);

  // Follow the answer as it streams.
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, status]);

  const prefill = (text: string) => {
    setInput(text);
    inputRef.current?.focus();
  };

  const last = messages.at(-1);
  const waitingForFirstToken = status === "submitted" && last?.role === "user";

  return (
    <>
      <div ref={scrollRef} className="scroll-thin flex-1 space-y-3 overflow-y-auto px-4 py-4">
        {messages.length === 0 ? (
          <div className="pt-4">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
              <SparkIcon size={20} />
            </div>
            <h3 className="mt-3 text-sm font-semibold text-zinc-900 dark:text-zinc-100">Ask about your courses</h3>
            <p className="mt-1 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
              Answers are grounded in your synced lecture files, pages, assignments and announcements, with citations
              you can open in Canvas.
            </p>
            {indexEmpty && (
              <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
                Nothing is indexed yet. Run <strong>Sync &amp; Index Course Data</strong> from the top bar so the tutor
                can read your course material.
              </p>
            )}
          </div>
        ) : (
          messages.map((m, i) => (
            <MessageBubble key={m.id} message={m} streaming={busy && i === messages.length - 1} />
          ))
        )}
        {waitingForFirstToken && (
          <div className="flex items-center gap-2 text-xs text-zinc-500">
            <Spinner className="h-3 w-3" /> Searching your course material…
          </div>
        )}
        {error && (
          <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
            {error.message || "The request failed."}
          </div>
        )}
      </div>

      <div className="space-y-2 border-t border-zinc-200 px-4 py-3 dark:border-zinc-800">
        <QuickActions
          courseScope={courseScope}
          courseLabel={courseLabel}
          disabled={busy || !canSend}
          onSend={send}
          onPrefill={prefill}
        />
        {blockedReason && <p className="text-xs text-amber-700 dark:text-amber-400">{blockedReason}</p>}
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            send(input);
          }}
        >
          <textarea
            ref={inputRef}
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send(input);
              }
            }}
            placeholder={courseLabel ? `Ask about ${courseLabel}…` : "Ask about any of your courses…"}
            aria-label="Message"
            className={cx(inputClass, "max-h-40 min-h-[2.75rem] resize-none")}
          />
          {busy ? (
            <Button onClick={() => stop()} aria-label="Stop generating" className="h-11 w-11 shrink-0 p-0">
              <StopIcon />
            </Button>
          ) : (
            <Button
              type="submit"
              variant="primary"
              disabled={!input.trim() || !canSend}
              aria-label="Send message"
              className="h-11 w-11 shrink-0 p-0"
            >
              <SendIcon />
            </Button>
          )}
        </form>
      </div>
    </>
  );
}

// ---- panel ---------------------------------------------------------------------------

export function ChatPanel() {
  const { chatOpen, setChatOpen, chatCourse, setChatCourse, settingsVersion, setSettingsOpen } = useApp();
  const now = useNow();

  const [providers, setProviders] = useState<Record<Provider, boolean>>();
  const [courses, setCourses] = useState<CourseSummary[]>([]);
  const [indexEmpty, setIndexEmpty] = useState(false);
  const [history, setHistory] = useState<ConversationSummary[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [session, setSession] = useState<{ id: string; messages: ChatMessage[] }>(() => ({ id: "pending", messages: [] }));
  const [loadError, setLoadError] = useState<string | null>(null);

  const { choice, update, modelId } = useModelChoice(providers);

  // A fresh conversation id, created on the client to avoid hydration mismatches.
  useEffect(() => {
    setSession((s) => (s.id === "pending" ? { id: newId(), messages: [] } : s));
  }, []);

  const loadHistory = useCallback(() => {
    fetchJson<{ conversations: ConversationSummary[] }>("/api/conversations")
      .then((d) => setHistory(d.conversations))
      .catch(() => {});
  }, []);

  // Load what the panel needs the first time it is opened, and after settings change.
  useEffect(() => {
    if (!chatOpen) return;
    fetchJson<SettingsResponse>("/api/settings")
      .then((d) => setProviders(d.providers))
      .catch(() => {});
    fetchJson<{ courses: CourseSummary[] }>("/api/courses")
      .then((d) => setCourses(d.courses))
      .catch(() => {});
    fetchJson<SyncResponse>("/api/sync")
      .then((d) => setIndexEmpty(d.stats.chunks === 0))
      .catch(() => {});
    loadHistory();
  }, [chatOpen, settingsVersion, loadHistory]);

  const openConversation = async (id: string) => {
    setLoadError(null);
    try {
      const data = await fetchJson<{ conversation: ConversationSummary; messages: ChatMessage[] }>(
        `/api/conversations/${id}`,
      );
      setSession({ id, messages: data.messages });
      setChatCourse(data.conversation.courseScope);
      setShowHistory(false);
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : "Could not open that conversation.");
    }
  };

  const removeConversation = async (id: string) => {
    await sendJson(`/api/conversations/${id}`, "DELETE").catch(() => {});
    if (id === session.id) setSession({ id: newId(), messages: [] });
    loadHistory();
  };

  const courseLabel = useMemo(() => {
    if (chatCourse === "all") return null;
    const c = courses.find((x) => String(x.id) === chatCourse);
    return c ? c.courseCode || c.name : null;
  }, [chatCourse, courses]);

  const hasKey = providers ? providers[choice.provider] : true;
  const validModel = MODEL_ID_PATTERN.test(modelId);
  const blockedReason = !hasKey
    ? `No ${PROVIDER_LABELS[choice.provider]} API key is configured.`
    : !validModel
      ? "Enter a model ID to use the custom model."
      : null;

  return (
    <aside
      aria-label="AI study assistant"
      aria-hidden={!chatOpen}
      className={cx(
        "fixed inset-y-0 right-0 z-40 flex w-full flex-col border-l border-zinc-200 bg-white shadow-xl transition-transform duration-200 sm:w-[26rem] dark:border-zinc-800 dark:bg-zinc-950",
        chatOpen ? "translate-x-0" : "pointer-events-none invisible translate-x-full",
      )}
    >
      <header className="space-y-2 border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            <SparkIcon className="text-emerald-600" /> AI Tutor
          </h2>
          <div className="flex items-center gap-0.5">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => { setSession({ id: newId(), messages: [] }); setShowHistory(false); }}
              title="New chat"
            >
              <PlusIcon size={14} /> New
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setShowHistory((v) => !v)} aria-expanded={showHistory} title="Past chats">
              <HistoryIcon size={14} /> History
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setChatOpen(false)} aria-label="Close chat">
              <CloseIcon size={15} />
            </Button>
          </div>
        </div>

        <ModelPicker choice={choice} onChange={update} providers={providers} />

        <div className="flex items-center gap-2">
          <label htmlFor="chat-scope" className="shrink-0 text-xs text-zinc-500">
            Context
          </label>
          <select
            id="chat-scope"
            className={cx(selectClass, "min-w-0 flex-1")}
            value={chatCourse}
            onChange={(e) => setChatCourse(e.target.value)}
          >
            <option value="all">All courses</option>
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.courseCode ? `${c.courseCode} · ${c.name}` : c.name}
              </option>
            ))}
          </select>
        </div>

        {providers && !hasKey && (
          <div className="flex items-center justify-between gap-2 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
            <span>Add your {PROVIDER_LABELS[choice.provider]} key to chat.</span>
            <Button size="sm" onClick={() => setSettingsOpen(true)}>
              Settings
            </Button>
          </div>
        )}
      </header>

      {showHistory && (
        <div className="scroll-thin flex-1 overflow-y-auto p-2">
          {loadError && <p className="px-2 py-1 text-xs text-red-600">{loadError}</p>}
          {history.length === 0 ? (
            <p className="px-2 py-6 text-center text-xs text-zinc-500">No saved chats yet.</p>
          ) : (
            <ul className="space-y-0.5">
              {history.map((c) => (
                <li key={c.id} className="group flex items-center gap-1 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-900">
                  <button type="button" onClick={() => openConversation(c.id)} className="min-w-0 flex-1 px-2.5 py-2 text-left">
                    <span className="block truncate text-sm text-zinc-800 dark:text-zinc-200">{c.title}</span>
                    <span className="flex items-center gap-1.5 text-[11px] text-zinc-400">
                      {timeAgo(c.updatedAt, now)}
                      {c.id === session.id && <Badge tone="green">Open</Badge>}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => removeConversation(c.id)}
                    aria-label={`Delete chat: ${c.title}`}
                    className="mr-1 rounded-md p-1.5 text-zinc-400 opacity-0 hover:bg-zinc-200 hover:text-red-600 focus:opacity-100 group-hover:opacity-100 dark:hover:bg-zinc-800"
                  >
                    <TrashIcon size={14} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {/* Kept mounted while browsing history so a streaming answer is not lost. */}
      {session.id !== "pending" && (
        <div className={cx("flex min-h-0 flex-1 flex-col", showHistory && "hidden")}>
          <ChatSession
            key={session.id}
            id={session.id}
            initialMessages={session.messages}
            provider={choice.provider}
            modelId={modelId}
            courseScope={chatCourse}
            courseLabel={courseLabel}
            canSend={!blockedReason}
            blockedReason={blockedReason}
            indexEmpty={indexEmpty}
            onFinished={loadHistory}
          />
        </div>
      )}
    </aside>
  );
}
