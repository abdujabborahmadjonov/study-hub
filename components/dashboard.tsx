"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { countdown, courseHue, dueBucket, formatDue, formatPercent, formatPoints, timeAgo } from "@/lib/format";
import type { Announcement, CourseSummary, Deadline, DeadlineKind, SubmissionStatus } from "@/lib/types";
import { useApi, useApp, useNow } from "./app-context";
import { SparkIcon } from "./icons";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorPanel,
  ExternalLink,
  SectionTitle,
  Skeleton,
  cx,
  selectClass,
} from "./ui";

// ---- courses -------------------------------------------------------------------------

function gradeTone(score: number | null) {
  if (score == null) return "text-zinc-400 dark:text-zinc-500";
  if (score >= 80) return "text-emerald-600 dark:text-emerald-400";
  if (score >= 65) return "text-amber-600 dark:text-amber-400";
  return "text-red-600 dark:text-red-400";
}

function CourseCard({ course }: { course: CourseSummary }) {
  const { askAi } = useApp();
  const hue = courseHue(course.id);
  return (
    <Card className="group relative flex flex-col overflow-hidden transition-shadow hover:shadow-md">
      <div className="h-1.5" style={{ background: `hsl(${hue} 65% 48%)` }} />
      <Link href={`/courses/${course.id}`} className="flex flex-1 flex-col p-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
          {course.courseCode || "Course"}
        </p>
        <h3 className="mt-0.5 line-clamp-2 text-sm font-semibold text-zinc-900 group-hover:text-emerald-700 dark:text-zinc-100 dark:group-hover:text-emerald-400">
          {course.name}
        </h3>
        {course.term && <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">{course.term}</p>}

        <div className="mt-auto flex items-end justify-between pt-4">
          <div>
            <p className="text-[11px] uppercase tracking-wide text-zinc-400">Current grade</p>
            <p className={cx("text-2xl font-semibold tabular-nums", gradeTone(course.currentScore))}>
              {course.gradesHidden && course.currentScore == null ? "Hidden" : formatPercent(course.currentScore)}
            </p>
          </div>
          {course.currentGrade && (
            <span className="rounded-lg bg-zinc-100 px-2.5 py-1 text-sm font-semibold text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200">
              {course.currentGrade}
            </span>
          )}
        </div>
        {course.currentScore != null && (
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
            <div
              className="h-full rounded-full"
              style={{ width: `${Math.min(100, Math.max(0, course.currentScore))}%`, background: `hsl(${hue} 65% 48%)` }}
            />
          </div>
        )}
      </Link>
      <div className="flex items-center justify-between border-t border-zinc-100 px-3 py-2 text-xs dark:border-zinc-800">
        <ExternalLink href={course.htmlUrl} className="text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200">
          Open in Canvas
        </ExternalLink>
        <button
          type="button"
          onClick={() => askAi({ courseId: course.id })}
          className="inline-flex items-center gap-1 font-medium text-emerald-700 hover:underline dark:text-emerald-400"
        >
          <SparkIcon size={13} /> Ask AI
        </button>
      </div>
    </Card>
  );
}

export function CourseGrid() {
  const { data, error, loading, reload } = useApi<{ courses: CourseSummary[] }>("/api/courses");
  return (
    <section>
      <SectionTitle title="Active courses" hint={data ? `${data.courses.length} enrolled this term` : undefined} />
      {error && !data ? (
        <ErrorPanel error={error} onRetry={reload} />
      ) : loading && !data ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-44" />
          ))}
        </div>
      ) : data && data.courses.length === 0 ? (
        <EmptyState title="No active courses">Canvas returned no active enrollments for this account.</EmptyState>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {data?.courses.map((c) => <CourseCard key={c.id} course={c} />)}
        </div>
      )}
    </section>
  );
}

// ---- deadlines -----------------------------------------------------------------------

const STATUS_LABEL: Record<SubmissionStatus, { label: string; tone: "green" | "amber" | "red" | "neutral" | "blue" }> = {
  submitted: { label: "Submitted", tone: "green" },
  graded: { label: "Graded", tone: "green" },
  late: { label: "Submitted late", tone: "amber" },
  missing: { label: "Missing", tone: "red" },
  excused: { label: "Excused", tone: "neutral" },
  not_submitted: { label: "Not submitted", tone: "neutral" },
  no_submission: { label: "No submission needed", tone: "neutral" },
};

