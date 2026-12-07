import "server-only";

import { classifyResource, isHighlighted } from "@/lib/textbooks";
import type {
  Announcement,
  CourseDetail,
  CourseFile,
  CourseModule,
  CoursePage,
  CourseSummary,
  CourseTab,
  Deadline,
  DeadlineKind,
  GradeBreakdown,
  GradeGroup,
  GradeItem,
  ModuleItem,
  ResourceLink,
  SubmissionStatus,
} from "@/lib/types";
import { detectFileKind } from "../sync/extract";
import { htmlToText } from "../text";
import { CanvasError, canvasGet, canvasList, getCanvasConfig, type FetchOptions } from "./client";

// ---- raw Canvas shapes (only the fields we read) ------------------------------

export type RawEnrollment = {
  type?: string;
  role?: string;
  computed_current_score?: number | null;
  computed_current_grade?: string | null;
  computed_final_score?: number | null;
  computed_final_grade?: string | null;
};

export type RawCourse = {
  id: number;
  name?: string;
  course_code?: string;
  workflow_state?: string;
  access_restricted_by_date?: boolean;
  hide_final_grades?: boolean;
  apply_assignment_group_weights?: boolean;
  syllabus_body?: string | null;
  term?: { name?: string } | null;
  enrollments?: RawEnrollment[];
  updated_at?: string;
};

export type RawSubmission = {
  workflow_state?: string;
  submitted_at?: string | null;
  score?: number | null;
  grade?: string | null;
  late?: boolean;
  missing?: boolean;
  excused?: boolean;
};

export type RawRubricCriterion = {
  description?: string;
  long_description?: string;
  points?: number;
  ratings?: Array<{ description?: string; long_description?: string; points?: number }>;
};

export type RawAssignment = {
  id: number;
  name?: string;
  description?: string | null;
  due_at?: string | null;
  lock_at?: string | null;
  unlock_at?: string | null;
  points_possible?: number | null;
  html_url?: string;
  course_id?: number;
  submission_types?: string[];
  is_quiz_assignment?: boolean;
  is_quiz_lti_assignment?: boolean;
  quiz_id?: number;
  locked_for_user?: boolean;
  has_submitted_submissions?: boolean;
  submission?: RawSubmission | null;
  rubric?: RawRubricCriterion[];
  updated_at?: string;
  published?: boolean;
};

type RawTodo = {
  type?: string;
  course_id?: number;
  context_name?: string;
  html_url?: string;
  assignment?: RawAssignment;
  quiz?: { id: number; title?: string; due_at?: string | null; points_possible?: number | null; html_url?: string };
};

export type RawAnnouncement = {
  id: number;
  title?: string;
  message?: string | null;
  posted_at?: string | null;
  delayed_post_at?: string | null;
  context_code?: string;
  html_url?: string;
  user_name?: string;
  author?: { display_name?: string };
};

type RawTab = {
  id: string;
  label?: string;
  type?: string;
  html_url?: string;
  full_url?: string;
  hidden?: boolean;
};

export type RawModuleItem = {
  id: number;
  title?: string;
  type?: string;
  indent?: number;
  html_url?: string;
  external_url?: string;
  page_url?: string;
  content_id?: number;
  completion_requirement?: { completed?: boolean };
  content_details?: { due_at?: string | null; points_possible?: number | null };
};

export type RawModule = {
  id: number;
  name?: string;
  position?: number;
  state?: string;
  unlock_at?: string | null;
  items_count?: number;
  items_url?: string;
  items?: RawModuleItem[];
};

export type RawFile = {
  id: number;
  display_name?: string;
  filename?: string;
  "content-type"?: string;
  size?: number;
  url?: string;
  updated_at?: string;
  modified_at?: string;
  locked_for_user?: boolean;
};

export type RawPage = {
  page_id?: number;
  url: string;
  title?: string;
  body?: string | null;
  updated_at?: string;
  front_page?: boolean;
  html_url?: string;
  locked_for_user?: boolean;
};

export type RawDiscussion = { id: number; title?: string; message?: string | null; html_url?: string };
export type RawQuiz = { id: number; title?: string; description?: string | null; html_url?: string };

type RawAssignmentGroup = {
  id: number;
  name?: string;
  group_weight?: number;
  position?: number;
  assignments?: RawAssignment[];
};

// ---- helpers --------------------------------------------------------------------

