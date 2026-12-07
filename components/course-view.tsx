"use client";

import Link from "next/link";
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { courseHue, formatBytes, formatDate, formatDue, formatPercent, formatPoints } from "@/lib/format";
import type {
  CourseDetail,
  CourseFile,
  CourseModule,
  CoursePage,
  Deadline,
  GradeBreakdown,
  LessonInfo,
  ModuleItem,
  ResourceLink,
  ResourceMatch,
  SubmissionStatus,
} from "@/lib/types";
import { fetchJson, useApi, useApp, useNow } from "./app-context";
import { DeadlineRow } from "./dashboard";
import { ArrowLeftIcon, BookIcon, ChevronIcon, ExternalIcon, FileIcon, SparkIcon } from "./icons";
import { Badge, Button, Card, EmptyState, ErrorPanel, ExternalLink, SectionTitle, Skeleton, Tabs, cx } from "./ui";

type TabId = "overview" | "modules" | "assignments" | "files" | "pages" | "grades";

// ---- lessons ("teach me this file") ----------------------------------------------------

const CourseContext = createContext<{ courseId: number; lessons: Map<number, LessonInfo> }>({
  courseId: 0,
  lessons: new Map(),
});

/** Which files of the course have a lesson started or finished. */
function useLessons(courseId: number): Map<number, LessonInfo> {
  const { lessonVersion } = useApp();
  const [lessons, setLessons] = useState<Map<number, LessonInfo>>(() => new Map());
  useEffect(() => {
    let cancelled = false;
    fetchJson<{ lessons: LessonInfo[] }>(`/api/courses/${courseId}/lessons`)
      .then((d) => {
        if (!cancelled) setLessons(new Map(d.lessons.map((l) => [l.fileId, l])));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [courseId, lessonVersion]);
  return lessons;
}

/** Starts, resumes or reviews the AI lesson on one file. */
function TeachButton({ fileId, name }: { fileId: number; name: string }) {
  const { courseId, lessons } = useContext(CourseContext);
  const { teachFile } = useApp();
  const lesson = lessons.get(fileId);
  const done = lesson?.status === "done";
  return (
    <span className="flex items-center gap-1.5">
      {done && <Badge tone="green">Studied</Badge>}
      {lesson && !done && <Badge tone="amber">In progress</Badge>}
      <Button
        size="sm"
        variant={lesson ? "secondary" : "primary"}
        onClick={() => teachFile({ courseId, fileId, name }, lesson?.conversationId ?? null)}
        title="The AI tutor reads this whole file and teaches it step by step"
      >
        <SparkIcon size={13} />
        {done ? "Review" : lesson?.conversationId ? "Continue lesson" : "Teach me"}
      </Button>
    </span>
  );
}

const CATEGORY_TONE = {
  textbook: "violet",
  homework: "blue",
  syllabus: "amber",
  document: "neutral",
} as const;

function ResourceBadge({ match }: { match: ResourceMatch }) {
  return <Badge tone={CATEGORY_TONE[match.category]}>{match.platform}</Badge>;
}

// ---- overview ------------------------------------------------------------------------

function ResourceStrip({ resources, syllabusUrl }: { resources: ResourceLink[]; syllabusUrl: string }) {
  const hasSyllabus = resources.some((r) => r.category === "syllabus");
  const all: ResourceLink[] = hasSyllabus
    ? resources
    : [
        ...resources,
        {
          key: "syllabus",
          title: "Course syllabus",
          url: syllabusUrl,
          platform: "Syllabus",
          category: "syllabus",
          source: "Canvas",
        },
      ];

  return (
    <section>
      <SectionTitle
        title="Textbooks & platforms"
        hint="One-click launch. Canvas signs you in to the publisher's site."
      />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {all.map((r) => (
          <a
            key={r.key}
            href={r.url}
            target="_blank"
            rel="noopener noreferrer"
            className="group flex items-center gap-3 rounded-xl border border-zinc-200 bg-white p-3 shadow-sm transition-colors hover:border-emerald-400 dark:border-zinc-800 dark:bg-zinc-900 dark:hover:border-emerald-600"
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-zinc-100 text-zinc-600 group-hover:bg-emerald-100 group-hover:text-emerald-700 dark:bg-zinc-800 dark:text-zinc-300 dark:group-hover:bg-emerald-950 dark:group-hover:text-emerald-300">
              {r.category === "syllabus" ? <FileIcon size={18} /> : <BookIcon size={18} />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5">
                <ResourceBadge match={{ platform: r.platform, category: r.category }} />
              </span>
              <span className="mt-1 block truncate text-sm font-medium text-zinc-900 dark:text-zinc-100">{r.title}</span>
              <span className="block truncate text-xs text-zinc-500 dark:text-zinc-400">{r.source}</span>
            </span>
            <ExternalIcon className="shrink-0 text-zinc-400 group-hover:text-emerald-600" />
          </a>
        ))}
      </div>
    </section>
  );
}

function Overview({ detail }: { detail: CourseDetail }) {
  const external = detail.tabs.filter((t) => t.external);
  const internal = detail.tabs.filter((t) => !t.external);
  return (
    <div className="space-y-8">
      <ResourceStrip resources={detail.resources} syllabusUrl={detail.course.syllabusUrl} />

      <section>
        <SectionTitle title="Course navigation" hint="Tabs and external tools enabled for this course" />
        {detail.tabs.length === 0 ? (
          <EmptyState title="No navigation available" />
        ) : (
          <Card className="p-4">
            {external.length > 0 && (
              <>
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-zinc-500">External tools</p>
                <div className="mb-4 flex flex-wrap gap-2">
                  {external.map((t) => (
                    <ExternalLink
                      key={t.id}
                      href={t.url}
                      className={cx(
                        "rounded-lg border px-2.5 py-1.5 text-xs font-medium",
                        t.resource
                          ? "border-violet-300 bg-violet-50 text-violet-800 hover:bg-violet-100 dark:border-violet-800 dark:bg-violet-950/50 dark:text-violet-200"
                          : "border-zinc-200 text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800",
                      )}
                    >
                      {t.label}
                    </ExternalLink>
                  ))}
                </div>
              </>
            )}
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-zinc-500">Canvas pages</p>
            <div className="flex flex-wrap gap-2">
              {internal.map((t) => (
                <ExternalLink
                  key={t.id}
                  href={t.url}
                  showIcon={false}
                  className="rounded-lg border border-zinc-200 px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                >
                  {t.label}
                </ExternalLink>
              ))}
            </div>
          </Card>
        )}
      </section>
    </div>
  );
}

// ---- modules -------------------------------------------------------------------------

const ITEM_TYPE_LABEL: Record<string, string> = {
  Assignment: "Assignment",
  Quiz: "Quiz",
  Discussion: "Discussion",
  Page: "Page",
  File: "File",
  ExternalUrl: "Link",
  ExternalTool: "External tool",
};

function ModuleItemRow({ item }: { item: ModuleItem }) {
  if (item.type === "SubHeader") {
    return (
      <li className="bg-zinc-50 px-4 py-1.5 text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:bg-zinc-900/60">
        {item.title}
      </li>
    );
  }
  const highlighted = item.resource && item.resource.category !== "document";
  return (
    <li
      className={cx(
        "flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5",
        highlighted && "bg-violet-50/60 dark:bg-violet-950/20",
      )}
      style={{ paddingLeft: `${1 + Math.min(item.indent, 4) * 1.25}rem` }}
    >
      <div className="min-w-0 flex-1 basis-48">
        {item.url ? (
          <ExternalLink
            href={item.url}
            showIcon={item.external}
            className="text-sm text-zinc-900 hover:underline dark:text-zinc-100"
          >
            <span className="line-clamp-1">{item.title}</span>
          </ExternalLink>
        ) : (
          <span className="text-sm text-zinc-500">{item.title}</span>
        )}
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          {ITEM_TYPE_LABEL[item.type] ?? item.type}
          {item.dueAt && ` · due ${formatDue(item.dueAt)}`}
          {item.pointsPossible != null && ` · ${formatPoints(item.pointsPossible)}`}
        </p>
      </div>
      <div className="flex items-center gap-1.5">
        {item.resource && <ResourceBadge match={item.resource} />}
        {item.completed === true && <Badge tone="green">Done</Badge>}
        {item.fileId != null && <TeachButton fileId={item.fileId} name={item.title} />}
      </div>
    </li>
  );
}

function ModuleCard({ module, defaultOpen, onQuiz }: { module: CourseModule; defaultOpen: boolean; onQuiz: () => void }) {
  const [open, setOpen] = useState(defaultOpen);
  const locked = module.state === "locked";
  return (
    <Card className="overflow-hidden">
      <div className="flex items-center gap-2 px-4 py-3">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          <ChevronIcon className={cx("shrink-0 text-zinc-400 transition-transform", open && "rotate-90")} />
          <span className="truncate text-sm font-semibold text-zinc-900 dark:text-zinc-100">{module.name}</span>
          <span className="shrink-0 text-xs text-zinc-400">{module.items.length} items</span>
        </button>
        {locked && <Badge>Locked{module.unlockAt ? ` until ${formatDate(module.unlockAt)}` : ""}</Badge>}
        {module.state === "completed" && <Badge tone="green">Completed</Badge>}
        <Button size="sm" variant="ghost" onClick={onQuiz} title="Quiz me on this module">
          <SparkIcon size={13} /> Quiz me
        </Button>
      </div>
      {open &&
        (module.items.length === 0 ? (
          <p className="border-t border-zinc-100 px-4 py-3 text-xs text-zinc-500 dark:border-zinc-800">
            {locked ? "This module is locked." : "No items yet."}
          </p>
        ) : (
          <ul className="divide-y divide-zinc-100 border-t border-zinc-100 dark:divide-zinc-800 dark:border-zinc-800">
            {module.items.map((item) => (
              <ModuleItemRow key={item.id} item={item} />
            ))}
          </ul>
        ))}
    </Card>
  );
}

function Modules({ detail }: { detail: CourseDetail }) {
  const { askAi } = useApp();
  if (detail.modules.length === 0) {
    return <EmptyState title="No modules">This course does not use Modules, or they are hidden from students.</EmptyState>;
  }
  return (
    <div className="space-y-3">
      {detail.modules.map((m, i) => (
        <ModuleCard
          key={m.id}
          module={m}
          defaultOpen={i < 2}
          onQuiz={() =>
            askAi({
              courseId: detail.course.id,
              prompt: `Quiz me on the module "${m.name}" from ${detail.course.courseCode || detail.course.name}.`,
            })
          }
        />
      ))}
    </div>
  );
}

// ---- assignments ---------------------------------------------------------------------

function isFinished(item: Deadline) {
  return ["submitted", "graded", "late", "excused"].includes(item.status);
}

function Assignments({ courseId }: { courseId: number }) {
  const { data, error, loading, reload } = useApi<{ items: Deadline[] }>(`/api/courses/${courseId}/assignments`);
  const now = useNow();

  const groups = useMemo(() => {
    const items = data?.items ?? [];
    const byDue = (a: Deadline, b: Deadline) => Date.parse(a.dueAt ?? "") - Date.parse(b.dueAt ?? "");
    const open = items.filter((i) => !isFinished(i) && i.status !== "no_submission");
    const upcoming = open.filter((i) => i.dueAt && Date.parse(i.dueAt) >= now).sort(byDue);
    const overdue = open.filter((i) => i.dueAt && Date.parse(i.dueAt) < now).sort(byDue);
    const undated = open.filter((i) => !i.dueAt);
    const done = items
      .filter((i) => isFinished(i) || i.status === "no_submission")
      .sort((a, b) => Date.parse(b.dueAt ?? "0") - Date.parse(a.dueAt ?? "0"));
    return [
      { title: "Overdue", items: overdue, tone: "text-red-600 dark:text-red-400" },
      { title: "Upcoming", items: upcoming, tone: "" },
      { title: "No due date", items: undated, tone: "" },
      { title: "Completed and past", items: done, tone: "" },
    ].filter((g) => g.items.length > 0);
  }, [data, now]);

  if (error && !data) return <ErrorPanel error={error} onRetry={reload} compact />;
  if (loading && !data) return <Skeleton className="h-64" />;
  if (groups.length === 0) {
    return <EmptyState title="No assignments">Nothing has been published for this course yet.</EmptyState>;
  }
  return (
    <Card className="overflow-hidden">
      {groups.map((group) => (
        <section key={group.title}>
          <h3
            className={cx(
              "flex items-center justify-between border-b border-zinc-100 bg-zinc-50/70 px-4 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-400",
              group.tone,
            )}
          >
            {group.title}
            <span className="tabular-nums">{group.items.length}</span>
          </h3>
          <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {group.items.map((item) => (
              <DeadlineRow key={item.id} item={item} now={now} hideCourse />
            ))}
          </ul>
        </section>
      ))}
    </Card>
  );
}

// ---- files & pages -------------------------------------------------------------------

/** Shown when the instructor has switched a Canvas section off for students. */
function HiddenNote({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
      {children}
    </p>
  );
}

function Files({ courseId }: { courseId: number }) {
  const { data, error, loading, reload } = useApi<{ files: CourseFile[]; hidden: boolean }>(
    `/api/courses/${courseId}/files`,
  );
  const { lessons } = useContext(CourseContext);
  const { teachFile } = useApp();
  if (error && !data) return <ErrorPanel error={error} onRetry={reload} compact />;
  if (loading && !data) return <Skeleton className="h-64" />;
  const files = data?.files ?? [];
  const hidden = !!data?.hidden;
  const teachable = files.filter((f) => f.teachable);
  const studied = teachable.filter((f) => lessons.get(f.id)?.status === "done").length;
  const next = teachable.find((f) => lessons.get(f.id)?.status !== "done");
  if (files.length === 0) {
    return (
      <EmptyState title={hidden ? "Files section is turned off" : "No files"}>
        {hidden
          ? "Your instructor has hidden Files for this course, and no files are linked from its modules, assignments, pages, quizzes, discussions or announcements. Check the Modules tab for external links."
          : "Nothing has been uploaded to this course’s Files."}
      </EmptyState>
    );
  }
  return (
    <div className="space-y-3">
      {hidden && (
        <HiddenNote>
          Your instructor has hidden the Files section for this course, so Canvas will not list everything. These are
          the files found by opening the modules, home page, syllabus, pages, assignments, quizzes, discussions and
          announcements.
        </HiddenNote>
      )}
      {teachable.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 dark:border-emerald-900 dark:bg-emerald-950/30">
          <div className="min-w-0 flex-1 basis-56">
            <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
              {studied} of {teachable.length} files studied
            </p>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-emerald-100 dark:bg-emerald-950">
              <div
                className="h-full rounded-full bg-emerald-600 transition-[width]"
                style={{ width: `${(studied / teachable.length) * 100}%` }}
              />
            </div>
            <p className="mt-1.5 text-xs text-zinc-600 dark:text-zinc-400">
              &ldquo;Teach me&rdquo; has the AI tutor read the whole file and teach it part by part.
            </p>
          </div>
          {next && (
            <Button
              variant="primary"
              onClick={() =>
                teachFile({ courseId, fileId: next.id, name: next.name }, lessons.get(next.id)?.conversationId ?? null)
              }
            >
              <SparkIcon size={15} /> Teach me the next file
            </Button>
          )}
        </div>
      )}
      <Card className="overflow-hidden">
        <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
          {files.map((f) => (
            <li key={f.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5">
              <FileIcon className="shrink-0 text-zinc-400" />
              <div className="min-w-0 flex-1 basis-48">
                <ExternalLink href={f.url} showIcon={false} className="text-sm text-zinc-900 hover:underline dark:text-zinc-100">
                  <span className="line-clamp-1">{f.name}</span>
                </ExternalLink>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  {[f.size > 0 && formatBytes(f.size), f.updatedAt && `updated ${formatDate(f.updatedAt)}`, f.foundIn]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              {f.resource && <ResourceBadge match={f.resource} />}
              {f.teachable && <TeachButton fileId={f.id} name={f.name} />}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

function Pages({ courseId }: { courseId: number }) {
  const { data, error, loading, reload } = useApi<{ pages: CoursePage[]; hidden: boolean }>(
    `/api/courses/${courseId}/pages`,
  );
  if (error && !data) return <ErrorPanel error={error} onRetry={reload} compact />;
  if (loading && !data) return <Skeleton className="h-64" />;
  const pages = data?.pages ?? [];
  const hidden = !!data?.hidden;
  if (pages.length === 0) {
    return (
      <EmptyState title={hidden ? "Pages section is turned off" : "No pages"}>
        {hidden
          ? "Your instructor has hidden Pages for this course and no modules link to a page."
          : "This course has no published pages."}
      </EmptyState>
    );
  }
  return (
    <div className="space-y-3">
      {hidden && (
        <HiddenNote>
          Your instructor has hidden the Pages section for this course. These are the pages reachable from
          the modules, the home page and the syllabus.
        </HiddenNote>
      )}
      <Card className="overflow-hidden">
        <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
          {pages.map((p) => (
            <li key={p.id} className="flex items-center gap-3 px-4 py-2.5">
              <div className="min-w-0 flex-1">
                <ExternalLink href={p.url} showIcon={false} className="text-sm text-zinc-900 hover:underline dark:text-zinc-100">
                  <span className="line-clamp-1">{p.title}</span>
                </ExternalLink>
                {p.updatedAt && <p className="text-xs text-zinc-500 dark:text-zinc-400">Updated {formatDate(p.updatedAt)}</p>}
              </div>
              {p.frontPage && <Badge tone="blue">Front page</Badge>}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

// ---- grades --------------------------------------------------------------------------

const GRADE_STATUS: Partial<Record<SubmissionStatus, { label: string; tone: "green" | "amber" | "red" | "neutral" }>> = {
  missing: { label: "Missing", tone: "red" },
  late: { label: "Late", tone: "amber" },
  excused: { label: "Excused", tone: "neutral" },
  submitted: { label: "Awaiting grade", tone: "neutral" },
};

function Grades({ courseId }: { courseId: number }) {
  const { data, error, loading, reload } = useApi<GradeBreakdown>(`/api/courses/${courseId}/grades`);
  if (error && !data) return <ErrorPanel error={error} onRetry={reload} compact />;
  if (loading && !data) return <Skeleton className="h-64" />;
  if (!data) return null;

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <Card className="p-4">
          <p className="text-xs uppercase tracking-wide text-zinc-500">Current grade</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
            {formatPercent(data.currentScore)}
            {data.currentGrade && <span className="ml-2 text-base text-zinc-500">{data.currentGrade}</span>}
          </p>
          <p className="mt-1 text-xs text-zinc-500">Graded work only</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs uppercase tracking-wide text-zinc-500">If nothing else is submitted</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
            {formatPercent(data.finalScore)}
          </p>
          <p className="mt-1 text-xs text-zinc-500">Ungraded work counted as zero</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs uppercase tracking-wide text-zinc-500">Grading</p>
          <p className="mt-1 text-sm font-medium text-zinc-900 dark:text-zinc-100">
            {data.weighted ? "Weighted by assignment group" : "Total points"}
          </p>
          <p className="mt-1 text-xs text-zinc-500">
            Group percentages here ignore drop rules; Canvas&rsquo;s totals above are authoritative.
          </p>
        </Card>
      </div>

      {data.groups.map((g) => (
        <Card key={g.id} className="overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">{g.name}</h3>
              {g.weight != null && <Badge tone="blue">{g.weight}% of grade</Badge>}
            </div>
            <p className="text-sm tabular-nums text-zinc-700 dark:text-zinc-300">
              {g.percent != null ? (
                <>
                  <span className="font-semibold">{g.percent.toFixed(1)}%</span>
                  <span className="ml-2 text-xs text-zinc-500">
                    {g.earned} / {g.possible} pts
                  </span>
                </>
              ) : (
                <span className="text-xs text-zinc-500">Nothing graded yet</span>
              )}
            </p>
          </div>
          {g.percent != null && (
            <div className="mx-4 mb-3 h-1.5 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
              <div className="h-full rounded-full bg-emerald-500" style={{ width: `${Math.min(100, g.percent)}%` }} />
            </div>
          )}
          {g.items.length > 0 && (
            <ul className="divide-y divide-zinc-100 border-t border-zinc-100 dark:divide-zinc-800 dark:border-zinc-800">
              {g.items.map((item) => {
                const status = GRADE_STATUS[item.status];
                return (
                  <li key={item.id} className="flex items-center gap-3 px-4 py-2">
                    <div className="min-w-0 flex-1">
                      <ExternalLink
                        href={item.htmlUrl}
                        showIcon={false}
                        className="text-sm text-zinc-900 hover:underline dark:text-zinc-100"
                      >
                        <span className="line-clamp-1">{item.name}</span>
                      </ExternalLink>
                      {item.dueAt && <p className="text-xs text-zinc-500">Due {formatDue(item.dueAt)}</p>}
                    </div>
                    {status && <Badge tone={status.tone}>{status.label}</Badge>}
                    <p className="w-28 shrink-0 text-right text-sm tabular-nums text-zinc-700 dark:text-zinc-300">
                      {item.score != null ? <span className="font-medium">{item.score}</span> : <span className="text-zinc-400">—</span>}
                      {item.pointsPossible != null && <span className="text-zinc-400"> / {item.pointsPossible}</span>}
                    </p>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      ))}
    </div>
  );
}

// ---- page shell ----------------------------------------------------------------------

export function CourseView({ courseId }: { courseId: number }) {
  const { data, error, loading, reload } = useApi<CourseDetail>(`/api/courses/${courseId}`);
  const { askAi } = useApp();
  const [tab, setTab] = useState<TabId>("overview");
  const lessons = useLessons(courseId);
  const courseContext = useMemo(() => ({ courseId, lessons }), [courseId, lessons]);

  return (
    <CourseContext.Provider value={courseContext}>
    <div className="space-y-6">
      <Link
        href="/"
        className="inline-flex items-center gap-1.5 text-sm text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
      >
        <ArrowLeftIcon size={14} /> Dashboard
      </Link>

      {error && !data ? (
        <ErrorPanel error={error} onRetry={reload} />
      ) : loading && !data ? (
        <div className="space-y-4">
          <Skeleton className="h-24" />
          <Skeleton className="h-72" />
        </div>
      ) : data ? (
        <>
          <Card className="overflow-hidden">
            <div className="h-1.5" style={{ background: `hsl(${courseHue(courseId)} 65% 48%)` }} />
            <div className="flex flex-wrap items-center justify-between gap-4 p-5">
              <div className="min-w-0">
                <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                  {data.course.courseCode}
                  {data.course.term && ` · ${data.course.term}`}
                </p>
                <h1 className="mt-0.5 text-xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
                  {data.course.name}
                </h1>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <div className="text-right">
                  <p className="text-[11px] uppercase tracking-wide text-zinc-400">Current grade</p>
                  <p className="text-xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                    {formatPercent(data.course.currentScore)}
                    {data.course.currentGrade && (
                      <span className="ml-1.5 text-sm text-zinc-500">{data.course.currentGrade}</span>
                    )}
                  </p>
                </div>
                <Button variant="primary" onClick={() => askAi({ courseId })}>
                  <SparkIcon size={15} /> Ask AI about this course
                </Button>
                <ExternalLink
                  href={data.course.htmlUrl}
                  className="rounded-lg border border-zinc-200 px-3 py-2 text-sm font-medium text-zinc-800 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  Canvas
                </ExternalLink>
              </div>
            </div>
          </Card>

          {data.warnings.map((w) => (
            <p key={w} className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
              {w}
            </p>
          ))}

          <Tabs<TabId>
            value={tab}
            onChange={setTab}
            tabs={[
              { id: "overview", label: "Overview" },
              { id: "modules", label: "Modules", count: data.modules.length },
              { id: "assignments", label: "Assignments" },
              { id: "files", label: "Files" },
              { id: "pages", label: "Pages" },
              { id: "grades", label: "Grades" },
            ]}
          />

          {tab === "overview" && <Overview detail={data} />}
          {tab === "modules" && <Modules detail={data} />}
          {tab === "assignments" && <Assignments courseId={courseId} />}
          {tab === "files" && <Files courseId={courseId} />}
          {tab === "pages" && <Pages courseId={courseId} />}
          {tab === "grades" && <Grades courseId={courseId} />}
        </>
      ) : null}
    </div>
    </CourseContext.Provider>
  );
}
