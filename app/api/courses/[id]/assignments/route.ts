import { getCourseAssignments } from "@/lib/server/canvas/service";
import { fetchOptions, parseCourseId, route } from "@/lib/server/http";

export const GET = route(async (req, ctx: RouteContext<"/api/courses/[id]/assignments">) => {
  const { id } = await ctx.params;
  return { items: await getCourseAssignments(parseCourseId(id), fetchOptions(req)) };
});