const KIND_LABEL: Record<DeadlineKind, string> = {
  assignment: "Assignment",
  quiz: "Quiz",
  discussion: "Discussion",
};

const URGENCY_TONE = {
  overdue: "red",
  urgent: "red",
  soon: "amber",
  later: "neutral",
  none: "neutral",
} as const;

const BUCKET_ORDER = ["Overdue", "Today", "Tomorrow", "This week", "Next week", "Later", "No due date"];

function isDone(status: SubmissionStatus) {
  return status === "submitted" || status === "graded" || status === "late" || status === "excused";
}

export function DeadlineRow({ item, now, hideCourse }: { item: Deadline; now: number; hideCourse?: boolean }) {
  const due = countdown(item.dueAt, now);
  const status = STATUS_LABEL[item.status];
  const done = isDone(item.status);
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-3">
      <span
        className="hidden h-9 w-1 shrink-0 rounded-full sm:block"
        style={{ background: `hsl(${courseHue(item.courseId)} 65% 48%)` }}
      />
      <div className="min-w-0 flex-1 basis-56">
        <ExternalLink
          href={item.htmlUrl}
          showIcon={false}
          className={cx(
            "text-sm font-medium hover:underline",
            done ? "text-zinc-500 line-through decoration-zinc-400/60 dark:text-zinc-500" : "text-zinc-900 dark:text-zinc-100",
          )}
        >
          <span className="line-clamp-1">{item.title}</span>
        </ExternalLink>
        <p className="mt-0.5 truncate text-xs text-zinc-500 dark:text-zinc-400">
          {!hideCourse && `${item.courseCode || item.courseName} · `}
          {KIND_LABEL[item.kind]}
          {item.pointsPossible != null &&
            ` · ${item.score != null ? `${Number(item.score.toFixed(2))} / ` : ""}${formatPoints(item.pointsPossible)}`}
          {item.dueAt && ` · ${formatDue(item.dueAt)}`}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {item.locked && <Badge title="Locked in Canvas">Locked</Badge>}
        <Badge tone={status.tone}>{status.label}</Badge>
        {!done && <Badge tone={URGENCY_TONE[due.urgency]}>{due.label}</Badge>}
        <ExternalLink
          href={item.htmlUrl}
          className="rounded-lg border border-zinc-200 px-2 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
        >
          {done ? "View" : item.kind === "quiz" ? "Take quiz" : "Submit"}
        </ExternalLink>
      </div>
    </li>
  );
}

