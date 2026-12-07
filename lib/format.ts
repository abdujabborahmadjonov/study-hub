/** Date and number formatting helpers for the UI. */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export type Urgency = "overdue" | "urgent" | "soon" | "later" | "none";

function plural(n: number, unit: string) {
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
}

/** "Due in 2 days", "Due in 5 hours", "Overdue by 1 day". */
export function countdown(dueAt: string | null, now: number): { label: string; urgency: Urgency } {
  if (!dueAt) return { label: "No due date", urgency: "none" };
  const diff = Date.parse(dueAt) - now;
  const abs = Math.abs(diff);

  let amount: string;
  if (abs < HOUR) amount = plural(Math.max(1, Math.round(abs / MINUTE)), "minute");
  else if (abs < DAY) amount = plural(Math.round(abs / HOUR), "hour");
  else if (abs < 14 * DAY) amount = plural(Math.round(abs / DAY), "day");
  else amount = plural(Math.round(abs / (7 * DAY)), "week");

  if (diff < 0) return { label: `Overdue by ${amount}`, urgency: "overdue" };
  const urgency: Urgency = diff < DAY ? "urgent" : diff < 3 * DAY ? "soon" : "later";
  return { label: `Due in ${amount}`, urgency };
}

function startOfDay(ts: number) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Bucket used to group the deadline feed. */
export function dueBucket(dueAt: string | null, now: number): string {
  if (!dueAt) return "No due date";
  const due = Date.parse(dueAt);
  if (due < now) return "Overdue";
  const days = Math.round((startOfDay(due) - startOfDay(now)) / DAY);
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days < 7) return "This week";
  if (days < 14) return "Next week";
  return "Later";
}

export function formatDue(dueAt: string | null): string {
  if (!dueAt) return "";
  return new Date(dueAt).toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function formatDate(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

/** "3 hours ago", "2 days ago". */
export function timeAgo(input: string | number | null, now: number): string {
  if (!input) return "";
  const ts = typeof input === "number" ? input : Date.parse(input);
  const diff = now - ts;
  if (diff < MINUTE) return "just now";
  if (diff < HOUR) return `${plural(Math.round(diff / MINUTE), "minute")} ago`;
  if (diff < DAY) return `${plural(Math.round(diff / HOUR), "hour")} ago`;
  if (diff < 30 * DAY) return `${plural(Math.round(diff / DAY), "day")} ago`;
  return formatDate(new Date(ts).toISOString());
}

export function formatBytes(bytes: number): string {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function formatPoints(points: number | null): string {
  if (points == null) return "";
  return `${Number.isInteger(points) ? points : points.toFixed(1)} pt${points === 1 ? "" : "s"}`;
}

export function formatPercent(score: number | null): string {
  return score == null ? "—" : `${score.toFixed(1)}%`;
}

/** Stable accent hue per course, so a course looks the same everywhere. */
export function courseHue(courseId: number): number {
  return (courseId * 47) % 360;
}
