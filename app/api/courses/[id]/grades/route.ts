import { getGradeBreakdown } from "@/lib/server/canvas/service";
import { fetchOptions, parseCourseId, route } from "@/lib/server/http";

export const GET = route(async (req, ctx: RouteContext<"/api/courses/[id]/grades">) => {
  const { id } = await ctx.params;
  return getGradeBreakdown(parseCourseId(id), fetchOptions(req));
});