function round(n: number | null | undefined): number | null {
  return typeof n === "number" && Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

function absoluteUrl(pathOrUrl: string | undefined | null): string | null {
  if (!pathOrUrl) return null;
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
  return `${getCanvasConfig().baseUrl}${pathOrUrl.startsWith("/") ? "" : "/"}${pathOrUrl}`;
}

function toCourseSummary(c: RawCourse): CourseSummary {
  const enrollment =
    c.enrollments?.find((e) => e.type === "student" || e.role === "StudentEnrollment") ??
    c.enrollments?.[0];
  return {
    id: c.id,
    name: c.name ?? `Course ${c.id}`,
    courseCode: c.course_code ?? "",
    term: c.term?.name ?? null,
    currentScore: round(enrollment?.computed_current_score),
    currentGrade: enrollment?.computed_current_grade ?? null,
    finalScore: round(enrollment?.computed_final_score),
    gradesHidden: !!c.hide_final_grades,
    htmlUrl: `${getCanvasConfig().baseUrl}/courses/${c.id}`,
  };
}

export function submissionStatus(a: RawAssignment): SubmissionStatus {
  const s = a.submission;
  const types = a.submission_types ?? [];
  if (s?.excused) return "excused";
  if (s?.workflow_state === "graded" && s.score != null) return "graded";
  if (s?.submitted_at || s?.workflow_state === "submitted" || s?.workflow_state === "pending_review") {
    return s.late ? "late" : "submitted";
  }
  if (s?.missing) return "missing";
  if (types.length > 0 && types.every((t) => t === "none" || t === "on_paper" || t === "not_graded")) {
    return "no_submission";
  }
  return "not_submitted";
}

function deadlineKind(a: RawAssignment): DeadlineKind {
  const types = a.submission_types ?? [];
  if (a.is_quiz_assignment || a.is_quiz_lti_assignment || a.quiz_id || types.includes("online_quiz")) {
    return "quiz";
  }
  if (types.includes("discussion_topic")) return "discussion";
  return "assignment";
}

/** Run tasks with partial-failure tolerance; returns values and collected errors. */
async function settle<T>(tasks: Array<Promise<T>>): Promise<{ values: T[]; errors: CanvasError[] }> {
  const results = await Promise.allSettled(tasks);
  const values: T[] = [];
  const errors: CanvasError[] = [];
  for (const r of results) {
    if (r.status === "fulfilled") values.push(r.value);
    else errors.push(r.reason instanceof CanvasError ? r.reason : new CanvasError("upstream", String(r.reason)));
  }
  return { values, errors };
}

/** Errors that should abort the whole request rather than degrade one section. */
function isFatal(e: CanvasError) {
  return ["unauthorized", "missing_config", "bad_base_url", "rate_limited", "network"].includes(e.code);
}

// ---- courses ----------------------------------------------------------------------

export async function listRawCourses(opts: FetchOptions = {}): Promise<RawCourse[]> {
  const raw = await canvasList<RawCourse>(
    "/api/v1/courses",
    { enrollment_state: "active", "include[]": ["total_scores", "term"] },
    opts,
  );
  return raw.filter((c) => !c.access_restricted_by_date && c.name);
}

export async function getActiveCourses(opts: FetchOptions = {}): Promise<CourseSummary[]> {
  const raw = await listRawCourses(opts);
  return raw.map(toCourseSummary).sort((a, b) => a.name.localeCompare(b.name));
}

// ---- deadlines ----------------------------------------------------------------------

const OVERDUE_WINDOW_DAYS = 30;

export async function listRawAssignments(courseId: number, opts: FetchOptions = {}) {
  return canvasList<RawAssignment>(
    `/api/v1/courses/${courseId}/assignments`,
    { "include[]": ["submission"], order_by: "due_at" },
    opts,
  );
}

export async function getDeadlines(opts: FetchOptions = {}): Promise<{ items: Deadline[]; warnings: string[] }> {
  const courses = await getActiveCourses(opts);
  const byId = new Map(courses.map((c) => [c.id, c]));

  const [todoResult, perCourse] = await Promise.all([
    settle([canvasList<RawTodo>("/api/v1/users/self/todo", { "include[]": ["ungraded_quizzes"] }, opts)]),
    settle(
      courses.map(async (c) => ({ course: c, assignments: await listRawAssignments(c.id, opts) })),
    ),
  ]);

  const fatal = [...todoResult.errors, ...perCourse.errors].find(isFatal);
  if (fatal) throw fatal;

  const warnings: string[] = [];
  if (perCourse.errors.length) {
    warnings.push(`Assignments could not be loaded for ${perCourse.errors.length} course(s).`);
  }

  const now = Date.now();
  const overdueCutoff = now - OVERDUE_WINDOW_DAYS * 86_400_000;
  const items = new Map<string, Deadline>();

  for (const { course, assignments } of perCourse.values) {
    for (const a of assignments) {
      if (a.published === false || !a.due_at) continue;
      const due = Date.parse(a.due_at);
      const status = submissionStatus(a);
      const done = status === "submitted" || status === "graded" || status === "excused" || status === "late";
      // Keep everything upcoming, plus recent past-due work that still needs handing in.
      if (due < now && (done || status === "no_submission" || due < overdueCutoff)) continue;

      items.set(`assignment-${a.id}`, {
        id: `assignment-${a.id}`,
        kind: deadlineKind(a),
        title: a.name ?? "Untitled",
        courseId: course.id,
        courseName: course.name,
        courseCode: course.courseCode,
        dueAt: a.due_at,
        pointsPossible: a.points_possible ?? null,
        status: due < now && status === "not_submitted" ? "missing" : status,
        score: a.submission?.score ?? null,
        onTodo: false,
        locked: !!a.locked_for_user,
        htmlUrl: a.html_url ?? `${course.htmlUrl}/assignments/${a.id}`,
      });
    }
  }

  // Merge the user's To-Do list: flags known items and adds ones the per-course
  // listing does not return (for example ungraded practice quizzes).
  for (const todo of todoResult.values.flat()) {
    if (todo.type && todo.type !== "submitting") continue;
    if (todo.assignment) {
      const key = `assignment-${todo.assignment.id}`;
      const existing = items.get(key);
      if (existing) {
        existing.onTodo = true;
        continue;
      }
      const course = byId.get(todo.course_id ?? todo.assignment.course_id ?? -1);
      items.set(key, {
        id: key,
        kind: deadlineKind(todo.assignment),
        title: todo.assignment.name ?? "Untitled",
        courseId: course?.id ?? todo.course_id ?? 0,
        courseName: course?.name ?? todo.context_name ?? "Canvas",
        courseCode: course?.courseCode ?? "",
        dueAt: todo.assignment.due_at ?? null,
        pointsPossible: todo.assignment.points_possible ?? null,
        status: submissionStatus(todo.assignment),
        score: null,
        onTodo: true,
        locked: !!todo.assignment.locked_for_user,
        htmlUrl: todo.assignment.html_url ?? todo.html_url ?? course?.htmlUrl ?? "",
      });
    } else if (todo.quiz) {
      const key = `quiz-${todo.quiz.id}`;
      const course = byId.get(todo.course_id ?? -1);
      items.set(key, {
        id: key,
        kind: "quiz",
        title: todo.quiz.title ?? "Quiz",
        courseId: course?.id ?? todo.course_id ?? 0,
        courseName: course?.name ?? todo.context_name ?? "Canvas",
        courseCode: course?.courseCode ?? "",
        dueAt: todo.quiz.due_at ?? null,
        pointsPossible: todo.quiz.points_possible ?? null,
        status: "not_submitted",
        score: null,
        onTodo: true,
        locked: false,
        htmlUrl: todo.quiz.html_url ?? todo.html_url ?? course?.htmlUrl ?? "",
      });
    }
  }

  const sorted = [...items.values()].sort((a, b) => {
    if (!a.dueAt) return 1;
    if (!b.dueAt) return -1;
    return Date.parse(a.dueAt) - Date.parse(b.dueAt);
  });
  return { items: sorted, warnings };
}

// ---- announcements ------------------------------------------------------------------

export async function listRawAnnouncements(courseIds: number[], sinceDays: number, opts: FetchOptions = {}) {
  if (courseIds.length === 0) return [];
  // Canvas caps context_codes per request, so query in batches.
  const batches: number[][] = [];
  for (let i = 0; i < courseIds.length; i += 10) batches.push(courseIds.slice(i, i + 10));
  const start = new Date(Date.now() - sinceDays * 86_400_000).toISOString();
  const end = new Date(Date.now() + 86_400_000).toISOString();
  const pages = await Promise.all(
    batches.map((ids) =>
      canvasList<RawAnnouncement>(
        "/api/v1/announcements",
        {
          "context_codes[]": ids.map((id) => `course_${id}`),
          start_date: start,
          end_date: end,
          active_only: true,
        },
        opts,
      ),
    ),
  );
  return pages.flat();
}

export async function getAnnouncements(opts: FetchOptions = {}): Promise<Announcement[]> {
  const courses = await getActiveCourses(opts);
  const byId = new Map(courses.map((c) => [c.id, c]));
  const raw = await listRawAnnouncements(courses.map((c) => c.id), 45, opts);

  return raw
    .map((a): Announcement => {
      const courseId = Number(a.context_code?.replace("course_", "")) || null;
      const course = courseId ? byId.get(courseId) : undefined;
      const text = htmlToText(a.message ?? "").replace(/\s+/g, " ").trim();
      return {
        id: a.id,
        title: a.title ?? "Announcement",
        courseId,
        courseName: course?.name ?? "Canvas",
        courseCode: course?.courseCode ?? "",
        postedAt: a.posted_at ?? a.delayed_post_at ?? null,
        author: a.author?.display_name ?? a.user_name ?? null,
        preview: text.length > 320 ? `${text.slice(0, 320).trimEnd()}…` : text,
        htmlUrl: a.html_url ?? course?.htmlUrl ?? "",
      };
    })
    .sort((a, b) => Date.parse(b.postedAt ?? "0") - Date.parse(a.postedAt ?? "0"))
    .slice(0, 40);
}

// ---- course detail --------------------------------------------------------------------

export async function listRawModules(courseId: number, opts: FetchOptions = {}): Promise<RawModule[]> {
  const modules = await canvasList<RawModule>(
    `/api/v1/courses/${courseId}/modules`,
    { "include[]": ["items", "content_details"] },
    opts,
  );
  // Canvas may omit `items` for large modules; fetch those explicitly.
  await Promise.all(
    modules.map(async (m) => {
      if (!m.items && (m.items_count ?? 0) > 0) {
        m.items = await canvasList<RawModuleItem>(
          `/api/v1/courses/${courseId}/modules/${m.id}/items`,
          { "include[]": ["content_details"] },
          opts,
        );
      }
    }),
  );
  return modules;
}

function toModuleItem(item: RawModuleItem): ModuleItem {
  const type = item.type ?? "Item";
  const isExternalUrl = type === "ExternalUrl";
  const isTool = type === "ExternalTool";
  // For LTI tools `html_url` is the Canvas launch page, which signs you in.
  const url = isExternalUrl ? item.external_url ?? item.html_url ?? null : item.html_url ?? null;
  return {
    id: item.id,
    title: item.title ?? "Untitled",
    type,
    indent: item.indent ?? 0,
    url,
    external: isExternalUrl || isTool,
    dueAt: item.content_details?.due_at ?? null,
    pointsPossible: item.content_details?.points_possible ?? null,
    completed: item.completion_requirement?.completed ?? null,
    fileId: type === "File" ? item.content_id ?? null : null,
    resource:
      type === "SubHeader"
        ? null
        : classifyResource({
            title: item.title ?? "",
            url: item.external_url ?? null,
            externalTool: isTool,
          }),
  };
}

export async function getCourseDetail(courseId: number, opts: FetchOptions = {}): Promise<CourseDetail> {
  const base = getCanvasConfig().baseUrl;
  // The course itself must load; tabs and modules are allowed to fail softly.
  const rawCourse = await canvasGet<RawCourse>(
    `/api/v1/courses/${courseId}`,
    { "include[]": ["total_scores", "term"] },
    opts,
  );

  const [tabsResult, modulesResult] = await Promise.all([
    settle([canvasList<RawTab>(`/api/v1/courses/${courseId}/tabs`, {}, opts)]),
    settle([listRawModules(courseId, opts)]),
  ]);
  const fatal = [...tabsResult.errors, ...modulesResult.errors].find(isFatal);
  if (fatal) throw fatal;

  const warnings: string[] = [];
  if (tabsResult.errors.length) warnings.push("Course navigation could not be loaded.");
  if (modulesResult.errors.length) warnings.push("Modules are not available for this course.");

  const tabs: CourseTab[] = (tabsResult.values[0] ?? [])
    .filter((t) => !t.hidden)
    .map((t) => {
      const external = t.type === "external";
      const url = t.full_url ?? absoluteUrl(t.html_url) ?? `${base}/courses/${courseId}`;
      return {
        id: String(t.id),
        label: t.label ?? String(t.id),
        url,
        external,
        resource: classifyResource({ title: t.label ?? "", url: external ? null : null, externalTool: external }),
      };
    });

  const modules: CourseModule[] = (modulesResult.values[0] ?? [])
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
    .map((m) => ({
      id: m.id,
      name: m.name ?? "Module",
      position: m.position ?? 0,
      state: m.state ?? null,
      unlockAt: m.unlock_at ?? null,
      items: (m.items ?? []).map(toModuleItem),
    }));

  // One-click strip: platforms and syllabi found in navigation or modules.
  const resources: ResourceLink[] = [];
  const seen = new Set<string>();
  const push = (r: ResourceLink) => {
    const key = `${r.platform}|${r.title.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    resources.push(r);
  };
  for (const tab of tabs) {
    if (isHighlighted(tab.resource) && (tab.external || tab.resource.category === "syllabus")) {
      push({
        key: `tab-${tab.id}`,
        title: tab.label,
        url: tab.url,
        platform: tab.resource.platform,
        category: tab.resource.category,
        source: "Course navigation",
      });
    }
  }
  for (const mod of modules) {
    for (const item of mod.items) {
      if (item.url && isHighlighted(item.resource)) {
        push({
          key: `item-${item.id}`,
          title: item.title,
          url: item.url,
          platform: item.resource.platform,
          category: item.resource.category,
          source: mod.name,
        });
      }
    }
  }

  return {
    course: { ...toCourseSummary(rawCourse), syllabusUrl: `${base}/courses/${courseId}/assignments/syllabus` },
    tabs,
    modules,
    resources,
    warnings,
  };
}

// ---- files & pages --------------------------------------------------------------------

export async function listRawFiles(courseId: number, opts: FetchOptions = {}) {
  return canvasList<RawFile>(
    `/api/v1/courses/${courseId}/files`,
    { sort: "updated_at", order: "desc" },
    opts,
  );
}

/** A section the instructor switched off for students answers 401/403/404. */
function isHiddenError(err: unknown): boolean {
  return err instanceof CanvasError && (err.code === "forbidden" || err.code === "not_found");
}

/** Canvas file ids referenced by links inside rich content (descriptions, pages, syllabus). */
export function extractFileIds(html: string | null | undefined): number[] {
  if (!html) return [];
  const ids = new Set<number>();
  for (const m of html.matchAll(/\/files\/(\d{1,15})(?!\d)/g)) ids.add(Number(m[1]));
  return [...ids];
}

/** Slugs of wiki pages in this course that a piece of rich content links to. */
export function extractPageSlugs(html: string | null | undefined, courseId: number): string[] {
  if (!html) return [];
  const slugs = new Set<string>();
  const pattern = new RegExp(`/courses/${courseId}/pages/([^"'?#/\\s<>]+)`, "g");
  for (const m of html.matchAll(pattern)) {
    try {
      slugs.add(decodeURIComponent(m[1]));
    } catch {
      slugs.add(m[1]);
    }
  }
  return [...slugs];
}

/** Discussion topics (announcements are a separate listing). */
export async function listRawDiscussions(courseId: number, opts: FetchOptions = {}) {
  return canvasList<RawDiscussion>(`/api/v1/courses/${courseId}/discussion_topics`, {}, opts);
}

export async function listRawQuizzes(courseId: number, opts: FetchOptions = {}) {
  return canvasList<RawQuiz>(`/api/v1/courses/${courseId}/quizzes`, {}, opts);
}

/** The course home page, which is readable even when the Pages index is hidden. */
export async function getRawFrontPage(courseId: number, opts: FetchOptions = {}) {
  return canvasGet<RawPage>(`/api/v1/courses/${courseId}/front_page`, {}, opts);
}

export type LinkedFile = { id: number; foundIn: string; title: string | null };

/**
 * Files a student can reach without the Files tab: module items plus links in
 * the syllabus, assignment descriptions, pages and announcements. The first
 * place a file is found wins.
 */
export function collectLinkedFiles(input: {
  modules: RawModule[];
  syllabusHtml?: string | null;
  assignments?: RawAssignment[];
  pages?: Array<{ title: string; body: string | null | undefined }>;
  announcements?: RawAnnouncement[];
  discussions?: RawDiscussion[];
  quizzes?: RawQuiz[];
}): Map<number, LinkedFile> {
  const found = new Map<number, LinkedFile>();
  const add = (id: number, foundIn: string, title: string | null = null) => {
    if (!found.has(id)) found.set(id, { id, foundIn, title });
  };
  for (const m of input.modules) {
    for (const it of m.items ?? []) {
      if (it.type === "File" && it.content_id) add(it.content_id, m.name ?? "Module", it.title ?? null);
      // "External URL" items sometimes point straight at a Canvas file.
      if (it.type === "ExternalUrl") {
        for (const id of extractFileIds(it.external_url)) add(id, m.name ?? "Module", it.title ?? null);
      }
    }
  }
  for (const id of extractFileIds(input.syllabusHtml)) add(id, "Syllabus");
  for (const a of input.assignments ?? []) {
    if (a.published === false) continue;
    for (const id of extractFileIds(a.description)) add(id, `Assignment: ${a.name ?? "Untitled"}`);
  }
  for (const p of input.pages ?? []) {
    for (const id of extractFileIds(p.body)) add(id, `Page: ${p.title}`);
  }
  for (const a of input.announcements ?? []) {
    for (const id of extractFileIds(a.message)) add(id, `Announcement: ${a.title ?? "Untitled"}`);
  }
  for (const d of input.discussions ?? []) {
    for (const id of extractFileIds(d.message)) add(id, `Discussion: ${d.title ?? "Untitled"}`);
  }
  for (const q of input.quizzes ?? []) {
    for (const id of extractFileIds(q.description)) add(id, `Quiz: ${q.title ?? "Untitled"}`);
  }
  return found;
}

/** Metadata for one file. Works for linked files even when the Files tab is hidden. */
export async function fetchFileMeta(courseId: number, fileId: number, opts: FetchOptions = {}): Promise<RawFile | null> {
  for (const path of [`/api/v1/courses/${courseId}/files/${fileId}`, `/api/v1/files/${fileId}`]) {
    try {
      return await canvasGet<RawFile>(path, {}, opts);
    } catch (err) {
      if (err instanceof CanvasError && isFatal(err)) throw err;
    }
  }
  return null;
}

/** File types a lesson can read: documents with text, and common images. */
function canTeach(name: string, contentType: string): boolean {
  return detectFileKind(name, contentType) !== null || /^image\/(png|jpeg|gif|webp)$/i.test(contentType);
}

const MAX_LINKED_PAGES = 40;
const MAX_LINKED_FILES = 300;

/**
 * Open the pages a student can reach when the Pages index is off: pages in
 * modules, then every page those, the home page and the syllabus link to,
 * following links from page to page.
 */
async function crawlLinkedPages(
  courseId: number,
  input: { modules: RawModule[]; front?: RawPage | null; syllabusHtml?: string | null },
  opts: FetchOptions = {},
): Promise<RawPage[]> {
  const titles = new Map<string, string>();
  const queue: string[] = [];
  const add = (slug: string, title?: string) => {
    if (titles.has(slug)) return;
    titles.set(slug, title ?? slug.replace(/-/g, " "));
    queue.push(slug);
  };
  const found: RawPage[] = [];
  if (input.front?.url) {
    titles.set(input.front.url, input.front.title ?? "Home page");
    found.push({ ...input.front, front_page: true });
  }
  for (const it of input.modules.flatMap((m) => m.items ?? [])) {
    if (it.type === "Page" && it.page_url) add(it.page_url, it.title);
  }
  for (const slug of extractPageSlugs(input.front?.body, courseId)) add(slug);
  for (const slug of extractPageSlugs(input.syllabusHtml, courseId)) add(slug);

  let opened = 0;
  while (queue.length > 0 && opened < MAX_LINKED_PAGES) {
    const batch = queue.splice(0, Math.min(8, MAX_LINKED_PAGES - opened));
    opened += batch.length;
    const results = await settle(
      batch.map((slug) =>
        canvasGet<RawPage>(`/api/v1/courses/${courseId}/pages/${encodeURIComponent(slug)}`, {}, opts).then(
          (page) => ({ ...page, url: page.url ?? slug, title: page.title ?? titles.get(slug) }),
        ),
      ),
    );
    const fatal = results.errors.find(isFatal);
    if (fatal) throw fatal;
    for (const page of results.values) {
      found.push(page);
      for (const slug of extractPageSlugs(page.body, courseId)) add(slug);
    }
  }
  return found;
}

export async function getCourseFiles(
  courseId: number,
  opts: FetchOptions = {},
): Promise<{ files: CourseFile[]; hidden: boolean }> {
  const base = getCanvasConfig().baseUrl;
  const toFile = (f: RawFile, foundIn: string | null): CourseFile => {
    const name = f.display_name ?? f.filename ?? `File ${f.id}`;
    const contentType = f["content-type"] ?? "";
    return {
      id: f.id,
      name,
      contentType,
      size: f.size ?? 0,
      updatedAt: f.updated_at ?? f.modified_at ?? null,
      url: `${base}/courses/${courseId}/files/${f.id}`,
      resource: classifyResource({ title: name, contentType }),
      foundIn,
      teachable: canTeach(name, contentType),
    };
  };

  try {
    const raw = await listRawFiles(courseId, opts);
    return { files: raw.map((f) => toFile(f, null)), hidden: false };
  } catch (err) {
    if (!isHiddenError(err)) throw err;
  }

  // The Files tab is switched off for students. Canvas still serves the files
  // the instructor linked, so collect those instead.
  const [modulesR, courseR, assignmentsR, announcementsR, discussionsR, quizzesR, frontR] = await Promise.all([
    settle([listRawModules(courseId, opts)]),
    settle([canvasGet<RawCourse>(`/api/v1/courses/${courseId}`, { "include[]": ["syllabus_body"] }, opts)]),
    settle([listRawAssignments(courseId, opts)]),
    settle([listRawAnnouncements([courseId], 180, opts)]),
    settle([listRawDiscussions(courseId, opts)]),
    settle([listRawQuizzes(courseId, opts)]),
    settle([getRawFrontPage(courseId, opts)]),
  ]);
  const fatal = [modulesR, courseR, assignmentsR, announcementsR, discussionsR, quizzesR, frontR]
    .flatMap((r) => r.errors)
    .find(isFatal);
  if (fatal) throw fatal;

  const modules = modulesR.values[0] ?? [];
  const front = frontR.values[0];
  const syllabusHtml = courseR.values[0]?.syllabus_body;

  const pageBodies = (await crawlLinkedPages(courseId, { modules, front, syllabusHtml }, opts)).map((p) => ({
    title: p.title ?? p.url,
    body: p.body,
  }));

  const linked = [
    ...collectLinkedFiles({
      modules,
      syllabusHtml,
      assignments: assignmentsR.values[0],
      pages: pageBodies,
      announcements: announcementsR.values[0],
      discussions: discussionsR.values[0],
      quizzes: quizzesR.values[0],
    }).values(),
  ].slice(0, MAX_LINKED_FILES);

  const metas = await Promise.all(linked.map((l) => fetchFileMeta(courseId, l.id, opts)));
  const files: CourseFile[] = [];
  linked.forEach((l, i) => {
    const meta = metas[i];
    if (meta) {
      files.push(toFile(meta, l.foundIn));
    } else if (l.title) {
      // Locked or not yet released: still show the module entry.
      files.push({
        id: l.id,
        name: l.title,
        contentType: "",
        size: 0,
        updatedAt: null,
        url: `${base}/courses/${courseId}/files/${l.id}`,
        resource: classifyResource({ title: l.title, contentType: "" }),
        foundIn: l.foundIn,
        teachable: false,
      });
    }
  });
  return { files, hidden: true };
}

export async function listRawPages(courseId: number, opts: FetchOptions = {}) {
  return canvasList<RawPage>(
    `/api/v1/courses/${courseId}/pages`,
    { sort: "updated_at", order: "desc", published: true },
    opts,
  );
}

export async function getCoursePages(
  courseId: number,
  opts: FetchOptions = {},
): Promise<{ pages: CoursePage[]; hidden: boolean }> {
  const base = getCanvasConfig().baseUrl;
  try {
    const raw = await listRawPages(courseId, opts);
    return {
      hidden: false,
      pages: raw.map((p) => ({
        id: p.url,
        title: p.title ?? p.url,
        updatedAt: p.updated_at ?? null,
        frontPage: !!p.front_page,
        url: p.html_url ?? `${base}/courses/${courseId}/pages/${p.url}`,
      })),
    };
  } catch (err) {
    if (!isHiddenError(err)) throw err;
  }

  // Pages index is off: list the pages reachable from modules, the home page and the syllabus.
  const [modulesR, courseR, frontR] = await Promise.all([
    settle([listRawModules(courseId, opts)]),
    settle([canvasGet<RawCourse>(`/api/v1/courses/${courseId}`, { "include[]": ["syllabus_body"] }, opts)]),
    settle([getRawFrontPage(courseId, opts)]),
  ]);
  const fatal = [modulesR, courseR, frontR].flatMap((r) => r.errors).find(isFatal);
  if (fatal) throw fatal;
  const found = await crawlLinkedPages(
    courseId,
    { modules: modulesR.values[0] ?? [], front: frontR.values[0], syllabusHtml: courseR.values[0]?.syllabus_body },
    opts,
  );
  return {
    hidden: true,
    pages: found.map((p) => ({
      id: p.url,
      title: p.title ?? p.url.replace(/-/g, " "),
      updatedAt: p.updated_at ?? null,
      frontPage: !!p.front_page,
      url: p.html_url ?? `${base}/courses/${courseId}/pages/${p.url}`,
    })),
  };
}

// ---- assignments (one course) ------------------------------------------------------------

/** Every published assignment, quiz and graded discussion in a course, dated or not. */
export async function getCourseAssignments(courseId: number, opts: FetchOptions = {}): Promise<Deadline[]> {
  const base = getCanvasConfig().baseUrl;
  const [raw, courses] = await Promise.all([
    listRawAssignments(courseId, opts),
    getActiveCourses(opts).catch(() => [] as CourseSummary[]),
  ]);
  const course = courses.find((c) => c.id === courseId);
  const now = Date.now();
  return raw
    .filter((a) => a.published !== false)
    .map((a) => {
      const status = submissionStatus(a);
      const overdue = !!a.due_at && Date.parse(a.due_at) < now;
      return {
        id: `assignment-${a.id}`,
        kind: deadlineKind(a),
        title: a.name ?? "Untitled",
        courseId,
        courseName: course?.name ?? "",
        courseCode: course?.courseCode ?? "",
        dueAt: a.due_at ?? null,
        pointsPossible: a.points_possible ?? null,
        status: overdue && status === "not_submitted" ? "missing" : status,
        score: a.submission?.score ?? null,
        onTodo: false,
        locked: !!a.locked_for_user,
        htmlUrl: a.html_url ?? `${base}/courses/${courseId}/assignments/${a.id}`,
      } satisfies Deadline;
    });
}

// ---- grade breakdown ---------------------------------------------------------------------

export async function getGradeBreakdown(courseId: number, opts: FetchOptions = {}): Promise<GradeBreakdown> {
  const base = getCanvasConfig().baseUrl;
  const [course, rawGroups] = await Promise.all([
    canvasGet<RawCourse>(`/api/v1/courses/${courseId}`, { "include[]": ["total_scores"] }, opts),
    canvasList<RawAssignmentGroup>(
      `/api/v1/courses/${courseId}/assignment_groups`,
      { "include[]": ["assignments", "submission"] },
      opts,
    ),
  ]);
  const summary = toCourseSummary(course);
  const weighted = !!course.apply_assignment_group_weights;

  const groups: GradeGroup[] = rawGroups
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
    .map((g) => {
      let earned = 0;
      let possible = 0;
      const items: GradeItem[] = (g.assignments ?? [])
        .filter((a) => a.published !== false)
        .map((a) => {
          const status = submissionStatus(a);
          const score = a.submission?.score ?? null;
          if (status === "graded" && score != null && a.points_possible) {
            earned += score;
            possible += a.points_possible;
          }
          return {
            id: a.id,
            name: a.name ?? "Untitled",
            dueAt: a.due_at ?? null,
            pointsPossible: a.points_possible ?? null,
            score,
            grade: a.submission?.grade ?? null,
            status,
            htmlUrl: a.html_url ?? `${base}/courses/${courseId}/assignments/${a.id}`,
          };
        });
      return {
        id: g.id,
        name: g.name ?? "Assignments",
        weight: weighted ? g.group_weight ?? 0 : null,
        earned: Math.round(earned * 100) / 100,
        possible: Math.round(possible * 100) / 100,
        percent: possible > 0 ? Math.round((earned / possible) * 1000) / 10 : null,
        items,
      };
    });

  return {
    weighted,
    currentScore: summary.currentScore,
    currentGrade: summary.currentGrade,
    finalScore: summary.finalScore,
    groups,
  };
}