export function DeadlineFeed() {
  const { data, error, loading, reload } = useApi<{ items: Deadline[]; warnings: string[] }>("/api/deadlines");
  const { askAi } = useApp();
  const now = useNow();
  const [kind, setKind] = useState<"all" | DeadlineKind>("all");
  const [course, setCourse] = useState("all");
  const [hideDone, setHideDone] = useState(true);

  const courses = useMemo(() => {
    const map = new Map<number, string>();
    for (const d of data?.items ?? []) map.set(d.courseId, d.courseCode || d.courseName);
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [data]);

  const groups = useMemo(() => {
    const filtered = (data?.items ?? []).filter(
      (d) =>
        (kind === "all" || d.kind === kind) &&
        (course === "all" || String(d.courseId) === course) &&
        (!hideDone || !isDone(d.status)),
    );
    const byBucket = new Map<string, Deadline[]>();
    for (const d of filtered) {
      const bucket = dueBucket(d.dueAt, now);
      byBucket.set(bucket, [...(byBucket.get(bucket) ?? []), d]);
    }
    return BUCKET_ORDER.filter((b) => byBucket.has(b)).map((b) => ({ bucket: b, items: byBucket.get(b)! }));
  }, [data, kind, course, hideDone, now]);

  const total = groups.reduce((n, g) => n + g.items.length, 0);

  return (
    <section>
      <SectionTitle title="Deadlines & to-do" hint="Assignments, quizzes and discussions across all courses">
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter by type"
            className={selectClass}
            value={kind}
            onChange={(e) => setKind(e.target.value as "all" | DeadlineKind)}
          >
            <option value="all">All types</option>
            <option value="assignment">Assignments</option>
            <option value="quiz">Quizzes</option>
            <option value="discussion">Discussions</option>
          </select>
          <select
            aria-label="Filter by course"
            className={selectClass}
            value={course}
            onChange={(e) => setCourse(e.target.value)}
          >
            <option value="all">All courses</option>
            {courses.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
          <label className="flex items-center gap-1.5 text-xs text-zinc-600 dark:text-zinc-400">
            <input
              type="checkbox"
              className="accent-emerald-600"
              checked={hideDone}
              onChange={(e) => setHideDone(e.target.checked)}
            />
            Hide submitted
          </label>
        </div>
      </SectionTitle>

      {error && !data ? (
        <ErrorPanel error={error} onRetry={reload} />
      ) : loading && !data ? (
        <Skeleton className="h-72" />
      ) : total === 0 ? (
        <EmptyState title="Nothing due">No upcoming work matches these filters.</EmptyState>
      ) : (
        <Card className="overflow-hidden">
          {data?.warnings.map((w) => (
            <p key={w} className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300">
              {w}
            </p>
          ))}
          {groups.map((group) => (
            <div key={group.bucket}>
              <div
                className={cx(
                  "flex items-center justify-between border-b border-t border-zinc-100 bg-zinc-50 px-4 py-1.5 text-xs font-semibold uppercase tracking-wide first:border-t-0 dark:border-zinc-800 dark:bg-zinc-900/60",
                  group.bucket === "Overdue" ? "text-red-600 dark:text-red-400" : "text-zinc-500 dark:text-zinc-400",
                )}
              >
                <span>{group.bucket}</span>
                <span className="font-normal normal-case tracking-normal">{group.items.length}</span>
              </div>
              <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {group.items.map((item) => (
                  <DeadlineRow key={item.id} item={item} now={now} />
                ))}
              </ul>
            </div>
          ))}
          <div className="border-t border-zinc-100 px-4 py-2.5 dark:border-zinc-800">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => askAi({ prompt: "Create a study plan for my upcoming deadlines." })}
            >
              <SparkIcon size={14} /> Plan my week with AI
            </Button>
          </div>
        </Card>
      )}
    </section>
  );
}

// ---- announcements -------------------------------------------------------------------

export function AnnouncementList() {
  const { data, error, loading, reload } = useApi<{ announcements: Announcement[] }>("/api/announcements");
  const now = useNow();
  const [expanded, setExpanded] = useState(false);
  const items = data?.announcements ?? [];
  const visible = expanded ? items : items.slice(0, 6);

  return (
    <section>
      <SectionTitle title="Announcements" hint="Posted in the last 45 days" />
      {error && !data ? (
        <ErrorPanel error={error} onRetry={reload} compact />
      ) : loading && !data ? (
        <Skeleton className="h-72" />
      ) : items.length === 0 ? (
        <EmptyState title="No recent announcements" />
      ) : (
        <Card>
          <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {visible.map((a) => (
              <li key={a.id} className="px-4 py-3">
                <div className="flex items-center justify-between gap-2">
                  <Badge>
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ background: `hsl(${courseHue(a.courseId ?? 0)} 65% 48%)` }}
                    />
                    {a.courseCode || a.courseName}
                  </Badge>
                  <span className="shrink-0 text-[11px] text-zinc-400">{timeAgo(a.postedAt, now)}</span>
                </div>
                <ExternalLink
                  href={a.htmlUrl}
                  showIcon={false}
                  className="mt-1.5 text-sm font-medium text-zinc-900 hover:underline dark:text-zinc-100"
                >
                  {a.title}
                </ExternalLink>
                {a.preview && (
                  <p className="mt-0.5 line-clamp-3 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                    {a.preview}
                  </p>
                )}
                {a.author && <p className="mt-1 text-[11px] text-zinc-400">{a.author}</p>}
              </li>
            ))}
          </ul>
          {items.length > 6 && (
            <div className="border-t border-zinc-100 px-4 py-2 dark:border-zinc-800">
              <Button size="sm" variant="ghost" onClick={() => setExpanded((v) => !v)}>
                {expanded ? "Show fewer" : `Show all ${items.length}`}
              </Button>
            </div>
          )}
        </Card>
      )}
    </section>
  );
}

export function Dashboard() {
  return (
    <div className="space-y-8">
      <CourseGrid />
      <div className="grid gap-8 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <DeadlineFeed />
        <AnnouncementList />
      </div>
    </div>
  );
}
