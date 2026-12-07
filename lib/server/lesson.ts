import "server-only";

import { eq } from "drizzle-orm";
import type { ChatFocus, LessonInfo } from "@/lib/types";
import { canvasDownload, getCanvasConfig } from "./canvas/client";
import { fetchFileMeta } from "./canvas/service";
import { getDb, schema } from "./db";
import { HttpError } from "./http";
import { getMaxFileBytes } from "./settings";
import { detectFileKind, extractFile, readPdf, type Section } from "./sync/extract";

/**
 * Lessons: "teach me this file". Unlike normal chat, which retrieves a few
 * matching passages, a lesson gives the model the whole file. PDFs are sent
 * as PDFs so formulas, figures and handwritten notes are read directly.
 */

/** Provider limits for a PDF attached to a request, with some headroom. */
const NATIVE_PDF_MAX_BYTES = 20 * 1024 * 1024;
const NATIVE_PDF_MAX_PAGES = 100;
const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
/** Roughly 60k tokens of extracted text. */
const TEXT_MAX_CHARS = 240_000;

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];

export type LessonMaterial = {
  name: string;
  /** Canvas page for the file, used in citations. */
  url: string;
  /** How the file reaches the model. */
  mode: "pdf" | "image" | "text";
  data?: Buffer;
  mediaType?: string;
  text?: string;
  pageCount: number | null;
  /** A limitation the tutor should know about and mention when relevant. */
  note: string | null;
};

type CacheEntry = { at: number; key: string; material: LessonMaterial };
const CACHE_TTL_MS = 20 * 60_000;
const CACHE_MAX = 4;
const g = globalThis as unknown as { __lessonCache?: CacheEntry[] };

function sectionsToText(sections: Section[]): string {
  return sections
    .map((s) => (s.location ? `[${s.location}]\n${s.text}` : s.text))
    .join("\n\n")
    .trim();
}

function capText(text: string): { text: string; truncated: boolean } {
  if (text.length <= TEXT_MAX_CHARS) return { text, truncated: false };
  return { text: text.slice(0, TEXT_MAX_CHARS), truncated: true };
}

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/** Download a course file and prepare it for the model. Cached briefly, since every turn of a lesson needs it. */
export async function loadLessonMaterial(courseId: number, fileId: number): Promise<LessonMaterial> {
  const meta = await fetchFileMeta(courseId, fileId);
  if (!meta) {
    throw new HttpError(404, "Canvas would not open that file. It may have been removed or is not released yet.", "not_found");
  }
  const name = meta.display_name ?? meta.filename ?? `File ${fileId}`;
  const type = (meta["content-type"] ?? "").toLowerCase();
  const size = meta.size ?? 0;
  if (!meta.url || meta.locked_for_user) {
    throw new HttpError(403, `"${name}" is locked by the instructor, so it cannot be read yet.`, "forbidden");
  }

  const key = `${courseId}:${fileId}:${meta.updated_at ?? meta.modified_at ?? ""}:${size}`;
  const cache = (g.__lessonCache ??= []);
  const now = Date.now();
  const hit = cache.find((e) => e.key === key && now - e.at < CACHE_TTL_MS);
  if (hit) {
    hit.at = now;
    return hit.material;
  }

  const kind = detectFileKind(name, type);
  const isImage = IMAGE_TYPES.includes(type);
  if (!kind && !isImage) {
    throw new HttpError(
      415,
      `"${name}" is not a file type the tutor can read. Lessons work with PDF, Word, PowerPoint, text and image files.`,
      "unsupported_media_type",
    );
  }
  const maxBytes = getMaxFileBytes();
  if (size > maxBytes) {
    throw new HttpError(
      413,
      `"${name}" is ${mb(size)}, above the ${Math.round(maxBytes / 1024 / 1024)} MB limit. Raise "Skip files larger than" in Settings to read it.`,
      "too_large",
    );
  }

  const data = await canvasDownload(meta.url, maxBytes);
  const url = `${getCanvasConfig().baseUrl}/courses/${courseId}/files/${fileId}`;
  let material: LessonMaterial;

  if (isImage && !kind) {
    if (data.length > IMAGE_MAX_BYTES) {
      throw new HttpError(413, `"${name}" is too large an image to read (${mb(data.length)}).`, "too_large");
    }
    material = { name, url, mode: "image", data, mediaType: type, pageCount: null, note: null };
  } else if (kind === "pdf") {
    const { sections, pageCount } = await readPdf(data).catch(() => ({ sections: [] as Section[], pageCount: 0 }));
    if (data.length <= NATIVE_PDF_MAX_BYTES && pageCount <= NATIVE_PDF_MAX_PAGES) {
      material = { name, url, mode: "pdf", data, mediaType: "application/pdf", pageCount: pageCount || null, note: null };
    } else {
      const { text, truncated } = capText(sectionsToText(sections));
      if (text.length < 200) {
        throw new HttpError(
          413,
          `"${name}" is a scanned PDF that is too large to read in one go (${pageCount} pages, ${mb(data.length)}). Split it into parts of up to ${NATIVE_PDF_MAX_PAGES} pages.`,
          "too_large",
        );
      }
      material = {
        name,
        url,
        mode: "text",
        text,
        pageCount,
        note: `This PDF is long (${pageCount} pages), so you only have its extracted text: figures, diagrams and handwriting are missing${
          truncated ? ", and the text was cut off before the end of the file" : ""
        }.`,
      };
    }
  } else {
    const sections = await extractFile(kind!, data);
    const { text, truncated } = capText(sectionsToText(sections));
    if (!text) throw new HttpError(422, `No readable text was found in "${name}".`, "unreadable");
    material = {
      name,
      url,
      mode: "text",
      text,
      pageCount: null,
      note: truncated ? "The file is very long; the text was cut off before the end." : null,
    };
  }

  cache.unshift({ at: now, key, material });
  cache.length = Math.min(cache.length, CACHE_MAX);
  return material;
}

