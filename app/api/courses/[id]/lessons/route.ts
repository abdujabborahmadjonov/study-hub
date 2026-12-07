import { HttpError, parseCourseId, route } from "@/lib/server/http";
import { listLessons, setLessonDone } from "@/lib/server/lesson";

type Ctx = RouteContext<"/api/courses/[id]/lessons">;

/** Which files in this course have a lesson started or finished. */
export const GET = route(async (_req, ctx: Ctx) => {
  const { id } = await ctx.params;
  return { lessons: listLessons(parseCourseId(id)) };
});

/** Mark a file as studied (or not). */
export const PUT = route(async (req, ctx: Ctx) => {
  const { id } = await ctx.params;
  const courseId = parseCourseId(id);
  const body = (await req.json().catch(() => null)) as { fileId?: unknown; name?: unknown; done?: unknown } | null;
  const fileId = Number(body?.fileId);
  if (!Number.isInteger(fileId) || fileId <= 0) throw new HttpError(400, "Invalid file id.");
  const name = typeof body?.name === "string" && body.name.trim() ? body.name.trim().slice(0, 300) : `File ${fileId}`;
  setLessonDone({ courseId, fileId, name }, body?.done === true);
  return { lessons: listLessons(courseId) };
});
