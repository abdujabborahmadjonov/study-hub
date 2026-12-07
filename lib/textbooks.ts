import type { ResourceMatch } from "./types";

/**
 * Detects links to third-party textbook / homework platforms and to course
 * documents (syllabus, PDFs). Canvas does not store logins for these platforms;
 * it launches them through LTI, so opening the Canvas link signs you in.
 */

type Rule = {
  platform: string;
  category: ResourceMatch["category"];
  /** Matched against the link's hostname/URL. */
  url?: RegExp;
  /** Matched against the link title. */
  title?: RegExp;
  /** Title words that are only trusted on external-tool links ("Connect"). */
  toolTitle?: RegExp;
};

const RULES: Rule[] = [
  {
    platform: "McGraw Hill",
    category: "textbook",
    url: /mheducation\.com|mhhe\.com|mcgraw-?hill|aleks\.com/i,
    title: /mcgraw[\s-]?hill|\bmh\s?connect\b|\baleks\b|smartbook/i,
    toolTitle: /^connect\b|\bconnect$/i,
  },
  {
    platform: "Pearson",
    category: "textbook",
    url: /pearson(ed|cmg|cloud)?\.com|mylab\.|mastering\w*\.com|revel-/i,
    title: /pearson|\bmylab\b|\bmy\s?lab\b|mastering\s?(physics|chemistry|biology|a&p|engineering)?\b|\brevel\b/i,
  },
  {
    platform: "VitalSource",
    category: "textbook",
    url: /vitalsource\.com|bookshelf\.vitalsource/i,
    title: /vital\s?source|\bbookshelf\b/i,
  },
  {
    platform: "Top Hat",
    category: "homework",
    url: /tophat(monocle)?\.com/i,
    title: /top\s?hat/i,
  },
  {
    platform: "WebAssign",
    category: "homework",
    url: /webassign\.(net|com)/i,
    title: /web\s?assign/i,
  },
  {
    platform: "Cengage",
    category: "textbook",
    url: /cengage\.com|mindtap|owlv2/i,
    title: /cengage|mind\s?tap|\bowlv2\b/i,
  },
  {
    platform: "Wiley",
    category: "textbook",
    url: /wileyplus\.com|wiley\.com/i,
    title: /wiley\s?plus|\bwiley\b/i,
  },
  {
    platform: "Macmillan",
    category: "textbook",
    url: /macmillan(learning|highered)?\.com|achieve\.macmillan|saplinglearning|launchpadworks/i,
    title: /macmillan|\bachieve\b|launch\s?pad|sapling/i,
  },
  { platform: "Norton", category: "textbook", url: /wwnorton\.com/i, title: /\bnorton\b|inquizitive/i },
  { platform: "zyBooks", category: "textbook", url: /zybooks\.com/i, title: /zy\s?books?/i },
  { platform: "RedShelf", category: "textbook", url: /redshelf\.com/i, title: /red\s?shelf/i },
  { platform: "OpenStax", category: "textbook", url: /openstax\.org/i, title: /open\s?stax/i },
  { platform: "LibreTexts", category: "textbook", url: /libretexts\.org/i, title: /libre\s?texts/i },
  { platform: "Perusall", category: "homework", url: /perusall\.com/i, title: /perusall/i },
  { platform: "Gradescope", category: "homework", url: /gradescope\.(com|ca)/i, title: /gradescope/i },
  { platform: "Crowdmark", category: "homework", url: /crowdmark\.com/i, title: /crowdmark/i },
  { platform: "iClicker", category: "homework", url: /iclicker\.com/i, title: /i\s?clicker/i },
  { platform: "Labster", category: "homework", url: /labster\.com/i, title: /labster/i },
  { platform: "Kritik", category: "homework", url: /kritik\.io/i, title: /\bkritik\b/i },
  {
    platform: "Library reserves",
    category: "textbook",
    url: /leganto|reserves\.|library\./i,
    title: /reading list|course reserves|library reserves|leganto/i,
  },
  {
    platform: "Textbook",
    category: "textbook",
    title: /e-?text(book)?\b|\btextbook\b|course\s?pack|\be-?book\b|required reading/i,
  },
  {
    platform: "Syllabus",
    category: "syllabus",
    title: /syllabus|course outline|course information sheet/i,
  },
];

export type ClassifyInput = {
  title: string;
  url?: string | null;
  /** True for LTI launches (external tabs, ExternalTool module items). */
  externalTool?: boolean;
  contentType?: string | null;
};

export function classifyResource(input: ClassifyInput): ResourceMatch | null {
  const title = input.title ?? "";
  const url = input.url ?? "";

  for (const rule of RULES) {
    if (
      (rule.url && url && rule.url.test(url)) ||
      (rule.title && rule.title.test(title)) ||
      (input.externalTool && rule.toolTitle && rule.toolTitle.test(title.trim()))
    ) {
      return { platform: rule.platform, category: rule.category };
    }
  }

  const isPdf =
    /\.pdf(\?|$)/i.test(title) || /\.pdf(\?|$)/i.test(url) || input.contentType === "application/pdf";
  if (isPdf) return { platform: "PDF", category: "document" };

  return null;
}

/** Categories worth surfacing in the one-click "Textbooks & platforms" strip. */
export function isHighlighted(match: ResourceMatch | null): match is ResourceMatch {
  return !!match && match.category !== "document";
}
