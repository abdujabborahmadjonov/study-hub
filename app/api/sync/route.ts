import { route } from "@/lib/server/http";
import { getIndexStats, getSyncProgress, startSync } from "@/lib/server/sync/job";
import type { SyncResponse } from "@/lib/types";

/** Poll sync progress and index statistics. */
export const GET = route(async (): Promise<SyncResponse> => ({
  progress: getSyncProgress(),
  stats: getIndexStats(),
}));

/** Start a background "Sync & Index" run (no-op if one is already running). */
export const POST = route(async (): Promise<SyncResponse> => {
  startSync();
  return { progress: getSyncProgress(), stats: getIndexStats() };
});
