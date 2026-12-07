import { getAnnouncements } from "@/lib/server/canvas/service";
import { fetchOptions, route } from "@/lib/server/http";

export const GET = route(async (req) => ({ announcements: await getAnnouncements(fetchOptions(req)) }));
