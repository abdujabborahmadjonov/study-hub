import { getCourseFiles } from "@/lib/server/canvas/service";
import { fetchOptions, parseCourseId, route } from "@/lib/server/http";

export const GET = route(async (req, ctx: RouteContext<"/api/courses/[id]/files">) => {
  const { id } = await ctx.params;
  return { files: await getCourseFiles(parseCourseId(id), fetchOptions(req)) };
});
