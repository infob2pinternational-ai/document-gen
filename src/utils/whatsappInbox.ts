import type { WhatsAppConversation, WhatsAppMessage } from '../types';

export type InboxFilter = 'open' | 'mine' | 'resolved' | 'all' | 'pending';

export const CALL_LABELS = {
  busy: 'Busy', not_reachable: 'Not Reachable', no_answer: 'No Answer',
  callback: 'Call Back Later', not_required: 'Not Required', restore: 'Undo'
} as const;
export type CallOutcome = keyof typeof CALL_LABELS;

export interface InboxConversation extends WhatsAppConversation {
  last_customer_at?: string | null;
  pending_since?: string | null;
  daily_entry_date?: string | null;
  daily_entry_status?: string | null;
  call_result?: CallOutcome | null;
  call_actor?: string | null;
  call_at?: string | null;
  callback_at?: string | null;
}

export function pendingStaff(chat: InboxConversation) {
  return (chat.assigned_staff_email || (chat.call_result && chat.call_actor) || '').toLowerCase();
}

export function pendingSummary(chat: InboxConversation, now = Date.now()) {
  if (!chat.pending_since || chat.lead_id || chat.daily_entry_date) return null;
  const overdue = now - Date.parse(chat.pending_since) >= WINDOW_MS;
  const due = !!chat.callback_at && Date.parse(chat.callback_at) <= now;
  const label = due ? 'Call back now' : chat.call_result ? CALL_LABELS[chat.call_result] : 'Entry Pending';
  return { overdue, due, label };
}

export function callTime(iso: string) {
  return new Date(iso).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

/** Anything not marked resolved (including old rows with no status, and 'pending') counts as open. */
export function isResolved(conv: Pick<WhatsAppConversation, 'status'>): boolean {
  return conv.status === 'resolved';
}

export function conversationMatchesFilter(
  conv: Pick<InboxConversation, 'status' | 'assigned_staff_email' | 'pending_since' | 'lead_id' | 'daily_entry_date'>,
  filter: InboxFilter,
  userEmail: string
): boolean {
  switch (filter) {
    case 'pending': return !!conv.pending_since && !conv.lead_id && !conv.daily_entry_date;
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

export function initials(name?: string | null): string {
  const words = (name || '').replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '#';
  return (words.length === 1 ? words[0].slice(0, 2) : words[0][0] + words[words.length - 1][0]).toUpperCase();
}

const AVATAR_HUES = [152, 200, 262, 330, 24, 45, 188, 280];
/** Stable avatar colour per contact, so the same person always gets the same colour. */
export function avatarHue(seed?: string | null): number {
  let h = 0;
  for (const ch of seed || '') h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_HUES[h % AVATAR_HUES.length];
}

const startOfDay = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const dayDiff = (t: number, now: number) => Math.round((startOfDay(now) - startOfDay(t)) / 86400000);

/** Conversation-list time: "3:44 pm" today, "Yesterday", weekday within a week, else "12 Nov". */
export function listTimeLabel(iso: string | undefined, now = Date.now()): string {
  const t = Date.parse(iso || '');
  if (!Number.isFinite(t)) return '';
  const diff = dayDiff(t, now);
  if (diff <= 0) return new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (diff === 1) return 'Yesterday';
  if (diff < 7) return new Date(t).toLocaleDateString([], { weekday: 'short' });
  return new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short', ...(new Date(t).getFullYear() !== new Date(now).getFullYear() ? { year: 'numeric' } : {}) });
}

/** Separator text shown between days in the chat: "Today", "Yesterday", or a full date. */
export function dayLabel(iso: string | undefined, now = Date.now()): string {
  const t = Date.parse(iso || '');
  if (!Number.isFinite(t)) return '';
  const diff = dayDiff(t, now);
  if (diff <= 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  return new Date(t).toLocaleDateString([], { weekday: diff < 7 ? 'long' : undefined, day: 'numeric', month: 'long', ...(new Date(t).getFullYear() !== new Date(now).getFullYear() ? { year: 'numeric' } : {}) });
}

export function sameDay(a?: string, b?: string): boolean {
  const x = Date.parse(a || ''), y = Date.parse(b || '');
  return Number.isFinite(x) && Number.isFinite(y) && startOfDay(x) === startOfDay(y);
}

/** Daily Entry keeps Indian numbers as 10 digits; WhatsApp gives them with the 91 country code. */
export function dailyEntryPhone(phone?: string | null): string {
  const digits = (phone || '').replace(/\D/g, '');
  return digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits;
}

const MEDIA_HINT_TEXT = /\s*\(open Bizylead to view\)/;

/** Photos and voice notes now open in the CRM, so drop the old "(open Bizylead to view)" hint from previews. */
export function withoutMediaHint(text?: string | null): string {
  return (text || '').replace(MEDIA_HINT_TEXT, '');
}

/** A Daily Calling entry for a WhatsApp contact: not called yet, with their latest message as the note. */
/**
 * Notes for "Save as Lead": what the customer actually wrote, oldest first (their last few text
 * messages), not the chat's last message, which is often our own reply or a "Photo" label.
 */
export function leadNotesFromChat(
  messages: Pick<WhatsAppMessage, 'sender_type' | 'text' | 'timestamp' | 'created_at'>[],
  limit = 5
): string {
  return messages
    .filter(m => m.sender_type === 'customer')
    .map(m => ({ at: Date.parse(m.timestamp || m.created_at || '') || 0, text: (m.text || '').replace(MEDIA_HINT_TEXT, '').trim() }))
    .filter(m => m.text)
    .sort((a, b) => a.at - b.at)
    .slice(-limit)
    .map(m => m.text.length > 300 ? `${m.text.slice(0, 300)}…` : m.text)
    .join('\n');
}

export function dailyEntryFromChat(
  conv: Pick<WhatsAppConversation, 'customer_name' | 'company_name' | 'phone'>,
  messages: Pick<WhatsAppMessage, 'sender_type' | 'text' | 'timestamp' | 'created_at'>[],
  who: { companyId: string; entryDate: string; userId?: string; userEmail?: string; services?: string[]; otherService?: string }
) {
  const latest = messages
    .filter(m => m.sender_type === 'customer' && (m.text || '').trim())
    .sort((a, b) => (Date.parse(b.timestamp || b.created_at || '') || 0) - (Date.parse(a.timestamp || a.created_at || '') || 0))[0];
  const note = latest ? latest.text.replace(MEDIA_HINT_TEXT, '').trim().slice(0, 300) : '';
  const name = (conv.customer_name || '').trim();
  return {
    company_id: who.companyId,
    entry_date: who.entryDate,
    company_name: (conv.company_name || '').trim() || name || dailyEntryPhone(conv.phone),
    contact_person: name || null,
    phone: dailyEntryPhone(conv.phone),
    call_status: 'Not Called Yet' as const,
    feedback: note ? `WhatsApp enquiry: ${note}` : 'WhatsApp enquiry',
    requirements: [...new Set(who.services || [])],
    requirement_other: (who.services || []).includes('other') ? (who.otherService || '').trim() || null : null,
    created_by: who.userId || null,
    created_by_email: who.userEmail || null,
    created_by_name: staffLabel(who.userEmail) || null
  };
}
