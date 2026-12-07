import "server-only";

import { createHash } from "node:crypto";
import { and, eq, isNull, notInArray, sql } from "drizzle-orm";
import type { IndexStats, SourceType, SyncProgress } from "@/lib/types";
import { EMBEDDING_MODEL } from "@/lib/models";
import { embedTexts, embeddingsAvailable, toBlob } from "../ai";
import { CanvasError, canvasDownload, canvasGet, getCanvasConfig } from "../canvas/client";
import {
  collectLinkedFiles,
  extractPageSlugs,
  fetchFileMeta,
  getRawFrontPage,
  listRawAnnouncements,
  listRawDiscussions,
  listRawQuizzes,
  listRawAssignments,
  listRawCourses,
  listRawFiles,
  listRawModules,
  listRawPages,
  type RawAssignment,
  type RawCourse,
  type RawFile,
  type RawPage,
} from "../canvas/service";
import { getDb, schema } from "../db";
import { getMaxFileBytes } from "../settings";
import { htmlToText } from "../text";
import { chunkSections } from "./chunk";
import { detectFileKind, extractFile, type Section } from "./extract";

/**
 * "Sync & Index Course Data": crawls every active course and stores searchable
 * text chunks in SQLite. Runs in the background of the Node server; the UI
 * polls `getSyncProgress()`.
 *
 * Items are skipped when Canvas reports the same `updated_at` as last time, so
 * re-running a sync only processes what changed.
 */

const FRESH = { fresh: true } as const;
const MAX_PAGES_SCANNED = 200;
const MAX_LINKED_FILES = 400;

type Globals = { __syncProgress?: SyncProgress; __indexVersion?: number };
const g = globalThis as unknown as Globals;

function idle(): SyncProgress {
  return {
    status: "idle",
    startedAt: null,
    finishedAt: null,
    phase: "",
    currentCourse: null,
    coursesDone: 0,
    coursesTotal: 0,
    itemsDone: 0,
    itemsTotal: 0,
    indexed: 0,
    unchanged: 0,
    skipped: [],
    errors: [],
    embeddings: "none",
    embedded: 0,
  };
}

export function getSyncProgress(): SyncProgress {
  return (g.__syncProgress ??= idle());
}

/** Bumped after every sync so in-memory search caches know to reload. */
export function getIndexVersion(): number {
  return g.__indexVersion ?? 0;
}

export function startSync(): { started: boolean } {
  if (getSyncProgress().status === "running") return { started: false };
  // Validate configuration up front so the caller gets an immediate error.
  getCanvasConfig();

  const state: SyncProgress = {
    ...idle(),
    status: "running",
    startedAt: Date.now(),
    phase: "Loading courses",
    embeddings: embeddingsAvailable() ? "openai" : "none",
  };
  g.__syncProgress = state;

  void runSync(state)
    .then(() => {
      state.status = "done";
      state.phase = "Finished";
    })
    .catch((err) => {
      state.status = "error";
      state.phase = "Stopped";
      state.errors.push(err instanceof Error ? err.message : String(err));
    })
    .finally(() => {
      state.finishedAt = Date.now();
      state.currentCourse = null;
      g.__indexVersion = getIndexVersion() + 1;
      try {
        getDb()
          .insert(schema.syncRuns)
          .values({
            startedAt: state.startedAt ?? Date.now(),
            finishedAt: state.finishedAt,
            status: state.status,
            summary: JSON.stringify({
              indexed: state.indexed,
              unchanged: state.unchanged,
              embedded: state.embedded,
              skipped: state.skipped.slice(0, 200),
              errors: state.errors.slice(0, 50),
            }),
          })
          .run();
      } catch {
        // History is best-effort.
      }
    });

  return { started: true };
}

// ---- run ---------------------------------------------------------------------------

