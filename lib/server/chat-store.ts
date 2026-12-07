import "server-only";

import { asc, desc, eq } from "drizzle-orm";
import type { UIMessage } from "ai";
import type { ChatFocus, ChatMetadata, ConversationSummary } from "@/lib/types";
import { getDb, schema } from "./db";
import { detachLessonConversation, lessonForConversation } from "./lesson";

export type ChatMessage = UIMessage<ChatMetadata>;

export const CONVERSATION_ID_PATTERN = /^[A-Za-z0-9_-]{6,64}$/;

export function messageText(message: Pick<UIMessage, "parts">): string {
  return message.parts
    .map((p) => (p.type === "text" ? p.text : ""))
    .join("")
    .trim();
}

export function listConversations(): ConversationSummary[] {
  return getDb()
    .select({
      id: schema.conversations.id,
      title: schema.conversations.title,
      courseScope: schema.conversations.courseScope,
      updatedAt: schema.conversations.updatedAt,
    })
    .from(schema.conversations)
    .orderBy(desc(schema.conversations.updatedAt))
    .limit(50)
    .all();
}

export function loadConversation(
  id: string,
): { conversation: ConversationSummary; messages: ChatMessage[]; focus: ChatFocus | null } | null {
  const db = getDb();
  const conversation = db.select().from(schema.conversations).where(eq(schema.conversations.id, id)).get();
  if (!conversation) return null;
  const rows = db
    .select()
    .from(schema.messages)
    .where(eq(schema.messages.conversationId, id))
    .orderBy(asc(schema.messages.ordinal))
    .all();
  return {
    focus: lessonForConversation(id),
    conversation: {
      id: conversation.id,
      title: conversation.title,
      courseScope: conversation.courseScope,
      updatedAt: conversation.updatedAt,
    },
    messages: rows.map((r) => ({
      id: r.id,
      role: r.role as ChatMessage["role"],
      parts: JSON.parse(r.parts) as ChatMessage["parts"],
      metadata: r.metadata ? (JSON.parse(r.metadata) as ChatMetadata) : undefined,
    })),
  };
}

export function saveConversation(input: {
  id: string;
  messages: ChatMessage[];
  courseScope: string;
  provider: string;
  model: string;
  /** Overrides the default title (the first question). */
  title?: string;
}) {
  const db = getDb();
  const now = Date.now();
  const firstUser = input.messages.find((m) => m.role === "user");
  const titleText = (input.title ?? (firstUser ? messageText(firstUser) : "")).replace(/\s+/g, " ");
  const title = titleText ? (titleText.length > 70 ? `${titleText.slice(0, 70)}…` : titleText) : "New chat";

  db.transaction((tx) => {
    tx.insert(schema.conversations)
      .values({
        id: input.id,
        title,
        courseScope: input.courseScope,
        provider: input.provider,
        model: input.model,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: schema.conversations.id,
        set: { title, courseScope: input.courseScope, provider: input.provider, model: input.model, updatedAt: now },
      })
      .run();

    // Rewrite the transcript: simple, and correct after regenerations.
    tx.delete(schema.messages).where(eq(schema.messages.conversationId, input.id)).run();
    input.messages.forEach((m, i) => {
      // Only text is kept: reasoning parts cannot be replayed across models.
      const parts = m.parts.filter((p) => p.type === "text");
      if (parts.length === 0) return;
      tx.insert(schema.messages)
        .values({
          id: `${input.id}:${i}`,
          conversationId: input.id,
          ordinal: i,
          role: m.role,
          parts: JSON.stringify(parts),
          metadata: m.metadata ? JSON.stringify(m.metadata) : null,
          createdAt: now,
        })
        .run();
    });
  });
}

export function deleteConversation(id: string) {
  const db = getDb();
  detachLessonConversation(id);
  db.transaction((tx) => {
    tx.delete(schema.messages).where(eq(schema.messages.conversationId, id)).run();
    tx.delete(schema.conversations).where(eq(schema.conversations.id, id)).run();
  });
}
