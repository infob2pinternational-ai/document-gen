// "My Day": the list of work to start the day with. Pure functions only, so the
// rules can be tested without the screen or the database.
import type { Booking, CrmQuotation, Document, FollowUp } from '../types';
import { isUnresolvedStatus } from '../types';

export type DaySectionId = 'overdue' | 'followups' | 'quotations' | 'callbacks' | 'bookings' | 'approvals' | 'whatsapp';

export interface DayItem {
  id: string;
  title: string;
  subtitle: string;
  /** Sidebar tab where the work is done. */
  tab: string;
  urgent?: boolean;
}

export interface DaySection {
  id: DaySectionId;
  title: string;
  items: DayItem[];
}

export interface DayInput {
  today: string; // YYYY-MM-DD (Kolkata)
  /** Set for staff: only their own follow-ups and quotations. Undefined for owner/admin: everything. */
  scopeEmail?: string;
  isOwnerOrAdmin: boolean;
  followUps: FollowUp[];
  quotations: CrmQuotation[];
  bookings: Booking[];
  documents: Document[];
  callbackEntries: { id: string; company_name: string; phone: string; call_status: string; entry_date: string }[];
  unreadChats: { id: string; customer_name?: string; phone?: string; unread_count?: number; last_message?: string }[];
}

const OPEN_FOLLOW_UP = (f: FollowUp) => f.status !== 'COMPLETED' && f.status !== 'CANCELLED' && f.status !== 'SNOOZED';

const sameOwner = (email: string | undefined, scope?: string) =>
  !scope || (email || '').toLowerCase() === scope.toLowerCase();

export function buildDaySections(input: DayInput): DaySection[] {
  const { today, scopeEmail, isOwnerOrAdmin } = input;

  const openFollowUps = input.followUps
    .filter(OPEN_FOLLOW_UP)
    .filter(f => sameOwner(f.assigned_staff_email, scopeEmail));

  const overdue = openFollowUps
    .filter(f => f.due_date < today)
    .sort((a, b) => a.due_date.localeCompare(b.due_date))
    .map<DayItem>(f => ({
      id: `fu-${f.id}`,
      title: f.customer_name || 'Follow-up',
      subtitle: `Overdue since ${f.due_date.split('-').reverse().join('/')} · ${f.reason || ''}`.trim(),
      tab: 'follow-ups',
      urgent: true
    }));

  const todayFollowUps = openFollowUps
    .filter(f => f.due_date === today)
    .sort((a, b) => (a.due_time || '').localeCompare(b.due_time || ''))
    .map<DayItem>(f => ({
      id: `fu-${f.id}`,
      title: f.customer_name || 'Follow-up',
      subtitle: `${f.due_time ? f.due_time + ' · ' : ''}${f.reason || ''}`.trim(),
      tab: 'follow-ups'
    }));

  const quotationItems: DayItem[] = input.quotations
    .filter(q => sameOwner(q.created_by_email, scopeEmail))
    .flatMap<DayItem>(q => {
      const who = q.customer_name || q.company_name || q.quotation_number;
      if (q.approval_status === 'DRAFT' || q.approval_status === 'REVISED') {
        return [{ id: `q-${q.id}`, title: `Prepare quotation for ${who}`, subtitle: `${q.quotation_number} · ${q.approval_status === 'REVISED' ? 'revision needed' : 'draft'}`, tab: 'leads' }];
      }
      if (q.approval_status === 'APPROVED' && !q.sent_at) {
        return [{ id: `q-${q.id}`, title: `Send approved quotation to ${who}`, subtitle: q.quotation_number, tab: 'leads', urgent: true }];
      }
      if (q.approval_status === 'WAITING_APPROVAL' && isOwnerOrAdmin) {
        return [{ id: `q-${q.id}`, title: `Approve quotation for ${who}`, subtitle: q.quotation_number, tab: 'leads' }];
      }
      return [];
    });

  const callbacks = input.callbackEntries
    .filter(e => e.entry_date === today && isUnresolvedStatus(e.call_status))
    .map<DayItem>(e => ({
      id: `cb-${e.id}`,
      title: e.company_name || e.phone,
      subtitle: `${e.call_status} · ${e.phone}`,
      tab: 'telecalling-entry'
    }));

  const bookingItems = input.bookings
    .filter(b => b.status !== 'CANCELLED' && b.status !== 'COMPLETED')
    .filter(b => b.start_date <= today && b.end_date >= today)
    .map<DayItem>(b => ({
      id: `bk-${b.id}`,
      title: `${b.resource_name} · ${b.customer_name}`,
      subtitle: `${b.booking_number} · ${b.location || ''}`.trim(),
      tab: 'calendar'
    }));

  const approvals: DayItem[] = isOwnerOrAdmin
    ? input.documents
        .filter(d => d.status === 'pending_approval')
        .map<DayItem>(d => ({
          id: `doc-${d.id}`,
          title: `Approve ${d.document_number}`,
          subtitle: d.customer_name,
          tab: 'documents',
          urgent: true
        }))
    : [];

  const whatsapp = input.unreadChats
    .filter(c => (c.unread_count || 0) > 0)
    .map<DayItem>(c => ({
      id: `wa-${c.id}`,
      title: c.customer_name || c.phone || 'WhatsApp chat',
      subtitle: `${c.unread_count} unread${c.last_message ? ' · ' + c.last_message.slice(0, 60) : ''}`,
      tab: 'whatsapp'
    }));

  const sections: DaySection[] = [
    { id: 'overdue', title: 'Overdue follow-ups', items: overdue },
    { id: 'followups', title: 'Follow-ups due today', items: todayFollowUps },
    { id: 'quotations', title: 'Quotations to prepare or send', items: quotationItems },
    { id: 'callbacks', title: 'Callbacks from today’s Daily Entry', items: callbacks },
    { id: 'bookings', title: 'Bookings running today', items: bookingItems },
    { id: 'approvals', title: 'Documents waiting for your approval', items: approvals },
    { id: 'whatsapp', title: 'Unread WhatsApp chats', items: whatsapp }
  ];
  return sections.filter(section => section.items.length > 0);
}

/** Friendly opening line for My Day. `hour` is the hour in India (0-23). */
export function dayGreeting(hour: number, email: string | undefined, totalItems: number): { headline: string; line: string } {
  const period = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const first = firstNameFromEmail(email);
  const headline = first ? `${period}, ${first}!` : `${period}!`;
  const line = totalItems === 0
    ? 'Nothing is waiting for you today. Enjoy your day!'
    : totalItems === 1
      ? 'You have one thing to take care of today. Have a wonderful day!'
      : `You have ${totalItems} things to take care of today. Have a wonderful day!`;
  return { headline, line };
}

/** How the team is greeted. Logins that are not a plain first name are listed here. */
const GREETING_NAMES: Record<string, string> = {
  'sivasatheesan33@gmail.com': 'Siva',
  'fransonputhukkara@gmail.com': 'Franson',
  'admin@b2p.com': 'Franson',
  'sarathjohnpanengadan@gmail.com': 'Sarath',
  'sarathjohnpanegdan@gmail.com': 'Sarath',
  'owner@b2p.com': 'Sarath'
};

function firstNameFromEmail(email?: string): string {
  if (!email) return '';
  const known = GREETING_NAMES[email.toLowerCase().trim()];
  if (known) return known;
  const local = email.split('@')[0].split(/[._-]+/).filter(Boolean)[0] || '';
  if (!local || /\d/.test(local)) return '';
  return local.charAt(0).toUpperCase() + local.slice(1).toLowerCase();
}
