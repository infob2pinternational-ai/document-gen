import type { WhatsAppConversation, WhatsAppMessage } from '../types';

export type InboxFilter = 'open' | 'mine' | 'resolved' | 'all';

/** Anything not marked resolved (including old rows with no status, and 'pending') counts as open. */
export function isResolved(conv: Pick<WhatsAppConversation, 'status'>): boolean {
  return conv.status === 'resolved';
}

export function conversationMatchesFilter(
  conv: Pick<WhatsAppConversation, 'status' | 'assigned_staff_email'>,
  filter: InboxFilter,
  userEmail: string
): boolean {
  switch (filter) {
    case 'open': return !isResolved(conv);
    case 'resolved': return isResolved(conv);
    case 'mine': return !isResolved(conv) && !!userEmail &&
      (conv.assigned_staff_email || '').toLowerCase() === userEmail.toLowerCase();
    default: return true;
  }
}

const WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * WhatsApp lets a business send a normal (free-form) message only within 24 hours of the
 * customer's last message. Returns null when the window is open, otherwise when it closed
 * ('never' if the customer has not written at all).
 */
export function replyWindowClosed(messages: WhatsAppMessage[], now = Date.now()): null | 'never' | Date {
  let last = 0;
  for (const m of messages) {
    if (m.sender_type !== 'customer') continue;
    const t = Date.parse(m.timestamp || m.created_at || '');
    if (Number.isFinite(t) && t > last) last = t;
  }
  if (!last) return 'never';
  return now - last < WINDOW_MS ? null : new Date(last + WINDOW_MS);
}

/** Staff emails to offer in the "Assign to" list: the current user plus anyone already seen in the inbox. */
export function assigneeOptions(
  userEmail: string,
  conversations: Pick<WhatsAppConversation, 'assigned_staff_email'>[],
  messages: Pick<WhatsAppMessage, 'sender_type' | 'sender_email'>[]
): string[] {
  const seen = new Map<string, string>();
  const add = (email?: string | null) => {
    const e = (email || '').trim();
    if (e.includes('@') && !seen.has(e.toLowerCase())) seen.set(e.toLowerCase(), e);
  };
  add(userEmail);
  conversations.forEach(c => add(c.assigned_staff_email));
  messages.forEach(m => { if (m.sender_type === 'staff') add(m.sender_email); });
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

/** Short label for a staff email, e.g. "siva" for sivasatheesan@gmail.com shown as the name part. */
export function staffLabel(email?: string | null): string {
  return (email || '').split('@')[0] || '';
}
