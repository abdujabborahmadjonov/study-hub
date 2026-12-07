import "server-only";

import type { SourceType } from "@/lib/types";
import { embedTexts, embeddingsAvailable, fromBlob } from "./ai";
import { getSqlite } from "./db";
import { getIndexVersion } from "./sync/job";

/**
 * Hybrid retrieval over the local index.
 *
 *  1. Keyword: SQLite FTS5 with BM25 ranking. Always available, needs no API key.
 *  2. Semantic: cosine similarity over OpenAI embeddings, when OPENAI_API_KEY is
 *     set and the chunks were embedded during sync.
 *
 * Both rankings are merged with reciprocal-rank fusion.
 */

export type SearchHit = {
  chunkId: number;
  documentId: string;
  courseId: number;
  courseCode: string;
  courseName: string;
  sourceType: SourceType;
  title: string;
  location: string | null;
  moduleName: string | null;
  url: string | null;
  content: string;
};

export type SearchResult = { hits: SearchHit[]; mode: "hybrid" | "keyword" | "none" };

const STOPWORDS = new Set(
  "a an and are as at be but by can do does for from how i in is it me my of on or our so than that the their them then there these this to was we what when where which who why will with you your about into over please tell give show make create explain".split(
    " ",
  ),
);

const SELECT_HIT = `
  SELECT c.id AS chunkId, c.document_id AS documentId, c.course_id AS courseId,
         co.course_code AS courseCode, co.name AS courseName,
         d.source_type AS sourceType, d.title AS title, c.location AS location,
         d.module_name AS moduleName, d.url AS url, c.content AS content
  FROM chunks c
  JOIN documents d ON d.id = c.document_id
  JOIN courses co ON co.id = c.course_id`;

/** Turn free text into a safe FTS5 query: quoted terms joined with OR. */
function toFtsQuery(query: string): string | null {
  const terms = (query.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? []).filter((t) => !STOPWORDS.has(t));
  const unique = [...new Set(terms)].slice(0, 24);
  if (unique.length === 0) return null;
  return unique.map((t) => `"${t.replace(/"/g, "")}"`).join(" OR ");
}

function keywordSearch(query: string, courseId: number | null, limit: number): SearchHit[] {
  const fts = toFtsQuery(query);
  if (!fts) return [];
  const sqlite = getSqlite();
  // bm25() weights: title matches count 4x a body match. Lower is better.
  const stmt = sqlite.prepare(`
    ${SELECT_HIT}
    JOIN chunks_fts ON chunks_fts.rowid = c.id
    WHERE chunks_fts MATCH @fts AND (@courseId IS NULL OR c.course_id = @courseId)
    ORDER BY bm25(chunks_fts, 4.0, 1.0)
    LIMIT @limit`);
  return stmt.all({ fts, courseId, limit }) as SearchHit[];
}

// ---- semantic ------------------------------------------------------------------------

type VectorRow = { id: number; vector: Float32Array; norm: number };
type VectorCache = { version: number; key: string; rows: VectorRow[] };
const vectorCache = globalThis as unknown as { __vectorCache?: VectorCache };

function loadVectors(courseId: number | null): VectorRow[] {
  const key = String(courseId ?? "all");
  const version = getIndexVersion();
  const hit = vectorCache.__vectorCache;
  if (hit && hit.version === version && hit.key === key) return hit.rows;

  const rows = getSqlite()
    .prepare(
      `SELECT id, embedding FROM chunks
       WHERE embedding IS NOT NULL AND (@courseId IS NULL OR course_id = @courseId)`,
    )
    .all({ courseId }) as Array<{ id: number; embedding: Buffer }>;

  const vectors = rows.map((r) => {
    const vector = fromBlob(r.embedding);
    let sum = 0;
    for (let i = 0; i < vector.length; i++) sum += vector[i] * vector[i];
    return { id: r.id, vector, norm: Math.sqrt(sum) || 1 };
  });
  vectorCache.__vectorCache = { version, key, rows: vectors };
  return vectors;
}

