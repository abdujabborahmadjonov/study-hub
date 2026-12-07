import type { Section } from "./extract";

export type Chunk = { location: string | null; text: string };

const TARGET_CHARS = 1200;
const OVERLAP_CHARS = 150;
/** Hard cap so one enormous textbook cannot swamp the index. */
export const MAX_DOCUMENT_CHARS = 2_000_000;

/** Split an over-long block on sentence, then word, boundaries. */
function splitLong(text: string): string[] {
  if (text.length <= TARGET_CHARS) return [text];
  const pieces: string[] = [];
  let rest = text;
  while (rest.length > TARGET_CHARS) {
    const window = rest.slice(0, TARGET_CHARS);
    let cut = Math.max(window.lastIndexOf(". "), window.lastIndexOf("? "), window.lastIndexOf("! "));
    if (cut < TARGET_CHARS * 0.5) cut = window.lastIndexOf(" ");
    if (cut < TARGET_CHARS * 0.5) cut = TARGET_CHARS - 1;
    pieces.push(rest.slice(0, cut + 1).trim());
    rest = rest.slice(cut + 1);
  }
  if (rest.trim()) pieces.push(rest.trim());
  return pieces;
}

function rangeLabel(first: string | null, last: string | null): string | null {
  if (!first) return null;
  if (!last || first === last) return first;
  // "p. 3" + "p. 5" -> "p. 3–5"; "slide 2" + "slide 4" -> "slides 2–4"
  const a = first.match(/^(\D+?)\s*(\d+)$/);
  const b = last.match(/^(\D+?)\s*(\d+)$/);
  if (a && b && a[1] === b[1]) {
    const unit = a[1] === "slide" ? "slides" : a[1];
    return `${unit} ${a[2]}–${b[2]}`;
  }
  return `${first} – ${last}`;
}

/**
 * Pack sections into ~1200-character chunks with a small overlap, keeping track
 * of which pages/slides each chunk covers so answers can cite them.
 */
export function chunkSections(sections: Section[]): Chunk[] {
  const chunks: Chunk[] = [];
  let buffer = "";
  let first: string | null = null;
  let last: string | null = null;
  let budget = MAX_DOCUMENT_CHARS;
  /** True when the buffer holds text that is not just carried-over overlap. */
  let fresh = false;

  const flush = () => {
    const text = buffer.trim();
    if (text.length > 0) chunks.push({ location: rangeLabel(first, last), text });
    // Carry a tail forward so sentences spanning a boundary stay retrievable.
    buffer = text.length > OVERLAP_CHARS * 2 ? text.slice(-OVERLAP_CHARS).replace(/^\S*\s/, "") : "";
    first = buffer ? last : null;
    fresh = false;
  };

  for (const section of sections) {
    if (budget <= 0) break;
    const text = section.text.slice(0, budget);
    budget -= text.length;

    for (const paragraph of text.split(/\n{2,}/)) {
      for (const piece of splitLong(paragraph.trim())) {
        if (!piece) continue;
        if (fresh && buffer.length + piece.length + 2 > TARGET_CHARS) flush();
        if (!first) first = section.location;
        last = section.location;
        buffer = buffer ? `${buffer}\n\n${piece}` : piece;
        fresh = true;
      }
    }
  }
  // Final flush, unless all that is left is overlap from the previous chunk.
  const tail = buffer.trim();
  if (tail && fresh) chunks.push({ location: rangeLabel(first, last), text: tail });
  return chunks;
}
