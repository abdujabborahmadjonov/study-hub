import { CONVERSATION_ID_PATTERN, deleteConversation, loadConversation } from "@/lib/server/chat-store";
import { HttpError, route } from "@/lib/server/http";

type Ctx = RouteContext<"/api/conversations/[id]">;

async function conversationId(ctx: Ctx): Promise<string> {
  const { id } = await ctx.params;
  if (!CONVERSATION_ID_PATTERN.test(id)) throw new HttpError(400, "Invalid conversation id.");
  return id;
}

export const GET = route(async (_req, ctx: Ctx) => {
  const found = loadConversation(await conversationId(ctx));
  if (!found) throw new HttpError(404, "Conversation not found.", "not_found");
  return found;
});

export const DELETE = route(async (_req, ctx: Ctx) => {
  deleteConversation(await conversationId(ctx));
  return { ok: true };
});
