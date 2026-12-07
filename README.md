# Study Hub

A personal Canvas dashboard and AI study assistant. It pulls your courses, deadlines,
announcements, modules, files, pages and grades from Canvas, indexes your course material
into a local SQLite database, and lets you chat with it using Claude or GPT models, with
citations back to the exact file, page or assignment.

Everything that needs a secret (Canvas, Anthropic, OpenAI) runs in server-side routes under
`app/api`. The browser only ever talks to this app, so your tokens are never exposed and
there are no CORS problems.

## What you get

- **Active courses** with current grade, and a per-course page with Overview, Modules,
  Assignments, Files, Pages and a weighted grade breakdown.
- **Hidden sections handled**: when an instructor turns off Files or Pages for students,
  the app opens the modules, home page, syllabus, pages (following links from page to
  page), assignments, quizzes, discussions and announcements, and lists every file they
  link to. Sync indexes those files too.
- **Teach me**: every readable file has a **Teach me** button. The tutor reads the whole
  file (PDFs are sent as PDFs, so formulas, figures and handwriting are seen) and teaches
  it part by part with check questions. Each course shows how many files you have studied.
- **Deadlines & to-do feed**: assignments, quizzes and graded discussions from every course
  plus your Canvas To-Do list, sorted by due date, with countdown badges
  ("Due in 2 days", "Overdue by 4 days"), points, submission status and a direct link.
- **Textbooks & platforms** highlighted wherever they appear: McGraw Hill, Pearson,
  VitalSource, Top Hat, WebAssign, Cengage, Wiley, zyBooks, syllabi, PDFs and more.
- **Announcements** from the last 45 days.
- **Sync & Index Course Data**: downloads syllabi, assignment descriptions and rubrics,
  module pages, announcements and PDF / DOCX / PPTX / TXT files, splits them into passages
  and indexes them by course. Re-syncing only re-processes what changed.
- **AI Tutor sidebar**: streaming chat, provider and model picker (with a Custom model ID
  box), "All courses" or single-course context, quick actions, saved conversations, and
  numbered citations that link back to Canvas.
- **Refresh data** button, light and dark mode, works on a phone.

## Setup

