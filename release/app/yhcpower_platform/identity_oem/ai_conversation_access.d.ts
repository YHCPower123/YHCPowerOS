export type ConversationAccessCode = 'LOGIN' | 'TOP_UP';
export interface ConversationAccessPrompt {kind: ConversationAccessCode; title: string; description: string; action: string}
export function conversationAccessCode(reason: unknown): ConversationAccessCode | null;
export function conversationAccessPrompt(code: ConversationAccessCode | null): ConversationAccessPrompt | null;