function isFatal(err: unknown): boolean {
  return (
    err instanceof CanvasError &&
    ["unauthorized", "missing_config", "bad_base_url", "rate_limited", "network"].includes(err.code)
  );
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

async function runSync(state: SyncProgress) {
  const db = getDb();
  const courses = await listRawCourses(FRESH);
  state.coursesTotal = courses.length;

  for (const course of courses) {
    db.insert(schema.courses)
      .values({
        id: course.id,
        name: course.name ?? `Course ${course.id}`,
        courseCode: course.course_code ?? "",
        term: course.term?.name ?? null,
      })
      .onConflictDoUpdate({
        target: schema.courses.id,
        set: {
          name: course.name ?? `Course ${course.id}`,
          courseCode: course.course_code ?? "",
          term: course.term?.name ?? null,
        },
      })
      .run();
  }

  for (const course of courses) {
    state.currentCourse = course.course_code || course.name || `Course ${course.id}`;
    state.itemsDone = 0;
    state.itemsTotal = 0;
    try {
      await syncCourse(course, state);
      db.update(schema.courses)
        .set({ lastSyncedAt: Date.now() })
        .where(eq(schema.courses.id, course.id))
        .run();
    } catch (err) {
      if (isFatal(err)) throw err;
      state.errors.push(`${state.currentCourse}: ${describe(err)}`);
    }
    state.coursesDone++;
  }

  await embedPending(state);
}

type Item = {
  sourceType: SourceType;
  canvasId: string;
  title: string;
  url: string | null;
  moduleName?: string | null;
  mimeType?: string | null;
  sizeBytes?: number | null;
  /** Change marker; when it matches the stored value the item is not re-read. */
  version: string | null;
  /** Reason this item cannot be indexed (recorded, shown in the UI). */
  skip?: string;
  load: () => Promise<Section[]>;
};

function hash(text: string): string {
  return createHash("sha1").update(text).digest("hex").slice(0, 16);
}

function rubricText(a: RawAssignment): string {
  if (!a.rubric?.length) return "";
  const lines = a.rubric.map((c) => {
    const ratings = (c.ratings ?? [])
      .map((r) => `${r.points ?? "?"} pts: ${[r.description, r.long_description].filter(Boolean).join(" — ")}`)
      .join("; ");
    const detail = c.long_description ? ` (${htmlToText(c.long_description)})` : "";
    return `• ${c.description ?? "Criterion"}${detail} [${c.points ?? "?"} pts]${ratings ? ` → ${ratings}` : ""}`;
  });
  return `Rubric:\n${lines.join("\n")}`;
}

function assignmentText(a: RawAssignment): string {
  const facts = [
    a.due_at ? `Due: ${new Date(a.due_at).toUTCString()}` : "No due date",
    a.points_possible != null ? `Points: ${a.points_possible}` : null,
    a.submission_types?.length ? `Submission: ${a.submission_types.join(", ")}` : null,
  ].filter(Boolean);
  return [facts.join(" | "), htmlToText(a.description ?? ""), rubricText(a)].filter(Boolean).join("\n\n");
}

/** Try a listing; a 401/403/404 just means that area is hidden for students. */
async function optional<T>(label: string, state: SyncProgress, load: () => Promise<T[]>): Promise<T[]> {
  try {
    return await load();
  } catch (err) {
    if (isFatal(err)) throw err;
    if (!(err instanceof CanvasError && ["forbidden", "not_found"].includes(err.code))) {
      state.errors.push(`${state.currentCourse}: ${label} — ${describe(err)}`);
    }
    return [];
  }
}

async function syncCourse(course: RawCourse, state: SyncProgress) {
  const base = getCanvasConfig().baseUrl;
  const courseId = course.id;
  const maxBytes = getMaxFileBytes();
  const maxMb = Math.round(maxBytes / 1024 / 1024);
  const items: Item[] = [];

  // -- discover ------------------------------------------------------------------
  state.phase = "Reading course structure";

  const [withSyllabus, assignments, modules, pageList, announcements, fileList, discussions, quizzes, frontPage] =
    await Promise.all([
    optional("syllabus", state, async () => [
      await canvasGet<RawCourse>(`/api/v1/courses/${courseId}`, { "include[]": ["syllabus_body"] }, FRESH),
    ]),
    optional("assignments", state, () => listRawAssignments(courseId, FRESH)),
    optional("modules", state, () => listRawModules(courseId, FRESH)),
    optional("pages", state, () => listRawPages(courseId, FRESH)),
    optional("announcements", state, () => listRawAnnouncements([courseId], 180, FRESH)),
    optional("files", state, () => listRawFiles(courseId, FRESH)),
    optional("discussions", state, () => listRawDiscussions(courseId, FRESH)),
    optional("quizzes", state, () => listRawQuizzes(courseId, FRESH)),
    optional("home page", state, async () => [await getRawFrontPage(courseId, FRESH)]),
  ]);

  // Which module does each page/file belong to? (Used in citations.)
  const pageModule = new Map<string, string>();
  const fileModule = new Map<number, string>();
  for (const m of modules) {
    for (const it of m.items ?? []) {
      if (it.type === "Page" && it.page_url) pageModule.set(it.page_url, m.name ?? "Module");
      if (it.type === "File" && it.content_id) fileModule.set(it.content_id, m.name ?? "Module");
    }
  }

  const syllabus = htmlToText(withSyllabus[0]?.syllabus_body ?? "");
  if (syllabus.length > 0) {
    items.push({
      sourceType: "syllabus",
      canvasId: "syllabus",
      title: `${course.course_code ?? course.name ?? "Course"} syllabus`,
      url: `${base}/courses/${courseId}/assignments/syllabus`,
      version: hash(syllabus),
      load: async () => [{ location: null, text: syllabus }],
    });
  }

  for (const a of assignments) {
    if (a.published === false) continue;
    const text = assignmentText(a);
    items.push({
      sourceType: "assignment",
      canvasId: String(a.id),
      title: a.name ?? "Assignment",
      url: a.html_url ?? `${base}/courses/${courseId}/assignments/${a.id}`,
      version: a.updated_at ?? hash(text),
      load: async () => [{ location: null, text }],
    });
  }

  // Pages: the Pages index (when visible), pages reachable through modules, the
  // home page, and pages those link to. Bodies are read once and reused, both
  // for indexing and to find the files and further pages they link to.
  const pages = new Map<string, RawPage | null>();
  for (const p of pageList) pages.set(p.url, p);
  for (const url of pageModule.keys()) if (!pages.has(url)) pages.set(url, null);
  const pageBodies = new Map<string, Promise<string>>();
  if (frontPage[0]?.url) {
    if (!pages.has(frontPage[0].url)) pages.set(frontPage[0].url, frontPage[0]);
    pageBodies.set(frontPage[0].url, Promise.resolve(frontPage[0].body ?? ""));
  }
  const pageBody = (pageUrl: string) => {
    let body = pageBodies.get(pageUrl);
    if (!body) {
      body = canvasGet<RawPage>(`/api/v1/courses/${courseId}/pages/${encodeURIComponent(pageUrl)}`, {}, FRESH).then(
        (page) => {
          // Pages found only through a link arrive here first: keep their real title and date.
          if (!pages.get(pageUrl)) pages.set(pageUrl, { ...page, url: pageUrl });
          return page.body ?? "";
        },
      );
      pageBodies.set(pageUrl, body);
    }
    return body;
  };

  state.phase = "Opening pages";
  const syllabusHtml = withSyllabus[0]?.syllabus_body ?? "";
  const scannedPages: Array<{ title: string; body: string }> = [];
  const titleOf = (slug: string) => pages.get(slug)?.title ?? slug.replace(/-/g, " ");
  // Start from pages linked in the syllabus, then follow page-to-page links.
  let frontier = [...pages.keys()];
  for (const slug of extractPageSlugs(syllabusHtml, courseId)) {
    if (!pages.has(slug)) {
      pages.set(slug, null);
      frontier.push(slug);
    }
  }
  while (frontier.length > 0 && scannedPages.length < MAX_PAGES_SCANNED) {
    const batch = frontier.slice(0, MAX_PAGES_SCANNED - scannedPages.length);
    frontier = [];
    const bodies = await Promise.all(
      batch.map(async (slug) => {
        try {
          return await pageBody(slug);
        } catch (err) {
          if (isFatal(err)) throw err;
          return null;
        }
      }),
    );
    bodies.forEach((body, i) => {
      const slug = batch[i];
      if (body === null) {
        // A link to a page that does not exist or is not published.
        if (!pageList.some((p) => p.url === slug) && !pageModule.has(slug)) pages.delete(slug);
        return;
      }
      scannedPages.push({ title: titleOf(slug), body });
      for (const linked of extractPageSlugs(body, courseId)) {
        if (!pages.has(linked)) {
          pages.set(linked, null);
          frontier.push(linked);
        }
      }
    });
  }

  for (const [pageUrl, listed] of pages) {
    items.push({
      sourceType: "page",
      canvasId: pageUrl,
      title: listed?.title ?? pageUrl.replace(/-/g, " "),
      url: listed?.html_url ?? `${base}/courses/${courseId}/pages/${pageUrl}`,
      moduleName: pageModule.get(pageUrl) ?? null,
      // Unknown for pages found only through links, which forces a (cheap) re-read.
      version: listed?.updated_at ?? null,
      load: async () => [{ location: null, text: htmlToText(await pageBody(pageUrl)) }],
    });
  }

  for (const a of announcements) {
    const text = htmlToText(a.message ?? "");
    items.push({
      sourceType: "announcement",
      canvasId: String(a.id),
      title: a.title ?? "Announcement",
      url: a.html_url ?? null,
      version: `${a.posted_at ?? ""}:${hash(text)}`,
      load: async () => [
        { location: null, text: `${a.posted_at ? `Posted ${new Date(a.posted_at).toUTCString()}\n\n` : ""}${text}` },
      ],
    });
  }

  // Files: the Files tab (when visible) plus files linked from modules, the
  // syllabus, assignments, pages and announcements. Instructors often hide the
  // Files tab, in which case the links are the only way to find them.
  state.phase = "Looking for linked files";
  const linked = collectLinkedFiles({
    modules,
    syllabusHtml,
    assignments,
    pages: scannedPages,
    announcements,
    discussions,
    quizzes,
  });
  const files = new Map<number, RawFile>();
  for (const f of fileList) files.set(f.id, f);
  const missingIds = [...linked.keys()].filter((id) => !files.has(id)).slice(0, MAX_LINKED_FILES);
  const extra = await Promise.all(missingIds.map((id) => fetchFileMeta(courseId, id, FRESH)));
  for (const f of extra) if (f) files.set(f.id, f);

  for (const f of files.values()) {
    const name = f.display_name ?? f.filename ?? `File ${f.id}`;
    const kind = detectFileKind(name, f["content-type"]);
    if (!kind) continue; // images, video, archives… not indexable
    const size = f.size ?? 0;
    const item: Item = {
      sourceType: "file",
      canvasId: String(f.id),
      title: name,
      url: `${base}/courses/${courseId}/files/${f.id}`,
      moduleName: fileModule.get(f.id) ?? linked.get(f.id)?.foundIn ?? null,
      mimeType: f["content-type"] ?? null,
      sizeBytes: size,
      version: f.updated_at ?? f.modified_at ?? null,
      load: async () => extractFile(kind, await canvasDownload(f.url!, maxBytes)),
    };
    if (size > maxBytes) {
      item.skip = `Larger than ${maxMb} MB (${(size / 1024 / 1024).toFixed(0)} MB)`;
    } else if (!f.url || f.locked_for_user) {
      item.skip = "Locked by the instructor";
    }
    items.push(item);
  }

  // -- index ----------------------------------------------------------------------
  state.itemsTotal = items.length;
  const seen: string[] = [];

  for (const item of items) {
    const label =
      item.sourceType === "file" ? `Reading ${item.title}` : `Indexing ${item.sourceType}s`;
    state.phase = label;
    seen.push(docId(courseId, item));
    try {
      await indexItem(courseId, item, state);
    } catch (err) {
      if (isFatal(err)) throw err;
      recordOutcome(courseId, item, "error", describe(err));
      state.skipped.push({ course: state.currentCourse ?? "", title: item.title, reason: describe(err) });
    }
    state.itemsDone++;
  }

  // Drop documents that no longer exist in Canvas.
  const db = getDb();
  const stale = db
    .select({ id: schema.documents.id })
    .from(schema.documents)
    .where(
      seen.length > 0
        ? and(eq(schema.documents.courseId, courseId), notInArray(schema.documents.id, seen))
        : eq(schema.documents.courseId, courseId),
    )
    .all();
  for (const row of stale) removeDocument(row.id);
}

function docId(courseId: number, item: Pick<Item, "sourceType" | "canvasId">): string {
  return `${courseId}:${item.sourceType}:${item.canvasId}`;
}

function removeDocument(id: string) {
  const db = getDb();
  db.transaction((tx) => {
    tx.delete(schema.chunks).where(eq(schema.chunks.documentId, id)).run();
    tx.delete(schema.documents).where(eq(schema.documents.id, id)).run();
  });
}

/** Store a skipped/failed item so the UI can explain why it is not searchable. */
function recordOutcome(courseId: number, item: Item, status: "skipped" | "error", detail: string) {
  const db = getDb();
  const id = docId(courseId, item);
  const row = {
    id,
    courseId,
    sourceType: item.sourceType,
    canvasId: item.canvasId,
    title: item.title,
    url: item.url,
    moduleName: item.moduleName ?? null,
    mimeType: item.mimeType ?? null,
    sizeBytes: item.sizeBytes ?? null,
    canvasUpdatedAt: item.version,
    status,
    statusDetail: detail.slice(0, 300),
    chunkCount: 0,
    charCount: 0,
    indexedAt: Date.now(),
  };
  db.transaction((tx) => {
    tx.delete(schema.chunks).where(eq(schema.chunks.documentId, id)).run();
    tx.insert(schema.documents)
      .values(row)
      .onConflictDoUpdate({ target: schema.documents.id, set: row })
      .run();
  });
}

async function indexItem(courseId: number, item: Item, state: SyncProgress) {
  const db = getDb();
  const id = docId(courseId, item);
  const course = state.currentCourse ?? "";

  const existing = db.select().from(schema.documents).where(eq(schema.documents.id, id)).get();
  const sameVersion = !!item.version && existing?.canvasUpdatedAt === item.version;

  if (item.skip) {
    if (!(sameVersion && existing?.status === "skipped")) recordOutcome(courseId, item, "skipped", item.skip);
    state.skipped.push({ course, title: item.title, reason: item.skip });
    return;
  }
  if (sameVersion && existing?.status === "indexed") {
    state.unchanged++;
    return;
  }

  const sections = await item.load();
  const chunks = chunkSections(sections);
  if (chunks.length === 0) {
    // Typically a scanned PDF (images only) or an empty page.
    if (item.sourceType === "file") {
      const reason = "No extractable text (scanned or image-only file?)";
      recordOutcome(courseId, item, "skipped", reason);
      state.skipped.push({ course, title: item.title, reason });
    } else if (existing) {
      removeDocument(id);
    }
    return;
  }

  const row = {
    id,
    courseId,
    sourceType: item.sourceType,
    canvasId: item.canvasId,
    title: item.title,
    url: item.url,
    moduleName: item.moduleName ?? null,
    mimeType: item.mimeType ?? null,
    sizeBytes: item.sizeBytes ?? null,
    canvasUpdatedAt: item.version,
    status: "indexed",
    statusDetail: null,
    chunkCount: chunks.length,
    charCount: chunks.reduce((n, c) => n + c.text.length, 0),
    indexedAt: Date.now(),
  };

  db.transaction((tx) => {
    tx.delete(schema.chunks).where(eq(schema.chunks.documentId, id)).run();
    tx.insert(schema.documents)
      .values(row)
      .onConflictDoUpdate({ target: schema.documents.id, set: row })
      .run();
    for (let i = 0; i < chunks.length; i += 200) {
      tx.insert(schema.chunks)
        .values(
          chunks.slice(i, i + 200).map((c, j) => ({
            documentId: id,
            courseId,
            ordinal: i + j,
            location: c.location,
            title: item.title,
            content: c.text,
          })),
        )
        .run();
    }
  });
  state.indexed++;
}

/** Embed any chunks that do not have a vector yet (new chunks, or a key added later). */
async function embedPending(state: SyncProgress) {
  if (!embeddingsAvailable()) return;
  const db = getDb();
  state.currentCourse = null;
  state.phase = "Creating embeddings";

  const pending = () =>
    db
      .select({ id: schema.chunks.id, title: schema.chunks.title, content: schema.chunks.content })
      .from(schema.chunks)
      .where(isNull(schema.chunks.embedding))
      .limit(64)
      .all();

  state.itemsDone = 0;
  state.itemsTotal =
    db.select({ n: sql<number>`count(*)` }).from(schema.chunks).where(isNull(schema.chunks.embedding)).get()?.n ?? 0;

  for (let batch = pending(); batch.length > 0; batch = pending()) {
    try {
      const vectors = await embedTexts(batch.map((c) => `${c.title}\n\n${c.content}`));
      db.transaction((tx) => {
        batch.forEach((c, i) => {
          tx.update(schema.chunks)
            .set({ embedding: toBlob(vectors[i]), embeddingModel: EMBEDDING_MODEL })
            .where(eq(schema.chunks.id, c.id))
            .run();
        });
      });
      state.embedded += batch.length;
      state.itemsDone += batch.length;
    } catch (err) {
      // Keyword search still works, so report and move on.
      state.errors.push(`Embeddings stopped (keyword search still works): ${describe(err)}`);
      state.embeddings = "none";
      return;
    }
  }
}

// ---- stats --------------------------------------------------------------------------

export function getIndexStats(): IndexStats {
  const db = getDb();
  const perCourse = db
    .select({
      id: schema.courses.id,
      name: schema.courses.name,
      courseCode: schema.courses.courseCode,
      lastSyncedAt: schema.courses.lastSyncedAt,
      // Raw column references: Drizzle drops the table prefix inside single-table selects.
      documents: sql<number>`(select count(*) from documents d where d.course_id = courses.id and d.status = 'indexed')`,
      chunks: sql<number>`(select count(*) from chunks c where c.course_id = courses.id)`,
    })
    .from(schema.courses)
    .orderBy(schema.courses.name)
    .all();

  const embedded =
    db
      .select({ n: sql<number>`count(*)` })
      .from(schema.chunks)
      .where(sql`${schema.chunks.embedding} is not null`)
      .get()?.n ?? 0;

  const synced = perCourse.map((c) => c.lastSyncedAt ?? 0);
  return {
    documents: perCourse.reduce((n, c) => n + c.documents, 0),
    chunks: perCourse.reduce((n, c) => n + c.chunks, 0),
    embeddedChunks: embedded,
    lastSyncedAt: synced.length ? Math.max(...synced) || null : null,
    courses: perCourse,
  };
}
