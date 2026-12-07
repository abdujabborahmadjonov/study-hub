import { getActiveCourses } from "@/lib/server/canvas/service";
import { fetchOptions, route } from "@/lib/server/http";

export const GET = route(async (req) => ({ courses: await getActiveCourses(fetchOptions(req)) }));
