import { listConversations } from "@/lib/server/chat-store";
import { route } from "@/lib/server/http";

export const GET = route(async () => ({ conversations: listConversations() }));