// ---- progress ------------------------------------------------------------------------

const lessonId = (courseId: number, fileId: number) => `${courseId}:${fileId}`;

export function listLessons(courseId: number): LessonInfo[] {
  return getDb()
    .select({
      fileId: schema.lessons.fileId,
      title: schema.lessons.title,
      status: schema.lessons.status,
      conversationId: schema.lessons.conversationId,
      updatedAt: schema.lessons.updatedAt,
    })
    .from(schema.lessons)
    .where(eq(schema.lessons.courseId, courseId))
    .all()
    .map((l) => ({ ...l, status: l.status === "done" ? "done" : "in_progress" }));
}

/** The file a saved chat is a lesson on, so reopening it from History keeps the file attached. */
export function lessonForConversation(conversationId: string): ChatFocus | null {
  const row = getDb().select().from(schema.lessons).where(eq(schema.lessons.conversationId, conversationId)).get();
  return row ? { courseId: row.courseId, fileId: row.fileId, name: row.title } : null;
}

/** Called after each lesson turn: creates the lesson or points it at the current chat. */
export function recordLessonTurn(focus: ChatFocus, conversationId: string) {
  const now = Date.now();
  getDb()
    .insert(schema.lessons)
    .values({
      id: lessonId(focus.courseId, focus.fileId),
      courseId: focus.courseId,
      fileId: focus.fileId,
      title: focus.name,
      conversationId,
      status: "in_progress",
      startedAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: schema.lessons.id,
      set: { title: focus.name, conversationId, updatedAt: now },
    })
    .run();
}

export function setLessonDone(focus: ChatFocus, done: boolean) {
  const now = Date.now();
  const status = done ? "done" : "in_progress";
  getDb()
    .insert(schema.lessons)
    .values({
      id: lessonId(focus.courseId, focus.fileId),
      courseId: focus.courseId,
      fileId: focus.fileId,
      title: focus.name,
      conversationId: null,
      status,
      startedAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({ target: schema.lessons.id, set: { status, updatedAt: now } })
    .run();
}

/** Keep the progress mark when the chat behind a lesson is deleted. */
export function detachLessonConversation(conversationId: string) {
  getDb()
    .update(schema.lessons)
    .set({ conversationId: null })
    .where(eq(schema.lessons.conversationId, conversationId))
    .run();
}