You need [Node.js](https://nodejs.org) 22 or newer.

### 1. Install

```bash
npm install
```

### 2. Create `.env.local`

```bash
cp .env.example .env.local
```

Then open `.env.local` and fill in:

| Variable | Required | What it is |
| --- | --- | --- |
| `CANVAS_BASE_URL` | yes | The address in your browser when you are logged in to Canvas, without a path. For the University of Alberta that is `https://canvas.ualberta.ca` (not `https://ualberta.ca`). |
| `CANVAS_API_TOKEN` | yes | Your personal Canvas access token (see below). |
| `ANTHROPIC_API_KEY` | for Claude models | From the Anthropic console. |
| `OPENAI_API_KEY` | for GPT models | From the OpenAI platform. Also switches on semantic search. |
| `MAX_FILE_MB` | no | Skip files larger than this during sync. Default `25`. |
| `DATA_DIR` | no | Folder for the SQLite database. Default `./data`. |
| `APP_PASSWORD` | only when hosted | Password for the login screen. See [Hosting](#hosting). |

You can also leave the keys out of `.env.local` and paste them into **Settings** (the gear
icon) once the app is running. Values saved there are stored in the local database and take
priority over `.env.local`. The browser only ever sees a masked hint such as `••••a1b2`.

#### Getting a Canvas access token

1. Log in to Canvas and click **Account** (your picture, top left) → **Settings**.
2. Scroll to **Approved Integrations** and click **+ New Access Token**.
3. Give it a purpose (for example "Study Hub"), optionally an expiry date, and click
   **Generate Token**.
4. Copy the token straight away. Canvas shows it only once.

The token can do anything you can do in Canvas, so treat it like a password. You can delete
it from the same page at any time.

If there is no **+ New Access Token** button, your school has turned personal tokens off.
In that case the API cannot be used; the fallback is the calendar feed
(**Calendar → Calendar Feed**), which only carries due dates. This app does not read that
feed.

#### Getting an Anthropic API key

1. Sign in at <https://platform.claude.com>.
2. Open **API keys** → **Create key**, and copy it (it starts with `sk-ant-`).
3. Add a little credit under **Billing**. API usage is billed separately from a Claude.ai
   subscription.

#### Getting an OpenAI API key

1. Sign in at <https://platform.openai.com/api-keys>.
2. Click **Create new secret key** and copy it (it starts with `sk-`).
3. Add credit under **Billing**.

You only need one of the two. With an OpenAI key present, sync also creates embeddings so
search understands meaning as well as keywords.

### 3. Run

```bash
npm run dev
```

Open <http://localhost:3000>. The database is created automatically on first start.

For a faster, production build:

```bash
npm run build
```

```bash
npm start
```

### 4. Index your courses

Click **Sync & Index** in the header, then **Sync & Index Course Data**. A progress bar
shows the course and item being processed. When it finishes, open **AI Tutor** and ask
something, or use a quick action.

## Using the AI Tutor

- **Model**: pick a provider and a preset, or choose "Custom model ID" and type any model
  your key can use.

  | Provider | Presets |
  | --- | --- |
  | Anthropic | Claude Opus 5.5 (default), Claude Sonnet 5.5, Claude Haiku 5.5, Claude Sonnet 4.6, Claude Opus 4.6, Claude Haiku 4.5 |
  | OpenAI | GPT-5.2, GPT-4o, o3-mini |

- **Context**: "All courses" or one course. On a course page, **Ask AI about this course**
  opens the chat already scoped to it.
- **Quick actions**: Summarize this week's lectures · Create a study plan for upcoming
  deadlines · Quiz me on a module · Break down an assignment rubric.
- **Citations**: answers carry markers like `[1]`. Each one links to the source, and the
  list under the answer names the file (with page or slide), page, assignment or
  announcement it came from.

Your upcoming deadlines are added to every question, so study plans use real due dates.

### Teach me a file

Open a course → **Files** (or **Modules**) and press **Teach me** next to a file. The AI
Tutor opens a lesson on that file:

- The model gets the **whole file**, not a few matching passages. PDFs up to 100 pages and
  20 MB are attached as PDFs, so equations, diagrams and scanned or handwritten notes are
  read directly. Longer PDFs fall back to their extracted text. Word, PowerPoint and text
  files are sent as text; PNG, JPEG, GIF and WebP images are sent as images.
- It starts with a roadmap of the file, then teaches one part at a time: definitions and
  theorems exactly as written, worked examples, and two or three check questions before
  moving on. Maths is rendered properly.
- Buttons under the chat: **Continue**, **Explain that more simply**, **Practice problems**,
  **Quiz me on this file**, **Summary sheet**.
- **Mark studied** records the file as done. The Files tab shows "X of N files studied"
  and a **Teach me the next file** button. A lesson you leave is saved; **Continue lesson**
  reopens it where you stopped.

Lessons do not need a sync first: the file is fetched from Canvas when the lesson starts.
Because the whole file is sent with every message, a lesson uses more tokens than a normal
question. With Claude models the file is cached between messages, which makes follow-up
turns much cheaper.

## How it works

### Canvas

`lib/server/canvas/client.ts` is the only place that talks to Canvas.

- **Pagination**: follows the `Link: <…>; rel="next"` header until there are no more pages.
- **Rate limits**: Canvas answers `403 Rate Limit Exceeded` (or `429`) when you go too
  fast. Requests are limited to four at a time and retried with a growing delay.
- **Errors**: an expired or wrong token, a wrong address, a course you cannot see and a
  network failure each produce a specific message in the UI instead of a blank page.
- **Caching**: responses are kept in memory for 90 seconds. **Refresh data** bypasses it.
- The token is only ever sent to your Canvas address. File downloads that redirect to
  another host are followed without it.

### Search

Sync stores text in passages of about 1,200 characters. A question is answered from:

1. **Keyword search** (SQLite FTS5, BM25 ranking). Always on, needs no API key. This is
   what you get with only an Anthropic key.
2. **Semantic search** (OpenAI `text-embedding-3-small`), when an OpenAI key is set.

The two rankings are merged with reciprocal-rank fusion. The sync panel shows which mode
is active. If you add an OpenAI key later, run sync again to create the embeddings.

Files are skipped when they are larger than `MAX_FILE_MB`, locked, not a supported type
(video, images, archives), or contain no extractable text (a scanned PDF with no text
layer). The sync panel lists what was skipped and why.

### Database

SQLite, through [Drizzle ORM](https://orm.drizzle.team). The schema is in
`lib/server/db/schema.ts`; migrations are in `drizzle/` and run automatically at startup.

| Table | Holds |
| --- | --- |
| `settings` | Keys and options saved from the Settings modal. |
| `courses` | Courses seen by sync, with last sync time. |
| `documents` | One row per indexed item (syllabus, assignment, page, announcement, file): title, Canvas link, module, size, status (`indexed` / `skipped` / `error`). |
| `chunks` | Passages of each document, with location (page or slide) and an optional embedding. |
| `chunks_fts` | FTS5 full-text index over `chunks`, kept in step by triggers. |
| `conversations`, `messages` | Saved chats, including the sources each answer used. |
| `lessons` | One row per file you started or finished with **Teach me**: status and the chat it belongs to. |
| `sync_runs` | History of sync runs. |

To look inside:

```bash
npm run db:studio
```

After changing the schema, generate a migration:

```bash
npm run db:generate
```

To start from scratch, stop the app and delete the `data` folder.

### API routes

| Route | Purpose |
| --- | --- |
| `GET /api/courses` | Active courses with grades |
| `GET /api/courses/:id` | Tabs, modules and highlighted resources |
| `GET /api/courses/:id/assignments` · `/files` · `/pages` · `/grades` | Per-course tabs |
| `GET /api/deadlines` | Unified deadline feed |
| `GET /api/announcements` | Recent announcements |
| `GET/POST /api/sync` | Index status / start a sync |
| `POST /api/chat` | Streaming chat with retrieval, or a lesson when a file is given as `focus` |
| `GET/PUT /api/courses/:id/lessons` | Lesson progress / mark a file studied |
| `GET/DELETE /api/conversations[/:id]` | Chat history |
| `GET/PUT /api/settings` | Masked settings / save |
| `POST /api/auth/login` · `/logout` | Login when `APP_PASSWORD` is set |

Add `?fresh=1` to any `GET` to bypass the cache.

## Security

- Secrets live in `.env.local` or the local database, never in client code.
- `npm run dev` and `npm start` listen on `127.0.0.1` only, so other devices on your Wi-Fi
  cannot reach the app.
- Without `APP_PASSWORD`, any request that does not come from localhost is refused.
- Requests that change data must be same-origin JSON, which blocks cross-site form posts.
- `data/` and `.env*` are in `.gitignore`. Do not commit them.

## Hosting

The app is built for one person. If you put it on a server:

1. Set `APP_PASSWORD` to a long random password. The app then shows a login screen and
   refuses everything else. **Without it, a hosted copy answers nobody.**
2. Set `DATA_DIR` to a persistent disk (for example a volume mounted at `/data`), otherwise
   your index, chats and saved keys disappear on every deploy.
3. Build with `npm run build` and start with `npm run start:hosted`, which listens on all
   interfaces and uses the `PORT` the platform provides.
4. Serve it over HTTPS only.

Set `CANVAS_BASE_URL`, `CANVAS_API_TOKEN` and the AI keys as environment variables on the
host, or log in and paste them into Settings.

## Troubleshooting

| You see | Likely cause |
| --- | --- |
| "Canvas rejected the access token" | Token expired, deleted or mistyped. Generate a new one. |
| "…did not answer like a Canvas server" | `CANVAS_BASE_URL` is the university homepage, not Canvas. Use the address shown while you are inside Canvas. |
| Files or Pages says the section is hidden | The instructor disabled it for students. The tab shows every file found by opening modules, the home page, pages, assignments, quizzes, discussions and announcements; a file that is not linked anywhere cannot be seen through a student token. |
| A file has no **Teach me** button | It is a type the tutor cannot read (video, audio, archive), or it is locked. |
| "…above the 25 MB limit" when starting a lesson | Raise **Skip files larger than** in Settings. Scanned PDFs over 100 pages need to be split. |
| "Canvas is rate-limiting this token" | Wait a minute and press Refresh data. |
| "The provider does not recognise that model ID" | Typo in the Custom model ID, or your key has no access to that model. |
| Grade shows "Hidden" | The instructor has hidden totals for that course. |
| A file is missing from AI answers | Check the skipped list in the sync panel (too large, scanned, or unsupported type). |
