import React, { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import type { WhatsAppMessage, TelecallingStatus } from '../types';
import { TELECALLING_STATUSES } from '../types';
import { whatsappService } from '../services/whatsappService';
import { telecallingService } from '../services/telecallingService';
import { getKolkataToday } from '../utils/dateUtils';
import { DAILY_ENTRY_SERVICES } from '../services/fieldVisitService';
import { leadService } from '../services/leadService';
import { officeService } from '../services/officeService';
import { normalizeIndianPhone } from '../utils/whatsappShare';
import { FollowUpModal } from './FollowUpModal';
import { WhatsAppMedia } from './WhatsAppMedia';
import { SaveAsLeadModal } from './SaveAsLeadModal';
import { whatsappDrafts, type WhatsAppDraftScope } from '../services/whatsappDrafts';
import { conversationMatchesFilter, isResolved, replyWindowClosed, assigneeOptions, staffLabel, dailyEntryPhone, dailyEntryFromChat, initials, avatarHue, listTimeLabel, dayLabel, sameDay, withoutMediaHint, type InboxFilter, type InboxConversation, pendingSummary, pendingStaff, callTime } from '../utils/whatsappInbox';
import { WhatsAppCallStatus } from './WhatsAppCallStatus';
import './WhatsAppInbox.css';
import {
  Search, Send, Clock, FileText, Eye, Phone, Check, CheckCheck, AlertCircle, ExternalLink, RotateCw, RotateCcw,
  UserPlus, ArrowLeft, X, Plus, MessageCircle, Inbox, UserRound, CheckCircle2, BadgeCheck, CalendarClock,
  PanelRight, ChevronDown, Zap, ClipboardList
} from 'lucide-react';

interface WhatsAppInboxProps {
  userRole?: string;
  userEmail?: string;
  userId?: string;
  companyId?: string;
  initialConversationId?: string | null;
  onOpenLead?: (leadId: string) => void;
}

function orderWhatsAppHistory(messages: WhatsAppMessage[]) {
  const time = (message: WhatsAppMessage) => Date.parse(message.timestamp || message.created_at || '') || 0;
  return [...messages].sort((a, b) => time(a) - time(b) || a.id.localeCompare(b.id));
}

const QUICK_TEMPLATES = [
  {
    title: 'LED Van Specs & Pricing',
    text: 'Hello! Our LED Vans feature 14ft/16ft high-brightness P3 outdoor screens, built-in hydraulic lift, silent generator, and audio sound system. Standard rates are ₹25,000/day across Thrissur and Kochi districts.'
  },
  {
    title: 'Quotation Follow-up',
    text: 'Greetings from B2P International! We wanted to check if you had a chance to review our formal quotation. Please let us know if you need any adjustments to the route or dates.'
  },
  {
    title: 'Lookwalker Promoters',
    text: 'Our Lookwalker promoters wear illuminated backlit double-sided walking billboards, perfect for mall activations and town markets. Rate: ₹2,500/promoter/day including uniform.'
  },
  {
    title: 'Bank & Advance Payment',
    text: 'Thank you for confirming your booking! Please transfer 50% advance to: B2P International Pvt Ltd, Federal Bank Thrissur Main Branch, A/C: 10020100456789, IFSC: FDRL0001002.'
  }
];

export const WhatsAppInbox: React.FC<WhatsAppInboxProps> = ({
  userRole: _userRole,
  userEmail = '',
  userId,
  companyId,
  initialConversationId,
  onOpenLead
}) => {
  const [conversations, setConversations] = useState<InboxConversation[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(initialConversationId || null);
  const [messages, setMessages] = useState<WhatsAppMessage[]>([]);
  const [inputText, setInputText] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const messageFeedRef = useRef<HTMLDivElement>(null);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const activeConversationRef = useRef(activeConvId);
  activeConversationRef.current = activeConvId;
  const sendLockRef = useRef(false);
  const stickToBottomRef = useRef(true);
  const [draftStorageError, setDraftStorageError] = useState(false);
  const draftIdentity = JSON.stringify([userId, companyId]);
  const draftIdentityRef = useRef(draftIdentity);
  draftIdentityRef.current = draftIdentity;
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [newMessagesBelow, setNewMessagesBelow] = useState(false);
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const lastMessageIdRef = useRef<string | undefined>(undefined);
  const previousDraftIdentityRef = useRef(draftIdentity);
  const historyRequestRef = useRef(0);

  useEffect(() => {
    const update = () => setIsOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); };
  }, []);

  useLayoutEffect(() => {
    if (previousDraftIdentityRef.current === draftIdentity) return;
    previousDraftIdentityRef.current = draftIdentity;
    ++historyRequestRef.current;
    setActiveConvId(null);
    setConversations([]);
    setMessages([]);
    setInputText('');
    setMobileView('list');
    setStatusFeedback(null);
    setDailyEntryForm(null);
    setStaffFilter('*');
    setInboxError(false);
    setDraftStorageError(false);
  }, [draftIdentity]);

  // Fit the actual available area, including the mobile visual viewport/keyboard.
  useLayoutEffect(() => {
    const resize = () => {
      const root = workspaceRef.current;
      if (!root) return;
      const viewport = window.visualViewport;
      const bottom = (viewport?.height ?? window.innerHeight) + (viewport?.offsetTop ?? 0);
      root.style.height = `${Math.max(180, bottom - root.getBoundingClientRect().top - 16)}px`;
    };
    resize();
    window.addEventListener('resize', resize);
    window.visualViewport?.addEventListener('resize', resize);
    window.visualViewport?.addEventListener('scroll', resize);
    return () => {
      window.removeEventListener('resize', resize);
      window.visualViewport?.removeEventListener('resize', resize);
      window.visualViewport?.removeEventListener('scroll', resize);
    };
  });

  const loadHistory = useCallback(async (id: string) => {
    const request = ++historyRequestRef.current;
    try {
      const history = await whatsappService.getMessages(id);
      if (activeConversationRef.current !== id || request !== historyRequestRef.current) return;
      setMessages(orderWhatsAppHistory(history));
      setHistoryError(null);
    } catch (error) {
      if (activeConversationRef.current === id && request === historyRequestRef.current) setHistoryError(error instanceof Error ? error.message : 'Unable to load messages.');
    } finally {
      if (activeConversationRef.current === id && request === historyRequestRef.current) setHistoryLoading(false);
    }
  }, []);

  // Responsive state
  const [windowWidth, setWindowWidth] = useState<number>(typeof window !== 'undefined' ? window.innerWidth : 1200);
  const [mobileView, setMobileView] = useState<'list' | 'chat'>('list');
  const [showClientContext, setShowClientContext] = useState<boolean>(true);

  // Modals
  const [followUpModalOpen, setFollowUpModalOpen] = useState(false);
  const [saveLeadModalOpen, setSaveLeadModalOpen] = useState(false);
  const [newChatModalOpen, setNewChatModalOpen] = useState(false);
  const [newChatPhone, setNewChatPhone] = useState('');
  const [newChatName, setNewChatName] = useState('');
  const [newChatCompany, setNewChatCompany] = useState('');
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);
  const [listFilter, setListFilter] = useState<InboxFilter>('open');
  const [convSaving, setConvSaving] = useState(false);
  const [staffFilter, setStaffFilter] = useState('*');
  const [inboxError, setInboxError] = useState(false);
  const inboxRequest = useRef(0);
  const inboxLoading = useRef(false);
  const [dailyEntrySaving, setDailyEntrySaving] = useState(false);
  // The same fields as the Daily Entry screen, prefilled from the chat.
  const [dailyEntryForm, setDailyEntryForm] = useState<{
    conversationId: string; companyName: string; contactPerson: string; phone: string; otherPhone: string; location: string; email: string;
    callStatus: TelecallingStatus; feedback: string; services: string[]; other: string; error: string;
  } | null>(null);

  const isMobile = windowWidth < 768;
  const isTablet = windowWidth >= 768 && windowWidth < 1150;

  useEffect(() => {
    const handleResize = () => {
      const w = window.innerWidth;
      setWindowWidth(w);
      if (w < 1150) {
        setShowClientContext(false);
      } else {
        setShowClientContext(true);
      }
    };
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Sync initial conversation ID when opened from notification
  useEffect(() => {
    if (initialConversationId) {
      setActiveConvId(initialConversationId);
      setMobileView('chat');
    }
  }, [initialConversationId]);

  const refreshConversations = useCallback(async (background = false) => {
    if (draftIdentityRef.current !== draftIdentity) return;
    // Don't keep invalidating a slow request with every background poll.
    if (background && inboxLoading.current) return;
    inboxLoading.current = true;
    const request = ++inboxRequest.current;
    if (!background) setIsRefreshing(true);
    try {
      const list = await whatsappService.getEntryInbox(companyId);
      if (request !== inboxRequest.current || draftIdentityRef.current !== draftIdentity) return;
      setConversations(list);
      setInboxError(false);
      if (!activeConversationRef.current && !initialConversationId && list.length > 0 && !isMobile) {
        setActiveConvId(list[0].id);
      }
    } catch {
      if (request === inboxRequest.current && draftIdentityRef.current === draftIdentity) setInboxError(true);
    } finally {
      if (request === inboxRequest.current) {
        inboxLoading.current = false;
        setIsRefreshing(false);
      }
    }
  }, [companyId, initialConversationId, isMobile, draftIdentity]);

  useEffect(() => {
    refreshConversations();
  }, [refreshConversations]);

  // The same poll updates incoming messages, team call results and due reminders.
  useEffect(() => {
    const timer = setInterval(() => {
      void refreshConversations(true);
      if (activeConvId) void loadHistory(activeConvId);
    }, 5000);
    return () => clearInterval(timer);
  }, [activeConvId, loadHistory, refreshConversations]);

  useEffect(() => {
    if (activeConvId) {
      setMessages([]);
      setHistoryLoading(true);
      setHistoryError(null);
      const restored = userId && companyId ? whatsappDrafts.load({userId, companyId, conversationId: activeConvId}) : {text: '', storageOK: true};
      setInputText(restored.text);
      setDraftStorageError(!restored.storageOK);
      stickToBottomRef.current = true;
      lastMessageIdRef.current = undefined;
      setNewMessagesBelow(false);
      loadHistory(activeConvId);
      whatsappService.markAsRead(activeConvId).then(() => {
        setConversations(prev => prev.map(c => c.id === activeConvId ? { ...c, unread_count: 0 } : c));
      });
    }
  }, [activeConvId, loadHistory, userId, companyId]);

  // Real-time incoming messages & status updates subscription
  useEffect(() => {
    const unsubscribe = whatsappService.subscribeToLiveInbox(
      (newMsg) => {
        if (newMsg.conversation_id === activeConversationRef.current) {
          ++historyRequestRef.current;
          setMessages(prev => {
            if (prev.some(m => m.id === newMsg.id || (m.wa_message_id && m.wa_message_id === newMsg.wa_message_id))) {
              return prev;
            }
            return orderWhatsAppHistory([...prev, newMsg]);
          });
        }
        refreshConversations();
      },
      (statusUpdate) => {
        setMessages(prev => prev.map(m => {
          if (m.id === statusUpdate.id || m.wa_message_id === statusUpdate.id) {
            return { ...m, status: statusUpdate.status, error_message: statusUpdate.error_message };
          }
          return m;
        }));
      }
    );

    return () => {
      unsubscribe();
    };
  }, [activeConvId, refreshConversations]);

  // Polling/status updates must not pull the reader away from older messages.
  useEffect(() => {
    if (messageFeedRef.current && stickToBottomRef.current) {
      messageFeedRef.current.scrollTop = messageFeedRef.current.scrollHeight;
      setNewMessagesBelow(false);
    } else if (messages.length && lastMessageIdRef.current !== messages.at(-1)?.id) {
      setNewMessagesBelow(true);
    }
    lastMessageIdRef.current = messages.at(-1)?.id;
  }, [messages]);

  const activeConv = conversations.find(c => c.id === activeConvId);
  const linkedLead = activeConv?.lead_id ? leadService.getLeadById(activeConv.lead_id) : null;
  const draftScope: WhatsAppDraftScope | null = userId && companyId && activeConvId
    ? {userId, companyId, conversationId: activeConvId} : null;
  const updateDraft = (text: string) => {
    setInputText(text);
    if (draftScope) setDraftStorageError(!whatsappDrafts.save(draftScope, text));
  };

  const handleSendMessage = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!inputText.trim() || !activeConvId || !activeConv || sendLockRef.current || historyLoading || !navigator.onLine) return;

    const textToSend = inputText.trim();
    const submittedDraft = inputText;
    const sendingIdentity = draftIdentity;
    const sendingScope = draftScope;
    const sendingConversationId = activeConvId;
    sendLockRef.current = true;
    setIsSending(true);

    try {
      if (!sendingScope) throw new Error('Sign in and select a company before sending. Your draft is kept.');
      setDraftStorageError(false);
      const newMsg = await whatsappService.sendMessage({
        conversationId: activeConvId,
        phone: activeConv.phone,
        text: textToSend,
        senderType: 'staff',
        senderName: userEmail.split('@')[0],
        senderEmail: userEmail,
        companyId: activeConv.company_id || companyId
      });
      const sameIdentity = draftIdentityRef.current === sendingIdentity;
      if (newMsg.status !== 'sent' || !newMsg.wa_message_id || newMsg.error_message) {
        if (sameIdentity) setStatusFeedback(newMsg.error_message || 'Failed to dispatch message via WhatsApp.');
      } else {
        const stored = whatsappDrafts.confirmSend(sendingScope, submittedDraft);
        if (sameIdentity) {
          setStatusFeedback(null);
          setDraftStorageError(!stored);
          if (activeConversationRef.current === sendingConversationId) {
            setInputText(whatsappDrafts.load(sendingScope).text);
          }
        }
      }
      if (sameIdentity && activeConversationRef.current === sendingConversationId) {
        ++historyRequestRef.current;
        stickToBottomRef.current = true;
        setMessages(prev => [...prev.filter(m => m.id !== newMsg.id), newMsg]);
      }
      if (sameIdentity) refreshConversations();
    } catch (err) {
      if (draftIdentityRef.current === sendingIdentity) {
        setDraftStorageError(sendingScope ? !whatsappDrafts.load(sendingScope).storageOK : false);
        setStatusFeedback(err instanceof Error ? err.message : 'Unable to send message');
      }
    } finally {
      sendLockRef.current = false;
      setIsSending(false);
    }
  };

  const handleSelectTemplate = (text: string) => {
    updateDraft(text);
  };

  const handleStartNewChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newChatPhone.trim()) return;

    try {
      const conv = await whatsappService.getOrCreateConversationByPhone(
        newChatPhone.trim(),
        newChatName.trim() || undefined,
        newChatCompany.trim() || undefined,
        companyId
      );
      setNewChatModalOpen(false);
      setNewChatPhone('');
      setNewChatName('');
      setNewChatCompany('');
      await refreshConversations();
      setActiveConvId(conv.id);
      setMobileView('chat');
      setStatusFeedback(`Chat opened with ${conv.customer_name}`);
      setTimeout(() => setStatusFeedback(null), 4000);
    } catch (err) {
      console.error('[WhatsAppInbox] Failed to start new chat:', err);
      setStatusFeedback('Failed to start conversation. Please check phone number.');
      setTimeout(() => setStatusFeedback(null), 4000);
    }
  };

  // Entries go to the company profile the user is working in, so they appear in that profile's Daily Entry
  // (one WhatsApp number serves every profile, so the chat's own company can be a different one).
  const dailyEntryCompany = companyId || activeConv?.company_id;
  const activeDailyEntry = activeConv?.daily_entry_date
    ? { date: activeConv.daily_entry_date, status: activeConv.daily_entry_status } : null;

  // Step 1: if the number is already in Daily Entry say so; otherwise open the Daily Entry form, prefilled from the chat.
  const addToDailyEntry = async () => {
    if (!activeConv || !dailyEntryCompany || dailyEntrySaving) return;
    setDailyEntrySaving(true);
    try {
      const existing = await whatsappService.checkInboxEntry(activeConv.id);
      if (activeConversationRef.current !== activeConv.id || draftIdentityRef.current !== draftIdentity) return;
      if (existing?.daily_entry_date || existing?.lead_id) {
        void refreshConversations();
        setStatusFeedback(existing.lead_id ? 'Already linked to a lead.' : 'Already in Daily Entry. Qualify it as a lead from Daily Report.');
        setTimeout(() => setStatusFeedback(null), 6000);
        return;
      }
      const prefill = dailyEntryFromChat(activeConv, messages, { companyId: dailyEntryCompany, entryDate: getKolkataToday() });
      setDailyEntryForm({
        conversationId: activeConv.id,
        companyName: prefill.company_name || '',
        contactPerson: prefill.contact_person || '',
        phone: prefill.phone || '',
        otherPhone: '',
        location: '',
        email: '',
        callStatus: 'Interested / Details Shared',
        feedback: prefill.feedback || '',
        services: [],
        other: '',
        error: ''
      });
    } catch (error) {
      setStatusFeedback(error instanceof Error ? error.message : 'Could not check Daily Entry. Please try again.');
      setTimeout(() => setStatusFeedback(null), 6000);
    } finally {
      setDailyEntrySaving(false);
    }
  };

  // Step 2: save the entry. Same required fields as the Daily Entry screen.
  const saveDailyEntry = async () => {
    if (!activeConv || !dailyEntryCompany || !dailyEntryForm || dailyEntryForm.conversationId !== activeConv.id || dailyEntrySaving) return;
    const form = dailyEntryForm;
    const fail = (error: string) => setDailyEntryForm(current => current && ({ ...current, error }));
    if (!form.companyName.trim()) return fail('Company / Business Name is required.');
    if (!form.phone.trim()) return fail('Phone Number is required.');
    if (!form.feedback.trim()) return fail('Feedback / Remarks is required. Please write a brief comment.');
    setDailyEntrySaving(true);
    try {
      const conversationId = activeConv.id;
      const existing = await whatsappService.checkInboxEntry(conversationId);
      if (activeConversationRef.current !== conversationId || draftIdentityRef.current !== draftIdentity) return;
      if (existing?.daily_entry_date || existing?.lead_id) {
        void refreshConversations();
        return fail('Already recorded by the team. Close this form to see the update.');
      }
      const original = dailyEntryPhone(activeConv.phone);
      const changedPhone = original !== dailyEntryPhone(form.phone);
      if (changedPhone && form.otherPhone.trim() && original !== dailyEntryPhone(form.otherPhone)) {
        return fail('Keep the WhatsApp number in either phone field so this chat stays linked.');
      }
      const base = dailyEntryFromChat(activeConv, messages, {
        companyId: dailyEntryCompany, entryDate: getKolkataToday(), userId, userEmail,
        services: form.services, otherService: form.other
      });
      const result = await telecallingService.createEntry({
        ...base,
        company_name: form.companyName.trim(),
        contact_person: form.contactPerson.trim() || null,
        phone: form.phone.trim(),
        other_phone: form.otherPhone.trim() || (changedPhone ? original : null),
        location: form.location.trim() || null,
        email: form.email.trim() || null,
        call_status: form.callStatus,
        feedback: form.feedback.trim()
      });
      if (result.success && result.entry) {
        if (draftIdentityRef.current !== draftIdentity) return;
        const saved = result.entry;
        setConversations(prev => prev.map(c => c.id === conversationId ? {
          ...c, pending_since: null, daily_entry_date: saved.entry_date, daily_entry_status: saved.call_status
        } : c));
        void refreshConversations();
        setDailyEntryForm(null);
        setStatusFeedback('Added to Daily Entry. When it is a real enquiry, use "Qualify as Lead" in Daily Report.');
      } else {
        fail(result.error || 'Could not add this contact to Daily Entry. Please try again.');
      }
    } catch (error) {
      fail(error instanceof Error ? error.message : 'Could not add this contact to Daily Entry. Please try again.');
    } finally {
      setDailyEntrySaving(false);
      setTimeout(() => setStatusFeedback(null), 6000);
    }
  };

  const toggleDailyEntryService = (key: string) => setDailyEntryForm(form => form && ({
    ...form, services: form.services.includes(key) ? form.services.filter(k => k !== key) : [...form.services, key]
  }));

  const changeConversation = async (patch: { assigned_staff_email?: string | null; status?: 'open' | 'resolved' }) => {
    if (!activeConv || convSaving) return;
    setConvSaving(true);
    const ok = await whatsappService.updateConversation(activeConv.id, patch);
    setConvSaving(false);
    if (ok) {
      setConversations(prev => prev.map(c => c.id === activeConv.id ? { ...c, ...patch } as InboxConversation : c));
      setStatusFeedback(patch.status === 'resolved' ? 'Chat marked as resolved.'
        : patch.status === 'open' ? 'Chat reopened.'
        : patch.assigned_staff_email ? `Chat assigned to ${staffLabel(patch.assigned_staff_email)}.` : 'Chat unassigned.');
    } else {
      setStatusFeedback('Could not save the change. Please check your connection and try again.');
    }
    setTimeout(() => setStatusFeedback(null), 4000);
  };

  const now = Date.now();
  const pending = conversations.filter(c => conversationMatchesFilter(c, 'pending', userEmail));
  const dueCount = pending.filter(c => pendingSummary(c, now)?.due).length;
  const byStaff = new Map<string, number>();
  for (const c of pending) {
    const staff = pendingStaff(c);
    byStaff.set(staff, (byStaff.get(staff) || 0) + 1);
  }
  const selectedStaff = byStaff.has(staffFilter) ? staffFilter : '*';
  const filterCounts: Record<InboxFilter, number> = {
    open: conversations.filter(c => conversationMatchesFilter(c, 'open', userEmail)).length,
    mine: conversations.filter(c => conversationMatchesFilter(c, 'mine', userEmail)).length,
    resolved: conversations.filter(c => conversationMatchesFilter(c, 'resolved', userEmail)).length,
    pending: pending.length,
    all: conversations.length
  };
  const staffChoices = assigneeOptions(userEmail, conversations, messages);
  const windowClosed = activeConv && !historyLoading ? replyWindowClosed(messages) : null;
  // A reply sent from the CRM can race the webhook's "sent from Bizylead" placeholder for the same message;
  // the real message wins.
  const realWaIds = new Set(messages.filter(m => !m.raw_payload?.sentFromBizylead && m.wa_message_id).map(m => m.wa_message_id));
  const placeholderShown = new Set<string>();
  const visibleMessages = messages.filter(m => {
    if (!m.raw_payload?.sentFromBizylead || !m.wa_message_id) return true;
    if (realWaIds.has(m.wa_message_id) || placeholderShown.has(m.wa_message_id)) return false;
    placeholderShown.add(m.wa_message_id);
    return true;
  });

  const filteredConversations = conversations.filter(c =>
    conversationMatchesFilter(c, listFilter, userEmail) &&
    (listFilter !== 'pending' || selectedStaff === '*' || pendingStaff(c) === selectedStaff) && (
    c.customer_name.toLowerCase().includes(searchQuery.toLowerCase()) ||
    (c.company_name && c.company_name.toLowerCase().includes(searchQuery.toLowerCase())) ||
    c.phone.includes(searchQuery) ||
    (c.last_message || '').toLowerCase().includes(searchQuery.toLowerCase()))
  );

  if (listFilter === 'pending') {
    filteredConversations.sort((a, b) => Number(pendingSummary(b, now)?.due) - Number(pendingSummary(a, now)?.due));
  }

  const getGridTemplateColumns = () => {
    if (isMobile) return '1fr';
    if (isTablet) return '300px minmax(0, 1fr)';
    return showClientContext ? '330px minmax(0, 1fr) 300px' : '360px minmax(0, 1fr)';
  };

  const avatar = (name: string, size?: 'sm' | 'lg') => (
    <span aria-hidden="true" className={`wa-avatar${size ? ` is-${size}` : ''}`} style={{ ['--h' as string]: avatarHue(name) } as React.CSSProperties}>
      {initials(name)}
    </span>
  );

  const refreshAll = () => {
    refreshConversations();
    if (activeConvId) loadHistory(activeConvId);
  };

  const filterTabs: [InboxFilter, string][] = [['open', 'Open'], ['mine', 'Mine'], ['resolved', 'Resolved'], ['all', 'All']];

  return (
    <div ref={workspaceRef} data-testid="whatsapp-workspace" className={`wa-root${isMobile ? ' wa-mobile' : ''}`}>

      {!(isMobile && mobileView === 'chat') && (
        <div className="wa-topbar">
          <div className="wa-brand">
            <span className="wa-brand-mark" aria-hidden="true"><MessageCircle size={22} strokeWidth={2.2} /></span>
            <div style={{ minWidth: 0 }}>
              <h1>WhatsApp Inbox</h1>
              <p>
                <span className={`wa-live${isOnline ? '' : ' wa-offline'}`}>{isOnline ? 'Live' : 'Offline'}</span>
                <span>· Shared team inbox · {conversations.length} chats</span>
              </p>
            </div>
          </div>
          <div className="wa-topbar-actions">
            <button type="button" className="wa-icon-btn" onClick={refreshAll} disabled={isRefreshing}
              aria-label="Refresh" title="Refresh conversations and messages" style={{ border: '1px solid var(--wa-line)' }}>
              <RotateCw size={16} className={isRefreshing ? 'animate-spin' : ''} />
            </button>
            <button type="button" className="wa-btn wa-btn-primary" onClick={() => setNewChatModalOpen(true)}>
              <Plus size={16} />
              <span>New Chat</span>
            </button>
          </div>
        </div>
      )}

      {statusFeedback && (
        <div className="wa-toast" role="status">
          <AlertCircle size={16} style={{ flexShrink: 0 }} />
          <span>{statusFeedback}</span>
        </div>
      )}

      <div className="wa-grid" style={{ gridTemplateColumns: getGridTemplateColumns() }}>

        {(!isMobile || mobileView === 'list') && (
          <div className="wa-list">
            <div className="wa-list-head">
              <button type="button" className="wa-pending-tab" aria-pressed={listFilter === 'pending'}
                onClick={() => { setListFilter('pending'); setStaffFilter('*'); setSearchQuery(''); }}>
                <ClipboardList size={16} /> Entry Pending
                <span className="wa-pending-count">{inboxError ? '–' : isRefreshing && !conversations.length ? '…' : filterCounts.pending}</span>
                {dueCount > 0 && <span className="wa-overdue">{dueCount} due</span>}
              </button>
              {inboxError && <span role="alert" className="wa-overdue">Inbox refresh failed. Counts may be out of date. Retrying…</span>}
              {listFilter === 'pending' && pending.length > 0 && (
                <select className="wa-select" aria-label="Pending by staff" value={selectedStaff}
                  onChange={e => setStaffFilter(e.target.value)}>
                  <option value="*">All staff ({pending.length})</option>
                  {[...byStaff].sort().map(([email, count]) => (
                    <option key={email} value={email}>{email ? staffLabel(email) : 'Unassigned'} ({count})</option>
                  ))}
                </select>
              )}
              <div className="wa-search">
                <Search size={15} />
                <input
                  type="text"
                  placeholder="Search name, company, phone…"
                  aria-label="Search conversations"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
              <div role="group" aria-label="Show conversations" className="wa-tabs">
                {filterTabs.map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className="wa-tab"
                    aria-pressed={listFilter === key}
                    aria-label={`${label} (${filterCounts[key]})`}
                    onClick={() => setListFilter(key)}
                  >
                    <span>{label}</span>
                    <span className="wa-tab-count">{filterCounts[key]}</span>
                  </button>
                ))}
              </div>
            </div>

            <div data-testid="whatsapp-conversations" className="wa-rows">
              {filteredConversations.length === 0 ? (
                <div className="wa-empty">
                  <span className="wa-empty-icon"><Inbox size={24} /></span>
                  <strong>{inboxError ? 'Unable to refresh' : searchQuery ? 'No matches' : listFilter === 'pending' ? 'No pending entries' : listFilter === 'resolved' ? 'Nothing resolved yet' : listFilter === 'mine' ? 'All clear' : 'No conversations'}</strong>
                  <span>
                    {inboxError ? 'Please check your connection.' : searchQuery ? 'Try a different name, company or number.'
                      : listFilter === 'pending' ? 'New customer chats without a Daily Entry or linked lead will appear here.'
                      : listFilter === 'mine' ? 'No open chats are assigned to you.'
                      : listFilter === 'resolved' ? 'No resolved chats.'
                      : 'No conversations found. Start one with New Chat.'}
                  </span>
                </div>
              ) : (
                filteredConversations.map(c => {
                  const summary = pendingSummary(c);
                  const isSelected = c.id === activeConvId;
                  const unread = c.unread_count > 0;
                  const open = () => { setActiveConvId(c.id); if (isMobile) setMobileView('chat'); };
                  return (
                    <div
                      key={c.id}
                      role="button"
                      tabIndex={0}
                      aria-label={`Open conversation with ${c.customer_name}`}
                      aria-current={isSelected ? 'true' : undefined}
                      className={`wa-row${isSelected ? ' is-active' : ''}${unread ? ' is-unread' : ''}`}
                      onKeyDown={event => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          setActiveConvId(c.id);
                          setMobileView('chat');
                        }
                      }}
                      onClick={open}
                    >
                      {avatar(c.customer_name)}
                      <div className="wa-row-body">
                        <div className="wa-row-top">
                          <span className="wa-row-name">{c.customer_name}</span>
                          <span className="wa-row-time">{listTimeLabel(c.last_message_at)}</span>
                        </div>
                        <div className="wa-row-bottom">
                          <p className="wa-row-preview">
                            {c.company_name && <span className="wa-row-company">{c.company_name} · </span>}
                            {withoutMediaHint(c.last_message)}
                          </p>
                          {unread && <span className="wa-unread" aria-label={`${c.unread_count} unread`}>{c.unread_count}</span>}
                        </div>
                        {summary && (
                          <div className="wa-row-call">
                            <strong className={summary.due || summary.overdue ? 'wa-overdue' : ''}>
                              {summary.label}{summary.overdue && ' · 24h+'}
                            </strong>
                            {c.callback_at && <span>{callTime(c.callback_at)}</span>}
                            {c.call_result && c.call_at && <span>{staffLabel(c.call_actor)} · {callTime(c.call_at)}</span>}
                          </div>
                        )}
                        {(c.assigned_staff_email || isResolved(c)) && (
                          <div className="wa-tags">
                            {c.assigned_staff_email && (
                              <span className="wa-tag" title={`Assigned to ${c.assigned_staff_email}`}>
                                <UserRound size={10} />{staffLabel(c.assigned_staff_email)}
                              </span>
                            )}
                            {isResolved(c) && <span className="wa-tag is-muted"><CheckCircle2 size={10} />Resolved</span>}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {(!isMobile || mobileView === 'chat') && (
          activeConv ? (
            <div className="wa-chat">
              <div className="wa-chat-head">
                <div className="wa-chat-who">
                  {isMobile && (
                    <button type="button" className="wa-icon-btn" onClick={() => setMobileView('list')} aria-label="Back" title="Back to conversation list">
                      <ArrowLeft size={18} />
                    </button>
                  )}
                  {avatar(activeConv.customer_name, 'sm')}
                  <div>
                    <h3 className="wa-chat-name">{activeConv.customer_name}</h3>
                    <span className="wa-chat-sub">
                      {[activeConv.company_name, activeConv.phone].filter(Boolean).join(' · ')}
                    </span>
                  </div>
                </div>
                <div className="wa-chat-icons">
                  {isMobile && (
                    <button type="button" className="wa-icon-btn" disabled={isRefreshing} onClick={refreshAll} aria-label="Refresh" title="Refresh">
                      <RotateCw size={16} className={isRefreshing ? 'animate-spin' : ''} />
                    </button>
                  )}
                  <button type="button" className="wa-icon-btn" onClick={() => setFollowUpModalOpen(true)} aria-label="Follow-up" title="Schedule follow-up">
                    <CalendarClock size={17} />
                  </button>
                  <a
                    href={`https://wa.me/${normalizeIndianPhone(activeConv.phone)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="wa-icon-btn"
                    aria-label="Open in WhatsApp"
                    title="Open in WhatsApp Web"
                  >
                    <ExternalLink size={16} />
                  </a>
                  <button
                    type="button"
                    className="wa-icon-btn"
                    aria-pressed={showClientContext}
                    onClick={() => setShowClientContext(prev => !prev)}
                    aria-label="Context"
                    title={showClientContext ? 'Hide client details' : 'Show client details'}
                  >
                    <PanelRight size={17} />
                  </button>
                </div>
              </div>

              <div className="wa-chat-bar">
                <label className="wa-assign">
                  <UserRound size={14} aria-hidden="true" />
                  <select
                    className="wa-select"
                    aria-label="Assign chat to"
                    value={activeConv.assigned_staff_email || ''}
                    disabled={convSaving}
                    onChange={event => changeConversation({ assigned_staff_email: event.target.value || null })}
                    title="Assign this chat to a staff member"
                  >
                    <option value="">Unassigned</option>
                    {staffChoices.map(email => (
                      <option key={email} value={email}>
                        {email.toLowerCase() === userEmail.toLowerCase() ? `Me (${staffLabel(email)})` : staffLabel(email)}
                      </option>
                    ))}
                  </select>
                </label>
                {!isMobile && <span style={{ flex: 1 }} />}
                {activeConv.lead_id ? (
                  <span className="wa-tag" style={{ height: 30, fontSize: '0.72rem', padding: '0 0.6rem' }} title="Linked to CRM Lead">
                    <BadgeCheck size={13} /> {activeConv.lead_number || (linkedLead?.lead_number ?? 'Lead linked')}
                  </span>
                ) : activeDailyEntry ? (
                  <span className="wa-tag is-green" style={{ height: 30, fontSize: '0.72rem', padding: '0 0.6rem' }} title={`Daily Entry ${activeDailyEntry.date}: ${activeDailyEntry.status}`}>
                    <ClipboardList size={13} /> In Daily Entry
                  </span>
                ) : (
                  <button type="button" onClick={addToDailyEntry} disabled={dailyEntrySaving} className="wa-btn wa-btn-sm wa-btn-blue" title="Add this contact to Daily Entry so the team can call and qualify it">
                    <ClipboardList size={14} />
                    <span>{dailyEntrySaving ? 'Adding…' : 'Add to Daily Entry'}</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={convSaving}
                  onClick={() => changeConversation({ status: isResolved(activeConv) ? 'open' : 'resolved' })}
                  className={`wa-btn wa-btn-sm${isResolved(activeConv) ? '' : ' wa-btn-success'}`}
                  title={isResolved(activeConv) ? 'Reopen this chat' : 'Mark this chat as resolved'}
                >
                  {isResolved(activeConv) ? <RotateCcw size={14} /> : <CheckCircle2 size={14} />}
                  <span>{isResolved(activeConv) ? 'Reopen' : 'Resolve'}</span>
                </button>
              </div>

              {!activeDailyEntry && !activeConv.lead_id && (
                <WhatsAppCallStatus key={activeConv.id} chat={activeConv} refresh={refreshConversations} />
              )}

              <div className="wa-feed-wrap">
                <div
                  ref={messageFeedRef}
                  data-testid="whatsapp-message-feed"
                  className="wa-feed"
                  onScroll={() => {
                    const feed = messageFeedRef.current;
                    if (!feed) return;
                    stickToBottomRef.current = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 48;
                    if (stickToBottomRef.current) setNewMessagesBelow(false);
                  }}
                >
                  {historyError && (
                    <div role="alert" className="wa-notice" style={{ margin: '0 0 0.5rem' }}>
                      <AlertCircle size={15} />
                      <span>{historyError} <button type="button" className="wa-btn wa-btn-sm" onClick={() => activeConvId && loadHistory(activeConvId)}>Retry loading</button></span>
                    </div>
                  )}
                  {historyLoading ? (
                    <div role="status" className="wa-empty"><RotateCw size={18} className="animate-spin" /> Loading messages…</div>
                  ) : visibleMessages.length === 0 ? (
                    <div className="wa-empty">
                      <span className="wa-empty-icon"><MessageCircle size={24} /></span>
                      <strong>No messages yet</strong>
                      <span>No messages yet in this conversation.</span>
                    </div>
                  ) : (
                    visibleMessages.map((msg, index) => {
                      const isStaff = msg.sender_type === 'staff';
                      const prev = visibleMessages[index - 1];
                      const newDay = !prev || !sameDay(prev.timestamp || prev.created_at, msg.timestamp || msg.created_at);
                      const grouped = !newDay && !!prev && prev.sender_type === msg.sender_type && (prev.sender_email || prev.sender_name) === (msg.sender_email || msg.sender_name);
                      const filePrefix = msg.attachment_name ? `📄 ${msg.attachment_name}` : '';
                      const bodyText = filePrefix && (msg.text || '').startsWith(filePrefix)
                        ? (msg.text.slice(filePrefix.length).startsWith(': ') ? msg.text.slice(filePrefix.length + 2) : '')
                        : msg.text;
                      const fileKind = msg.attachment_type === 'pdf' || /\.pdf$/i.test(msg.attachment_name || '') ? 'PDF document' : 'Document';
                      const media = typeof msg.raw_payload?.media?.id === 'string' ? msg.raw_payload.media as { id: string; kind?: string } : null;
                      const shownText = media ? (bodyText || '').replace(/\s*\(open Bizylead to view\)/, '') : bodyText;
                      return (
                        <React.Fragment key={msg.id}>
                          {newDay && <div className="wa-day">{dayLabel(msg.timestamp || msg.created_at)}</div>}
                          <div className={`wa-msg${isStaff ? ' is-out' : ''}${grouped ? ' is-grouped' : ''}${msg.status === 'failed' ? ' is-failed' : ''}`}>
                            <div className="wa-bubble">
                              {isStaff && !grouped && <span className="wa-sender">{msg.sender_name}</span>}
                              {msg.attachment_name && (
                                <div className="wa-file">
                                  <span className="wa-file-icon"><FileText size={17} /></span>
                                  <span style={{ minWidth: 0 }}>
                                    <span className="wa-file-name">{msg.attachment_name}</span>
                                    <span className="wa-file-kind">{fileKind}{media ? '' : ' · open Bizylead to view'}</span>
                                  </span>
                                </div>
                              )}
                              {shownText && <p className={`wa-text${msg.raw_payload?.sentFromBizylead ? ' is-placeholder' : ''}`}>{shownText}</p>}
                              {media && <WhatsAppMedia key={msg.id} messageId={msg.id} kind={media.kind} />}
                              {msg.status === 'failed' && (
                                <span role="status" className="wa-fail-note">
                                  <AlertCircle size={13} style={{ flexShrink: 0, marginTop: 1 }} />
                                  <span>{msg.error_message || 'Send failed.'} Check delivery before manually retrying.</span>
                                </span>
                              )}
                              <span className="wa-meta">
                                {new Date(msg.timestamp).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                                {isStaff && (
                                  <span title={`Status: ${msg.status}${msg.error_message ? ` (${msg.error_message})` : ''}`} style={{ display: 'inline-flex' }}>
                                    {msg.status === 'queued' && <Clock size={12} />}
                                    {msg.status === 'sent' && <Check size={13} />}
                                    {msg.status === 'delivered' && <CheckCheck size={13} />}
                                    {msg.status === 'read' && <CheckCheck size={13} color="#3b82f6" />}
                                    {msg.status === 'failed' && <AlertCircle size={12} color="var(--wa-red)" />}
                                  </span>
                                )}
                              </span>
                            </div>
                          </div>
                        </React.Fragment>
                      );
                    })
                  )}
                  <div ref={messagesEndRef} />
                </div>
                {newMessagesBelow && (
                  <button type="button" className="wa-jump" onClick={() => {
                    stickToBottomRef.current = true;
                    if (messageFeedRef.current) messageFeedRef.current.scrollTop = messageFeedRef.current.scrollHeight;
                    setNewMessagesBelow(false);
                  }}>
                    <ChevronDown size={14} /> Jump to latest messages
                  </button>
                )}
              </div>

              {windowClosed && (
                <div role="note" data-testid="whatsapp-24h-warning" className="wa-notice" style={{ marginTop: '0.5rem' }}>
                  <Clock size={15} />
                  <span>
                    {windowClosed === 'never'
                      ? 'This customer has not messaged yet. WhatsApp may not deliver a normal message until they write to you - they can start the chat, or send an approved template from Bizylead.'
                      : `More than 24 hours since this customer's last message (window closed ${windowClosed.toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}). WhatsApp will not deliver a normal message - send an approved template from Bizylead, or call them.`}
                  </span>
                </div>
              )}

              <div className="wa-dock">
                <div className="wa-quick">
                  <span className="wa-quick-label"><Zap size={12} /> Quick replies</span>
                  {QUICK_TEMPLATES.map((tmpl, idx) => (
                    <button key={idx} type="button" className="wa-chip" onClick={() => handleSelectTemplate(tmpl.text)} disabled={isSending} title={tmpl.text}>
                      {tmpl.title}
                    </button>
                  ))}
                </div>

                <form data-testid="whatsapp-composer" onSubmit={handleSendMessage} className="wa-composer">
                  <div className="wa-input">
                    <textarea
                      aria-label="Message"
                      rows={1}
                      disabled={isSending}
                      placeholder="Type a message"
                      value={inputText}
                      onChange={(e) => updateDraft(e.target.value)}
                      onKeyDown={event => {
                        if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                          event.preventDefault();
                          handleSendMessage();
                        }
                      }}
                      style={{ height: inputText.includes('\n') || inputText.length > 70 ? 72 : 34 }}
                    />
                    {inputText && (
                      <button type="button" className="wa-icon-btn" aria-label="Discard draft" title="Discard draft" disabled={isSending}
                        onClick={() => {
                          if (draftScope) setDraftStorageError(!whatsappDrafts.discard(draftScope));
                          setInputText('');
                        }}>
                        <X size={15} />
                      </button>
                    )}
                  </div>
                  <button
                    type="submit"
                    className="wa-send"
                    aria-label={isSending ? 'Sending…' : 'Send'}
                    title={isSending ? 'Sending…' : 'Send (Enter)'}
                    disabled={isSending || !inputText.trim() || !isOnline || historyLoading}
                  >
                    {isSending ? <RotateCw size={18} className="animate-spin" /> : <Send size={18} style={{ marginLeft: -2 }} />}
                  </button>
                </form>
                {draftStorageError && <div role="status" className="wa-hint is-error">Draft storage is unavailable. Your text is kept in this view; keep the page open until storage is restored.</div>}
                <div className={`wa-hint${isOnline ? '' : ' is-error'}`}>
                  {!isOnline ? 'Offline — your draft is kept in this conversation.' : 'Enter to send · Shift+Enter for a new line. File uploads are not available in this release.'}
                </div>
              </div>
            </div>
          ) : (
            <div className="wa-placeholder">
              <div className="wa-empty">
                <span className="wa-empty-icon"><MessageCircle size={26} /></span>
                <strong>Your team inbox</strong>
                <span>Select a conversation to view chat history.</span>
              </div>
            </div>
          )
        )}

        {showClientContext && (!isMobile || mobileView === 'chat') && activeConv && (
          <aside className={`wa-side${windowWidth < 1150 ? ' is-drawer' : ''}`} aria-label="Client details">
            <div className="wa-side-head">
              <span className="wa-side-title">Client details</span>
              <button type="button" className="wa-icon-btn" onClick={() => setShowClientContext(false)} aria-label="Close Context Drawer" title="Close Context Drawer">
                <X size={16} />
              </button>
            </div>

            <div className="wa-profile">
              {avatar(activeConv.customer_name, 'lg')}
              <strong>{activeConv.customer_name}</strong>
              {activeConv.company_name && <span>{activeConv.company_name}</span>}
              <span style={{ fontVariantNumeric: 'tabular-nums' }}>{activeConv.phone}</span>
              <div className="wa-profile-actions">
                <a href={`tel:${activeConv.phone}`} className="wa-btn wa-btn-sm"><Phone size={13} /> Call</a>
                <a href={`https://wa.me/${normalizeIndianPhone(activeConv.phone)}`} target="_blank" rel="noopener noreferrer" className="wa-btn wa-btn-sm" style={{ color: 'var(--wa-green-strong)' }}>
                  <ExternalLink size={13} /> WhatsApp
                </a>
              </div>
            </div>

            <div className="wa-card">
              <h4>Conversation</h4>
              <dl className="wa-facts">
                <div><dt>Status</dt><dd>{isResolved(activeConv) ? <span className="wa-tag is-muted">Resolved</span> : <span className="wa-tag is-green">Open</span>}</dd></div>
                <div><dt>Assigned to</dt><dd>{activeConv.assigned_staff_email ? staffLabel(activeConv.assigned_staff_email) : 'Nobody yet'}</dd></div>
                <div><dt>Last message</dt><dd>{listTimeLabel(activeConv.last_message_at)}</dd></div>
                <div><dt>Reply window</dt><dd>{windowClosed ? 'Closed (template only)' : historyLoading ? '…' : 'Open'}</dd></div>
              </dl>
            </div>

            {activeConv.lead_id ? (
              <div className="wa-card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem', gap: '0.5rem' }}>
                  <h4 style={{ margin: 0 }}><BadgeCheck size={14} color="var(--wa-blue)" /> {linkedLead?.lead_number || activeConv.lead_number}</h4>
                  <span className="wa-tag">{linkedLead?.status || 'Lead'}</span>
                </div>
                {linkedLead?.service_required && <div style={{ fontSize: '0.8rem', fontWeight: 600 }}>{linkedLead.service_required}</div>}
                {(linkedLead?.campaign_location || linkedLead?.location) && (
                  <div style={{ fontSize: '0.74rem', color: 'var(--wa-muted)', marginTop: '0.15rem' }}>{linkedLead.campaign_location || linkedLead.location}</div>
                )}
                {onOpenLead && (
                  <button type="button" onClick={() => onOpenLead(activeConv.lead_id!)} className="wa-btn wa-btn-sm" style={{ width: '100%', marginTop: '0.7rem' }}>
                    <Eye size={13} /> <span>View Lead Drawer</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="wa-card is-dashed">
                <h4><ClipboardList size={14} color="var(--wa-blue)" /> Not in CRM Leads</h4>
                {activeDailyEntry ? (
                  <p>In Daily Entry since {activeDailyEntry.date} ({activeDailyEntry.status}). Use "Qualify as Lead" in Daily Report once it is a real enquiry.</p>
                ) : (
                  <>
                    <p>Add this contact to Daily Entry so the team can call and qualify it. Qualified contacts become leads from Daily Report.</p>
                    <button type="button" onClick={addToDailyEntry} disabled={dailyEntrySaving} className="wa-btn wa-btn-blue" style={{ width: '100%' }}>
                      <ClipboardList size={14} /> <span>{dailyEntrySaving ? 'Adding…' : 'Add to Daily Entry'}</span>
                    </button>
                  </>
                )}
                <button type="button" onClick={() => setSaveLeadModalOpen(true)} className="wa-btn wa-btn-sm" style={{ width: "100%", marginTop: "0.5rem" }} title="Only for clear enquiries: create the CRM lead straight away">
                  <UserPlus size={13} /> <span>Save directly as lead</span>
                </button>
              </div>
            )}
          </aside>
        )}
      </div>

      {dailyEntryForm && activeConv && dailyEntryForm.conversationId === activeConv.id && (
        <div className="wa-modal-backdrop" onClick={event => { if (event.target === event.currentTarget && !dailyEntrySaving) setDailyEntryForm(null); }}>
          <div className="wa-modal wa-entry-modal" role="dialog" aria-modal="true" aria-labelledby="wa-daily-entry-title">
            <div className="wa-modal-head">
              <span className="wa-brand-mark" aria-hidden="true" style={{ width: 36, height: 36, borderRadius: 10 }}><ClipboardList size={18} /></span>
              <h3 id="wa-daily-entry-title">Add {activeConv.customer_name} to Daily Entry</h3>
              <button type="button" className="wa-icon-btn" onClick={() => setDailyEntryForm(null)} disabled={dailyEntrySaving} aria-label="Close" title="Close">
                <X size={18} />
              </button>
            </div>
            <p className="wa-daily-latest">Entry Date: <strong>{getKolkataToday().split('-').reverse().join('-')}</strong> (set automatically when saved)</p>
            {(() => {
              const set = (patch: Partial<NonNullable<typeof dailyEntryForm>>) => setDailyEntryForm(current => current && ({ ...current, ...patch, error: '' }));
              const field = (id: string, label: string, key: 'companyName' | 'contactPerson' | 'phone' | 'otherPhone' | 'location' | 'email', placeholder: string, type = 'text', required = false) => (
                <div className="wa-field">
                  <label htmlFor={id}>{label}{required && <span className="wa-req"> *</span>}</label>
                  <input id={id} type={type} value={dailyEntryForm[key]} placeholder={placeholder} maxLength={200}
                    onChange={event => set({ [key]: event.target.value })} />
                </div>
              );
              return (
                <div className="wa-entry-grid">
                  {field('wa-de-company', 'Company / Business Name', 'companyName', 'e.g. Nirapara, Devon Foods', 'text', true)}
                  {field('wa-de-contact', 'Contact Person', 'contactPerson', 'e.g. Syam (Marketing Manager)')}
                  {field('wa-de-phone', 'Phone Number', 'phone', 'e.g. 9847012345', 'tel', true)}
                  {field('wa-de-other-phone', 'Other Phone / Landline', 'otherPhone', 'Alternate mobile or office line', 'tel')}
                  {field('wa-de-location', 'Location / City', 'location', 'e.g. Palakkad, Kochi, Thrissur')}
                  {field('wa-de-email', 'Email Address', 'email', 'e.g. marketing@company.com', 'email')}
                  <div className="wa-field">
                    <label htmlFor="wa-de-status">Call Result / Status<span className="wa-req"> *</span></label>
                    <select id="wa-de-status" value={dailyEntryForm.callStatus} onChange={event => set({ callStatus: event.target.value as TelecallingStatus })}>
                      {TELECALLING_STATUSES.map(status => <option key={status} value={status}>{status}</option>)}
                    </select>
                  </div>
                </div>
              );
            })()}
            {dailyEntryPhone(dailyEntryForm.phone) !== dailyEntryPhone(activeConv.phone) && (
              <p className="wa-daily-latest">The WhatsApp number will be kept as the alternate number to link this chat.</p>
            )}
            <fieldset className="wa-services">
              <legend>Services needed <span>(optional - tick what the customer needs)</span></legend>
              <div className="wa-services-grid">
                {DAILY_ENTRY_SERVICES.map(option => (
                  <label key={option.value} className={`wa-service${dailyEntryForm.services.includes(option.value) ? ' is-on' : ''}`}>
                    <input type="checkbox" checked={dailyEntryForm.services.includes(option.value)} onChange={() => toggleDailyEntryService(option.value)} />
                    <span>{option.label}</span>
                  </label>
                ))}
              </div>
              {dailyEntryForm.services.includes('other') && (
                <div className="wa-field" style={{ marginTop: '0.6rem' }}>
                  <label htmlFor="wa-daily-other">Describe the custom requirement</label>
                  <input id="wa-daily-other" type="text" value={dailyEntryForm.other} maxLength={200}
                    onChange={event => { const other = event.target.value; setDailyEntryForm(form => form && ({ ...form, other })); }} />
                </div>
              )}
            </fieldset>
            <div className="wa-field" style={{ marginTop: '0.9rem' }}>
              <label htmlFor="wa-de-feedback">Feedback / Remarks<span className="wa-req"> *</span></label>
              <textarea id="wa-de-feedback" rows={3} value={dailyEntryForm.feedback} maxLength={2000}
                placeholder="e.g. Sent LED Van advertising details; will contact next week."
                onChange={event => { const feedback = event.target.value; setDailyEntryForm(form => form && ({ ...form, feedback, error: '' })); }} />
            </div>
            {dailyEntryForm.error && (
              <p role="alert" className="wa-fail-note" style={{ marginTop: '0.75rem' }}>
                <AlertCircle size={14} style={{ flexShrink: 0, marginTop: 1 }} /> <span>{dailyEntryForm.error}</span>
              </p>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', marginTop: '1rem' }}>
              <button type="button" className="wa-btn" onClick={() => setDailyEntryForm(null)} disabled={dailyEntrySaving}>Cancel</button>
              <button type="button" className="wa-btn wa-btn-primary" onClick={saveDailyEntry} disabled={dailyEntrySaving}>
                {dailyEntrySaving ? 'Adding…' : 'Add to Daily Entry'}
              </button>
            </div>
          </div>
        </div>
      )}

      {newChatModalOpen && (
        <div className="wa-modal-backdrop" onClick={event => { if (event.target === event.currentTarget) setNewChatModalOpen(false); }}>
          <div className="wa-modal" role="dialog" aria-modal="true" aria-labelledby="wa-new-chat-title">
            <div className="wa-modal-head">
              <span className="wa-brand-mark" aria-hidden="true" style={{ width: 36, height: 36, borderRadius: 10 }}><MessageCircle size={18} /></span>
              <h3 id="wa-new-chat-title">Start WhatsApp Chat</h3>
              <button type="button" className="wa-icon-btn" onClick={() => setNewChatModalOpen(false)} aria-label="Close" title="Close">
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleStartNewChat} style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
              <div className="wa-field">
                <label htmlFor="wa-new-phone">Mobile / WhatsApp Number *</label>
                <input id="wa-new-phone" type="tel" placeholder="e.g. 9846012345 or +919846012345" value={newChatPhone} onChange={(e) => setNewChatPhone(e.target.value)} required autoFocus />
              </div>
              <div className="wa-field">
                <label htmlFor="wa-new-name">Customer Name (Optional)</label>
                <input id="wa-new-name" type="text" placeholder="e.g. Rahul Sharma" value={newChatName} onChange={(e) => setNewChatName(e.target.value)} />
              </div>
              <div className="wa-field">
                <label htmlFor="wa-new-company">Company Name (Optional)</label>
                <input id="wa-new-company" type="text" placeholder="e.g. Kerala Builders" value={newChatCompany} onChange={(e) => setNewChatCompany(e.target.value)} />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', marginTop: '0.35rem' }}>
                <button type="button" className="wa-btn" onClick={() => setNewChatModalOpen(false)}>Cancel</button>
                <button type="submit" className="wa-btn wa-btn-primary" disabled={!newChatPhone.trim()}>Open Chat</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Save as Lead Modal */}
      {saveLeadModalOpen && activeConv && (
        <SaveAsLeadModal
          isOpen={saveLeadModalOpen}
          onClose={() => setSaveLeadModalOpen(false)}
          conversation={activeConv}
          userEmail={userEmail}
          companyId={companyId}
          onSaved={(savedLead) => {
            setConversations(prev => prev.map(c => 
              c.id === activeConv.id 
                ? { ...c, lead_id: savedLead.id, lead_number: savedLead.lead_number, company_name: savedLead.company_name || c.company_name }
                : c
            ));
            setStatusFeedback(`Saved as Lead ${savedLead.lead_number}!`);
            setTimeout(() => setStatusFeedback(null), 4000);
          }}
        />
      )}

      {/* Follow-up modal from chat */}
      {followUpModalOpen && activeConv && (
        <FollowUpModal
          followUp={null}
          isOpen={followUpModalOpen}
          onClose={() => setFollowUpModalOpen(false)}
          onSaved={() => {
            setFollowUpModalOpen(false);
          }}
          userEmail={userEmail}
          companyId={officeService.getActiveCompanyId() || undefined}
        />
      )}

    </div>
  );
};
