import { sql } from "drizzle-orm";
import {
  blob,
  index,
  integer,
  sqliteTable,
  text,
} from "drizzle-orm/sqlite-core";

/**
 * Local SQLite schema (data/canvas.db).
 *
 * The full-text index `chunks_fts` is an FTS5 virtual table that Drizzle cannot
 * model, so it lives in a hand-written migration (drizzle/0001_fts.sql) and is
 * kept in sync with `chunks` through triggers.
 */

/** Key/value overrides entered in the Settings modal (fall back to .env.local). */
export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

/** Courses that have been synced at least once. */
export const courses = sqliteTable("courses", {
  id: integer("id").primaryKey(),
  name: text("name").notNull(),
  courseCode: text("course_code").notNull(),
  term: text("term"),
  lastSyncedAt: integer("last_synced_at"),
});

/** One row per synced Canvas item (syllabus, assignment, page, announcement, file). */
export const documents = sqliteTable(
  "documents",
  {
    /** `${courseId}:${sourceType}:${canvasId}` */
    id: text("id").primaryKey(),
    courseId: integer("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    sourceType: text("source_type").notNull(),
    canvasId: text("canvas_id").notNull(),
    title: text("title").notNull(),
    url: text("url"),
    moduleName: text("module_name"),
    mimeType: text("mime_type"),
    sizeBytes: integer("size_bytes"),
    /** Canvas `updated_at` / `modified_at`, used to skip unchanged items. */
    canvasUpdatedAt: text("canvas_updated_at"),
    /** indexed | skipped | error */
    status: text("status").notNull(),
    statusDetail: text("status_detail"),
    chunkCount: integer("chunk_count").notNull().default(0),
    charCount: integer("char_count").notNull().default(0),
    indexedAt: integer("indexed_at").notNull(),
  },
  (t) => [
    index("documents_course_idx").on(t.courseId),
    index("documents_updated_idx").on(t.canvasUpdatedAt),
  ],
);

/** Retrieval units. `embedding` is a Float32Array stored as a BLOB (optional). */
export const chunks = sqliteTable(
  "chunks",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    documentId: text("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    courseId: integer("course_id").notNull(),
    ordinal: integer("ordinal").notNull(),
    /** Human-readable position, e.g. "p. 4" or "slides 2–5". */
    location: text("location"),
    title: text("title").notNull(),
    content: text("content").notNull(),
    embedding: blob("embedding", { mode: "buffer" }),
    embeddingModel: text("embedding_model"),
  },
  (t) => [
    index("chunks_document_idx").on(t.documentId),
    index("chunks_course_idx").on(t.courseId),
  ],
);

export const conversations = sqliteTable("conversations", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  /** "all" or a Canvas course id. */
  courseScope: text("course_scope").notNull().default("all"),
  provider: text("provider"),
  model: text("model"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const messages = sqliteTable(
  "messages",
  {
    id: text("id").primaryKey(),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    ordinal: integer("ordinal").notNull(),
    role: text("role").notNull(),
    /** JSON-encoded AI SDK UIMessage parts. */
    parts: text("parts").notNull(),
    /** JSON-encoded message metadata (model, cited sources). */
    metadata: text("metadata"),
    createdAt: integer("created_at")
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => [index("messages_conversation_idx").on(t.conversationId, t.ordinal)],
);

/** One row per course file the student has started (or finished) a lesson on. */
export const lessons = sqliteTable(
  "lessons",
  {
    /** `${courseId}:${fileId}` */
    id: text("id").primaryKey(),
    courseId: integer("course_id").notNull(),
    fileId: integer("file_id").notNull(),
    title: text("title").notNull(),
    /** The chat the lesson runs in; null if that chat was deleted. */
    conversationId: text("conversation_id"),
    /** in_progress | done */
    status: text("status").notNull().default("in_progress"),
    startedAt: integer("started_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [index("lessons_course_idx").on(t.courseId), index("lessons_conversation_idx").on(t.conversationId)],
);

/** History of "Sync & Index" runs. */
export const syncRuns = sqliteTable("sync_runs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  startedAt: integer("started_at").notNull(),
  finishedAt: integer("finished_at"),
  status: text("status").notNull(),
  /** JSON summary: counts, skipped files, errors. */
  summary: text("summary"),
});
