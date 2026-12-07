import { getCourseDetail } from "@/lib/server/canvas/service";
import { fetchOptions, parseCourseId, route } from "@/lib/server/http";

export const GET = route(async (req, ctx: RouteContext<"/api/courses/[id]">) => {
  const { id } = await ctx.params;
  return getCourseDetail(parseCourseId(id), fetchOptions(req));
});
