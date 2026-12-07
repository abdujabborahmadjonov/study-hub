import "server-only";

import { decodeEntities, normalizeWhitespace } from "../text";

/** A piece of a document with an optional human-readable position ("p. 3"). */
export type Section = { location: string | null; text: string };

export type FileKind = "pdf" | "docx" | "pptx" | "text";

const TEXT_EXTENSIONS = ["txt", "md", "markdown", "csv", "tex", "rtf"];

/** Decide whether (and how) a Canvas file can be indexed. */
export function detectFileKind(name: string, contentType: string | undefined): FileKind | null {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  const type = (contentType ?? "").toLowerCase();
  if (ext === "pdf" || type === "application/pdf") return "pdf";
  if (ext === "docx" || type.includes("wordprocessingml")) return "docx";
  if (ext === "pptx" || type.includes("presentationml")) return "pptx";
  if (TEXT_EXTENSIONS.includes(ext) || type.startsWith("text/plain") || type === "text/markdown") {
    return "text";
  }
  return null;
}

export async function extractFile(kind: FileKind, data: Buffer): Promise<Section[]> {
  switch (kind) {
    case "pdf":
      return extractPdf(data);
    case "docx":
      return extractDocx(data);
    case "pptx":
      return extractPptx(data);
    case "text":
      return [{ location: null, text: normalizeWhitespace(data.toString("utf8")) }];
  }
}

/** Text per page, plus the real page count (scanned pages have no text). */
export async function readPdf(data: Buffer): Promise<{ sections: Section[]; pageCount: number }> {
  const { PDFParse } = await import("pdf-parse");
  const parser = new PDFParse({ data: new Uint8Array(data) });
  try {
    const result = await parser.getText();
    const pages = result.pages
      .map((p) => ({ location: `p. ${p.num}`, text: normalizeWhitespace(p.text) }))
      .filter((p) => p.text.length > 0);
    const sections = pages.length > 0 ? pages : [{ location: null, text: normalizeWhitespace(result.text ?? "") }];
    return { sections, pageCount: result.pages.length };
  } finally {
    await parser.destroy().catch(() => {});
  }
}

async function extractPdf(data: Buffer): Promise<Section[]> {
  return (await readPdf(data)).sections;
}

async function extractDocx(data: Buffer): Promise<Section[]> {
  const mammoth = await import("mammoth");
  const result = await mammoth.extractRawText({ buffer: data });
  return [{ location: null, text: normalizeWhitespace(result.value) }];
}

/** PPTX is a zip of slide XML; pull the text runs (<a:t>) out of each slide. */
async function extractPptx(data: Buffer): Promise<Section[]> {
  const JSZip = (await import("jszip")).default;
  const zip = await JSZip.loadAsync(data);
  const slideNumber = (path: string) => Number(path.match(/(\d+)\.xml$/)?.[1] ?? 0);
  const slides = Object.keys(zip.files)
    .filter((p) => /^ppt\/slides\/slide\d+\.xml$/.test(p))
    .sort((a, b) => slideNumber(a) - slideNumber(b));

  const sections: Section[] = [];
  for (const path of slides) {
    const n = slideNumber(path);
    let text = xmlRuns(await zip.files[path].async("string"));
    const notes = zip.files[`ppt/notesSlides/notesSlide${n}.xml`];
    if (notes) {
      const noteText = xmlRuns(await notes.async("string")).replace(/^\d+$/gm, "").trim();
      if (noteText) text += `\nSpeaker notes: ${noteText}`;
    }
    text = normalizeWhitespace(text);
    if (text) sections.push({ location: `slide ${n}`, text });
  }
  return sections;
}

function xmlRuns(xml: string): string {
  const paragraphs = xml.split(/<\/a:p>/);
  return paragraphs
    .map((p) =>
      [...p.matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g)].map((m) => decodeEntities(m[1])).join(""),
    )
    .filter((line) => line.trim().length > 0)
    .join("\n");
}
