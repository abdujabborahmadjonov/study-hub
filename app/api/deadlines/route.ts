import { getDeadlines } from "@/lib/server/canvas/service";
import { fetchOptions, route } from "@/lib/server/http";

export const GET = route(async (req) => getDeadlines(fetchOptions(req)));
