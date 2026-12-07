import { getCoursePages } from "@/lib/server/canvas/service";
import { fetchOptions, parseCourseId, route } from "@/lib/server/http";

export const GET = route(async (req, ctx: RouteContext<"/api/courses/[id]/pages">) => {
  const { id } = await ctx.params;
  return { pages: await getCoursePages(parseCourseId(id), fetchOptions(req)) };
});