async function semanticSearch(query: string, courseId: number | null, limit: number): Promise<number[]> {
  const rows = loadVectors(courseId);
  if (rows.length === 0) return [];
  const [q] = await embedTexts([query]);
  let qNorm = 0;
  for (let i = 0; i < q.length; i++) qNorm += q[i] * q[i];
  qNorm = Math.sqrt(qNorm) || 1;

  const scored = rows
    .filter((r) => r.vector.length === q.length)
    .map((r) => {
      let dot = 0;
      for (let i = 0; i < q.length; i++) dot += q[i] * r.vector[i];
      return { id: r.id, score: dot / (qNorm * r.norm) };
    });
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => s.id);
}

function hitsByIds(ids: number[]): Map<number, SearchHit> {
  if (ids.length === 0) return new Map();
  const rows = getSqlite()
    .prepare(`${SELECT_HIT} WHERE c.id IN (${ids.map(() => "?").join(",")})`)
    .all(...ids) as SearchHit[];
  return new Map(rows.map((r) => [r.chunkId, r]));
}

/** Most recently changed lecture material, for "this week's lectures"-style questions. */
function recentHits(courseId: number | null, days: number, limit: number): SearchHit[] {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  return getSqlite()
    .prepare(
      `${SELECT_HIT}
       WHERE d.status = 'indexed' AND d.source_type IN ('file', 'page', 'announcement')
         AND d.canvas_updated_at >= @since AND c.ordinal < 3
         AND (@courseId IS NULL OR c.course_id = @courseId)
       ORDER BY d.canvas_updated_at DESC, c.ordinal ASC
       LIMIT @limit`,
    )
    .all({ since, courseId, limit }) as SearchHit[];
}

const RECENCY_HINT = /\b(this|last|past) week\b|\brecent(ly)?\b|\blatest\b|\b(today|yesterday)('s)?\b|\blast (lecture|class)\b/i;

export async function searchIndex(
  query: string,
  opts: { courseId?: number | null; limit?: number } = {},
): Promise<SearchResult> {
  const courseId = opts.courseId ?? null;
  const limit = opts.limit ?? 10;
  const POOL = 40;

  const keyword = keywordSearch(query, courseId, POOL);
  let semanticIds: number[] = [];
  let mode: SearchResult["mode"] = "keyword";

  if (embeddingsAvailable()) {
    try {
      semanticIds = await semanticSearch(query, courseId, POOL);
      if (semanticIds.length > 0) mode = "hybrid";
    } catch {
      // A bad or rate-limited OpenAI key must not break chat; fall back to keywords.
      semanticIds = [];
    }
  }

  // Reciprocal-rank fusion.
  const K = 60;
  const scores = new Map<number, number>();
  keyword.forEach((h, i) => scores.set(h.chunkId, (scores.get(h.chunkId) ?? 0) + 1 / (K + i + 1)));
  semanticIds.forEach((id, i) => scores.set(id, (scores.get(id) ?? 0) + 1 / (K + i + 1)));

  const known = new Map(keyword.map((h) => [h.chunkId, h]));
  const missing = semanticIds.filter((id) => !known.has(id));
  for (const [id, hit] of hitsByIds(missing)) known.set(id, hit);

  const ranked = [...scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([id]) => known.get(id))
    .filter((h): h is SearchHit => !!h);

  // Keep answers grounded in several sources rather than one long document.
  const perDocument = new Map<string, number>();
  const hits: SearchHit[] = [];
  const take = (h: SearchHit, cap: number) => {
    if (hits.length >= limit || hits.some((x) => x.chunkId === h.chunkId)) return;
    const used = perDocument.get(h.documentId) ?? 0;
    if (used >= cap) return;
    perDocument.set(h.documentId, used + 1);
    hits.push(h);
  };

  const wantsRecent = RECENCY_HINT.test(query);
  if (wantsRecent) recentHits(courseId, 10, Math.ceil(limit / 2)).forEach((h) => take(h, 2));
  ranked.forEach((h) => take(h, 3));
  // Nothing matched (a vague question such as "what should I study?"): fall back to
  // the newest material so the model still has something concrete to work from.
  if (hits.length === 0) recentHits(courseId, 21, limit).forEach((h) => take(h, 2));

  return { hits, mode: hits.length === 0 ? "none" : mode };
}
