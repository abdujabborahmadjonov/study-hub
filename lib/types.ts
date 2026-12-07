/** DTOs shared by the API routes (server) and the UI (client). */

export type ApiErrorBody = {
  error: { code: string; message: string };
};

export type CourseSummary = {
  id: number;
  name: string;
  courseCode: string;
  term: string | null;
  /** Current percentage, e.g. 87.4. Null when the instructor hides totals. */
  currentScore: number | null;
  /** Letter grade if the course uses a grading scheme. */
  currentGrade: string | null;
  finalScore: number | null;
  gradesHidden: boolean;
  htmlUrl: string;
};

export type DeadlineKind = "assignment" | "quiz" | "discussion";

export type SubmissionStatus =
  | "submitted"
  | "graded"
  | "missing"
  | "late"
  | "excused"
  | "not_submitted"
  | "no_submission";

export type Deadline = {
  id: string;
  kind: DeadlineKind;
  title: string;
  courseId: number;
  courseName: string;
  courseCode: string;
  dueAt: string | null;
  pointsPossible: number | null;
  status: SubmissionStatus;
  score: number | null;
  /** True when Canvas lists it in the user's To-Do. */
  onTodo: boolean;
  locked: boolean;
  htmlUrl: string;
};

export type Announcement = {
  id: number;
  title: string;
  courseId: number | null;
  courseName: string;
  courseCode: string;
  postedAt: string | null;
  author: string | null;
  preview: string;
  htmlUrl: string;
};

export type ResourceCategory = "textbook" | "homework" | "syllabus" | "document";

export type ResourceMatch = {
  /** e.g. "McGraw Hill", "Pearson", "Syllabus", "PDF". */
  platform: string;
  category: ResourceCategory;
};

export type CourseTab = {
  id: string;
  label: string;
  url: string;
  external: boolean;
  resource: ResourceMatch | null;
};

export type ModuleItem = {
  id: number;
  title: string;
  type: string;
  indent: number;
  url: string | null;
  external: boolean;
  dueAt: string | null;
  pointsPossible: number | null;
  completed: boolean | null;
  resource: ResourceMatch | null;
  /** Canvas file id when the item is a file, so a lesson can be started from it. */
  fileId: number | null;
};

export type CourseModule = {
  id: number;
  name: string;
  position: number;
  state: string | null;
  unlockAt: string | null;
  items: ModuleItem[];
};

export type ResourceLink = {
  key: string;
  title: string;
  url: string;
  platform: string;
  category: ResourceCategory;
  /** Where it was found: "Course navigation" or a module name. */
  source: string;
};

export type CourseDetail = {
  course: CourseSummary & { syllabusUrl: string };
  tabs: CourseTab[];
  modules: CourseModule[];
  resources: ResourceLink[];
  /** Non-fatal problems (e.g. modules hidden by the instructor). */
  warnings: string[];
};

export type CourseFile = {
  id: number;
  name: string;
  contentType: string;
  size: number;
  updatedAt: string | null;
  url: string;
  resource: ResourceMatch | null;
  /** Where the file was linked from, when the course's Files tab is hidden. */
  foundIn: string | null;
  /** True when the AI tutor can read this kind of file. */
  teachable: boolean;
};

export type CoursePage = {
  id: string;
  title: string;
  updatedAt: string | null;
  frontPage: boolean;
  url: string;
};

export type GradeItem = {
  id: number;
  name: string;
  dueAt: string | null;
  pointsPossible: number | null;
  score: number | null;
  grade: string | null;
  status: SubmissionStatus;
  htmlUrl: string;
};

export type GradeGroup = {
  id: number;
  name: string;
  /** Percentage weight when the course weights groups, otherwise null. */
  weight: number | null;
  earned: number;
  possible: number;
  /** earned / possible over graded work, as a percentage. */
  percent: number | null;
  items: GradeItem[];
};

export type GradeBreakdown = {
  weighted: boolean;
  currentScore: number | null;
  currentGrade: string | null;
  finalScore: number | null;
  groups: GradeGroup[];
};

// ---- knowledge base / sync ---------------------------------------------------

export type SourceType = "syllabus" | "assignment" | "page" | "announcement" | "file";

export type SyncStatus = "idle" | "running" | "done" | "error";

export type SyncSkip = { course: string; title: string; reason: string };

export type SyncProgress = {
  status: SyncStatus;
  startedAt: number | null;
  finishedAt: number | null;
  phase: string;
  currentCourse: string | null;
  coursesDone: number;
  coursesTotal: number;
  /** Items processed / discovered within the current course. */
  itemsDone: number;
  itemsTotal: number;
  indexed: number;
  unchanged: number;
  skipped: SyncSkip[];
  errors: string[];
  embeddings: "openai" | "none";
  embedded: number;
};

export type IndexStats = {
  documents: number;
  chunks: number;
  embeddedChunks: number;
  lastSyncedAt: number | null;
  courses: Array<{
    id: number;
    name: string;
    courseCode: string;
    documents: number;
    chunks: number;
    lastSyncedAt: number | null;
  }>;
};

export type SyncResponse = { progress: SyncProgress; stats: IndexStats };

// ---- chat ----------------------------------------------------------------------

export type Provider = "anthropic" | "openai";

export type CitedSource = {
  n: number;
  title: string;
  courseCode: string;
  sourceType: SourceType;
  location: string | null;
  moduleName: string | null;
  url: string | null;
};

export type ChatMetadata = {
  provider?: Provider;
  model?: string;
  sources?: CitedSource[];
  /** How the context was retrieved. */
  retrieval?: "hybrid" | "keyword" | "none" | "lesson";
};

export type ConversationSummary = {
  id: string;
  title: string;
  courseScope: string;
  updatedAt: number;
};

export type SettingsResponse = {
  settings: Array<{
    key: string;
    source: "settings" | "env" | "none";
    isSecret: boolean;
    display: string | null;
  }>;
  providers: { anthropic: boolean; openai: boolean };
  canvasConfigured: boolean;
  defaultMaxFileMb: number;
};

/** The course file a lesson chat is about. */
export type ChatFocus = { courseId: number; fileId: number; name: string };

export type LessonInfo = {
  fileId: number;
  title: string;
  status: "in_progress" | "done";
  conversationId: string | null;
  updatedAt: number;
};
