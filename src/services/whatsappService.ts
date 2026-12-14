import type { CallOutcome, InboxConversation } from '../utils/whatsappInbox';
import { authenticatedHeaders } from './apiAuth';
import type { 
  WhatsAppConversation, 
  WhatsAppMessage, 
  WhatsAppSenderType,
  WhatsAppSendResult,
  Document, 
  Lead 
} from '../types';
import { supabase, isCloudActive, dbService } from './db';
import { normalizeIndianPhone, documentShareLink } from '../utils/whatsappShare';
import { normalizeAdvance, calculateBalanceDue } from '../utils/calculations';
import { leadService } from './leadService';

const CONVERSATIONS_KEY = 'docgen_whatsapp_conversations';
const MESSAGES_KEY = 'docgen_whatsapp_messages';

function getLocal<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function setLocal<T>(key: string, val: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch (e) {
    console.error(`[whatsappService] localStorage write failed for key ${key}:`, e);
  }
}

class WhatsAppService {
  /**
   * Helper to filter out legacy synthetic lead records and system/owner management reports
   */
  private isCustomerConversation(c: WhatsAppConversation): boolean {
    if (!c || !c.customer_name) return false;
    if (c.id.startsWith('conv_lead_')) return false;
    if (c.customer_name.toLowerCase().includes('company owner') || c.customer_name.toLowerCase().includes('reports')) return false;
    if (c.phone && c.phone.includes('8589909034')) return false;
    if (c.last_message && c.last_message.includes('CRM FOLLOW-UPS COMPLETED')) return false;
    return true;
  }

  // Only the inbox needs call metadata. Never fall back to another session's
  // cached chats when the live queue is unavailable.
  async getEntryInbox(companyId?: string): Promise<InboxConversation[]> {
    if (!isCloudActive() || !supabase) return this.getConversations(companyId);
    const chats = new Map<string, InboxConversation>();
    const size = 500;
    for (let start = 0; ; start += size) {
      const { data, error } = await supabase.from('whatsapp_entry_inbox').select('*')
        .order('last_message_at', { ascending: false }).order('id').range(start, start + size - 1);
      if (error || !data) throw new Error('Could not refresh the inbox.');
      for (const chat of data) if (this.isCustomerConversation(chat)) chats.set(chat.id, chat);
      if (data.length < size) return [...chats.values()];
    }
  }

  async checkInboxEntry(id: string): Promise<InboxConversation | null> {
    if (!isCloudActive() || !supabase) return null;
    const { data, error } = await supabase.from('whatsapp_entry_inbox').select('*').eq('id', id).single();
    if (error || !data) throw new Error('Could not check Daily Entry. Please try again.');
    return data;
  }

  async recordCall(chat: InboxConversation, outcome: CallOutcome, callbackAt?: string) {
    if (!isCloudActive() || !supabase) throw new Error('Connect to the CRM to record a call.');
    const { error } = await supabase.rpc('record_whatsapp_call', {
      p_conversation: chat.id, p_outcome: outcome, p_callback_at: callbackAt ?? null,
      p_last_customer_at: chat.last_customer_at, p_previous_at: chat.call_at ?? null
    });
    if (error) throw new Error(error.code === 'PT409'
      ? 'This chat changed. Check the latest update and try again.'
      : 'Call status was not saved. Check your connection and try again.');
  }

  /**
   * Fetches all WhatsApp conversations (cloud-first with local fallback).
   * Note: Dedicated strictly to real WhatsApp client conversations. System/owner reports are excluded.
   */
  async getConversations(_companyId?: string | null): Promise<WhatsAppConversation[]> {
    let baseList: WhatsAppConversation[] = [];
    let cloudAnswered = false;

    if (isCloudActive() && supabase) {
      try {
        const query = supabase
          .from('whatsapp_conversations')
          .select('*')
          .order('last_message_at', { ascending: false });

        const { data, error } = await query;
        if (!error && data) {
          // The cloud answered, so its answer is the truth even when it is empty (for example an
          // account that may not see any conversation). The local copy is only a fallback for when
          // the cloud cannot be reached; sign-out does not clear it, so on a shared browser it can
          // hold another person's chats.
          cloudAnswered = true;
          baseList = (data as WhatsAppConversation[]).filter(c => this.isCustomerConversation(c));
          setLocal(CONVERSATIONS_KEY, baseList);
        }
      } catch (err) {
        console.warn('[whatsappService] Failed to load conversations from cloud, falling back to local cache:', err);
      }
    }

    if (!cloudAnswered) {
      const local = getLocal<WhatsAppConversation[]>(CONVERSATIONS_KEY, []);
      baseList = local.filter(c => this.isCustomerConversation(c));
    }

    // If still empty, automatically create conversations for recent CRM leads so staff have active contacts
    if (baseList.length === 0) {
      try {
        const leads = leadService.getLeads();
        if (leads && leads.length > 0) {
          const generatedConvs: WhatsAppConversation[] = leads
            .filter(l => l.phone || l.whatsapp_number)
            .slice(0, 10)
            .map(l => ({
              id: `conv_${l.id}`,
              company_id: l.company_id,
              customer_name: l.customer_name || 'Client',
              company_name: l.company_name,
              phone: normalizeIndianPhone(l.whatsapp_number || l.phone),
              lead_id: l.id,
              lead_number: l.lead_number,
              last_message: l.service_required ? `Inquiry for ${l.service_required}` : 'Inquiry conversation initiated',
              last_message_at: l.updated_at || l.created_at || new Date().toISOString(),
              unread_count: 0,
              status: 'open',
              created_at: l.created_at || new Date().toISOString(),
              updated_at: l.updated_at || new Date().toISOString()
            }));

          if (generatedConvs.length > 0) {
            setLocal(CONVERSATIONS_KEY, generatedConvs);
            baseList = generatedConvs;
          }
        }
      } catch (err) {
        console.warn('[whatsappService] Failed to auto-generate conversations from leads:', err);
      }
    }

    return baseList;
  }

  /** Downloads a customer's voice note, photo, video or PDF through the server (WhatsApp files expire after ~30 days). */
  async fetchMedia(messageId: string): Promise<Blob> {
    const { 'Content-Type': _json, ...headers } = await authenticatedHeaders();
    const response = await fetch(`/api/whatsapp-media?message_id=${encodeURIComponent(messageId)}`, { headers });
    if (!response.ok) {
      let message = 'Could not open this file.';
      try { message = (await response.json()).error || message; } catch { /* not JSON */ }
      throw new Error(message);
    }
    return response.blob();
  }

  /**
   * Fetches messages for a specific conversation.
   * Note: Dedicated strictly to WhatsApp messages. CRM activities are NOT auto-merged.
   */
  async getMessages(conversationId: string): Promise<WhatsAppMessage[]> {
    let cloudMsgs: WhatsAppMessage[] = [];

    if (isCloudActive() && supabase) {
      try {
        const { data, error } = await supabase
          .from('whatsapp_messages')
          .select('*')
          .eq('conversation_id', conversationId)
          .order('created_at', { ascending: true });

        if (!error && data) {
          const allLocal = getLocal<Record<string, WhatsAppMessage[]>>(MESSAGES_KEY, {});
          allLocal[conversationId] = data as WhatsAppMessage[];
          setLocal(MESSAGES_KEY, allLocal);
          cloudMsgs = data as WhatsAppMessage[];
        }
      } catch (err) {
        console.warn('[whatsappService] Failed to load messages from cloud, falling back to local cache:', err);
      }
    }

    const all = getLocal<Record<string, WhatsAppMessage[]>>(MESSAGES_KEY, {});
    const msgs = cloudMsgs.length > 0 ? [...cloudMsgs] : [...(all[conversationId] || [])];

    return msgs;
  }

  /**
   * Links a WhatsApp conversation to a CRM lead when the user decides to save as lead.
   */
  async linkLeadToConversation(conversationId: string, lead: Lead): Promise<void> {
    const convs = getLocal<WhatsAppConversation[]>(CONVERSATIONS_KEY, []);
    const idx = convs.findIndex(c => c.id === conversationId);
    if (idx >= 0) {
      convs[idx].lead_id = lead.id;
      convs[idx].lead_number = lead.lead_number;
      if (lead.company_name) convs[idx].company_name = lead.company_name;
      setLocal(CONVERSATIONS_KEY, convs);
    }

    if (isCloudActive() && supabase) {
      try {
        await supabase
          .from('whatsapp_conversations')
          .update({
            lead_id: lead.id,
            lead_number: lead.lead_number,
            company_name: lead.company_name || null,
            updated_at: new Date().toISOString()
          })
          .eq('id', conversationId);
      } catch (err) {
        console.error('[whatsappService] Failed to link lead to conversation in cloud:', err);
      }
    }
  }

  /**
   * Sends a message via Meta Cloud API and stores to database/local.
   */
  async sendMessage(params: {
    conversationId: string;
    phone: string;
    text: string;
    senderType?: WhatsAppSenderType;
    senderName: string;
    senderEmail?: string;
    companyId?: string;
    attachment?: { type: 'pdf' | 'image' | 'route_map' | 'document'; name: string; url: string };
  }): Promise<WhatsAppMessage> {
    const {
      conversationId,
      phone,
      text,
      senderType = 'staff',
      senderName,
      senderEmail,
      companyId,
      attachment
    } = params;

    const newMsg: WhatsAppMessage = {
      id: crypto.randomUUID(),
      conversation_id: conversationId,
      company_id: companyId,
      sender_type: senderType,
      sender_name: senderName,
      sender_email: senderEmail,
      text,
      timestamp: new Date().toISOString(),
      status: 'queued',
      attachment_type: attachment?.type,
      attachment_name: attachment?.name,
      attachment_url: attachment?.url,
      created_at: new Date().toISOString()
    };

    // Save locally first for instant optimistic response
    const all = getLocal<Record<string, WhatsAppMessage[]>>(MESSAGES_KEY, {});
    const msgs = all[conversationId] || [];
    msgs.push(newMsg);
    all[conversationId] = msgs;
    setLocal(MESSAGES_KEY, all);

    // Update conversation last message in local
    const convs = getLocal<WhatsAppConversation[]>(CONVERSATIONS_KEY, []);
    const idx = convs.findIndex(c => c.id === conversationId);
    if (idx >= 0) {
      convs[idx].last_message = text || (attachment ? `[${attachment.name}]` : '');
      convs[idx].last_message_at = newMsg.timestamp;
      setLocal(CONVERSATIONS_KEY, convs);
    }

    // Outbound API dispatch via /api/whatsapp serverless function
    let waMsgId: string | undefined;
    try {
      const response = await fetch('/api/whatsapp?action=send-message', {
        method: 'POST',
        headers: await authenticatedHeaders(),
        body: JSON.stringify({
          phone,
          type: attachment?.url ? 'document' : 'text',
          text,
          media_url: attachment?.url,
          media_filename: attachment?.name,
          conversation_id: conversationId,
          company_id: companyId,
          sender_name: senderName,
          sender_email: senderEmail
        })
      });

      if (response.ok) {
        const resData = await response.json();
        if (!resData.success || resData.simulated || !resData.messageId) {
          throw new Error('WhatsApp did not confirm message acceptance.');
        }
        waMsgId = resData.messageId;
        newMsg.status = 'sent';
        newMsg.wa_message_id = waMsgId;
      } else {
        const errData = await response.json().catch(() => null);
        const errMsg = errData?.error || `HTTP ${response.status}`;
        console.warn('[whatsappService] Outbound API dispatch returned error:', response.status, errMsg);
        newMsg.status = 'failed';
        newMsg.error_message = errMsg;
      }
    } catch (apiErr) {
      console.warn('[whatsappService] Could not reach WhatsApp serverless endpoint:', apiErr);
      newMsg.status = 'failed';
      newMsg.error_message = apiErr instanceof Error ? apiErr.message : 'Unable to send message.';
    }

    // Persist directly to Supabase if cloud active
    if (isCloudActive() && supabase) {
      try {
        await supabase.from('whatsapp_messages').insert({
          id: newMsg.id,
          conversation_id: conversationId,
          company_id: companyId || null,
          wa_message_id: waMsgId || null,
          sender_type: senderType,
          sender_name: senderName,
          sender_email: senderEmail || null,
          message_type: attachment ? 'document' : 'text',
          text,
          status: newMsg.status,
          error_message: newMsg.error_message || null,
          attachment_url: attachment?.url || null,
          attachment_type: attachment?.type || null,
          attachment_name: attachment?.name || null
        });

        await supabase.from('whatsapp_conversations').update({
          last_message: text || (attachment ? `[${attachment.name}]` : ''),
          last_message_at: newMsg.timestamp,
          updated_at: new Date().toISOString()
        }).eq('id', conversationId);
      } catch (dbErr) {
        console.error('[whatsappService] Error persisting message to Supabase:', dbErr);
      }
    }

    // If linked to lead, log to lead activity (best effort)
    if (newMsg.status === 'sent' && idx >= 0 && convs[idx].lead_id && senderType === 'staff') {
      leadService.addLeadActivity({
        lead_id: convs[idx].lead_id!,
        company_id: companyId || 'default',
        user_email: senderEmail || senderName,
        action: 'WhatsApp Message Sent',
        note: `Message to ${convs[idx].customer_name}: "${text.substring(0, 100)}${text.length > 100 ? '...' : ''}"`
      }).catch(e => console.error('[whatsappService] Lead activity log failed:', e));
    }

    // Persist final status, replacing the earlier queued local snapshot.
    const latest = getLocal<Record<string, WhatsAppMessage[]>>(MESSAGES_KEY, {});
    latest[conversationId] = (latest[conversationId] || []).map(message => message.id === newMsg.id ? newMsg : message);
    setLocal(MESSAGES_KEY, latest);
    return newMsg;
  }

  /**
   * Dispatches a document (Quotation/Invoice/Work Order) directly via WhatsApp.
   */
  async sendDocument(
    doc: Document,
    companyName: string,
    userEmail: string,
    options?: {
      mode?: 'api' | 'wame';
      onLogged?: () => void;
    }
  ): Promise<WhatsAppSendResult> {
    if (doc.status !== 'approved') {
      return { success: false, error: 'Document must be approved first.' };
    }
    if (!doc.customer_phone) {
      return { success: false, error: 'Customer phone number is missing.' };
    }

    const cleanPhone = normalizeIndianPhone(doc.customer_phone);
    const docDate = doc.date ? doc.date.split('-').reverse().join('/') : '';
    const formattedTotal = Number(doc.total).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const advanceAmount = normalizeAdvance(doc.advance);
    const balanceDue = calculateBalanceDue(Number(doc.total) || 0, advanceAmount);
    const advanceLine = advanceAmount > 0
      ? `Advance: ₹${advanceAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}\n` +
        `Balance Due: ₹${balanceDue.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}\n\n`
      : `\n`;

    const baseUrl = import.meta.env.VITE_PUBLIC_BASE_URL || window.location.origin;
    const shareLink = documentShareLink(doc, baseUrl);

    const isIntl = (companyName || '').toLowerCase().includes('international');
    let docTypeLabel = 'Document';
    let docNoLabel = 'Doc';
    if (doc.document_type === 'invoice') {
      docTypeLabel = isIntl ? 'Invoice' : 'Tax Invoice';
      docNoLabel = 'Invoice';
    } else if (doc.document_type === 'non_tax_invoice') {
      docTypeLabel = 'Invoice';
      docNoLabel = 'Invoice';
    } else if (doc.document_type === 'proforma_invoice') {
      docTypeLabel = 'Proforma Invoice';
      docNoLabel = 'Invoice';
    } else if (doc.document_type === 'quotation') {
      docTypeLabel = 'Quotation';
      docNoLabel = 'Quotation';
    } else if (doc.document_type === 'work_order') {
      docTypeLabel = 'Work Order';
      docNoLabel = 'Work Order';
    }

    const msg = `*Dear ${doc.customer_name}*,\n\n` +
      `Greetings from ${companyName}.\n\n` +
      `Thank you for choosing us. Please find your ${docTypeLabel}.\n\n` +
      `${docNoLabel} No.: ${doc.document_number}\n` +
      `Date: ${docDate}\n` +
      `Amount: ₹${formattedTotal}\n` +
      advanceLine +
      `*View / Download ${docNoLabel}*\n` +
      `${shareLink}\n\n` +
      `Should you require any clarification or revisions, please feel free to contact us.\n\n` +
      `Thank you for your trust in ${companyName}.\n\n` +
      `Warm Regards,\n` +
      `${companyName}`;

    // Always log WhatsApp send event in Supabase documents table
    if (userEmail) {
      dbService.logWhatsAppSend(doc.id, userEmail).then(() => {
        if (options?.onLogged) options.onLogged();
      }).catch(err => console.error(err));
    }

    if (options?.mode === 'wame') {
      window.open(`https://wa.me/${cleanPhone}?text=${encodeURIComponent(msg)}`, '_blank');
      return { success: true };
    }

    // Cloud API Attempt
    try {
      const res = await fetch('/api/whatsapp?action=send-message', {
        method: 'POST',
        headers: await authenticatedHeaders(),
        body: JSON.stringify({
          phone: cleanPhone,
          type: 'text',
          text: msg,
          company_id: doc.company_id,
          sender_name: companyName,
          sender_email: userEmail
        })
      });

      if (res.ok) {
        const data = await res.json();
        return {
          success: true,
          messageId: data.messageId,
          simulated: data.simulated
        };
      } else {
        // Fallback to wa.me if serverless route returns error
        window.open(`https://wa.me/${cleanPhone}?text=${encodeURIComponent(msg)}`, '_blank');
        return { success: true };
      }
    } catch {
      // Offline or network error: fallback to wa.me
      window.open(`https://wa.me/${cleanPhone}?text=${encodeURIComponent(msg)}`, '_blank');
      return { success: true };
    }
  }

  /**
   * Creates or retrieves a conversation for a CRM Lead.
   */
  async createConversationFromLead(lead: Lead, initialText?: string): Promise<WhatsAppConversation> {
    const convs = await this.getConversations(lead.company_id);
    const cleanLeadPhone = (lead.whatsapp_number || lead.phone).replace(/\D/g, '');
    const existing = convs.find(c => 
      c.lead_id === lead.id || c.phone.replace(/\D/g, '') === cleanLeadPhone
    );
    if (existing) return existing;

    const newConv: WhatsAppConversation = {
      id: crypto.randomUUID(),
      company_id: lead.company_id,
      customer_id: lead.customer_id,
      customer_name: lead.customer_name,
      company_name: lead.company_name,
      phone: lead.whatsapp_number || lead.phone,
      lead_id: lead.id,
      lead_number: lead.lead_number,
      last_message: initialText || 'Inquiry conversation initiated.',
      last_message_at: new Date().toISOString(),
      unread_count: 0,
      assigned_staff_email: lead.assigned_telecaller_email,
      status: 'open',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    };

    if (isCloudActive() && supabase) {
      try {
        await supabase.from('whatsapp_conversations').upsert(newConv);
      } catch (err) {
        console.error('[whatsappService] Failed to upsert conversation to Supabase:', err);
      }
    }

    const updatedConvs = [newConv, ...convs];
    setLocal(CONVERSATIONS_KEY, updatedConvs);
    return newConv;
  }

  /**
   * Creates or retrieves a conversation by phone number.
   */
  async getOrCreateConversationByPhone(
    phone: string,
    customerName?: string,
    companyName?: string,
    companyId?: string
  ): Promise<WhatsAppConversation> {
    const cleanPhone = normalizeIndianPhone(phone);
    const convs = await this.getConversations(companyId);
    const existing = convs.find(c => normalizeIndianPhone(c.phone) === cleanPhone);
    if (existing) return existing;

    const newConv: WhatsAppConversation = {
      id: crypto.randomUUID(),
      company_id: companyId,
      customer_name: customerName || 'WhatsApp Contact',
      company_name: companyName || undefined,
      phone: cleanPhone,
      last_message: 'Conversation started',
      last_message_at: new Date().toISOString(),
      unread_count: 0,
      status: 'open',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    };

    if (isCloudActive() && supabase) {
      try {
        await supabase.from('whatsapp_conversations').upsert(newConv);
      } catch (err) {
        console.error('[whatsappService] Failed to upsert conversation to Supabase:', err);
      }
    }

    const updated = [newConv, ...convs];
    setLocal(CONVERSATIONS_KEY, updated);
    return newConv;
  }

  /**
   * Marks a conversation as read.
   */
  async markAsRead(conversationId: string): Promise<void> {
    const convs = getLocal<WhatsAppConversation[]>(CONVERSATIONS_KEY, []);
    const idx = convs.findIndex(c => c.id === conversationId);
    if (idx >= 0) {
      convs[idx].unread_count = 0;
      setLocal(CONVERSATIONS_KEY, convs);
    }

    if (isCloudActive() && supabase) {
      try {
        await supabase
          .from('whatsapp_conversations')
          .update({ unread_count: 0, updated_at: new Date().toISOString() })
          .eq('id', conversationId);
      } catch (err) {
        console.error('[whatsappService] Failed to mark conversation as read in cloud:', err);
      }
    }
  }

  /**
   * Assigns a conversation to a staff member and/or marks it open or resolved.
   * Returns false when the cloud refused the change, so the inbox can say so.
   */
  async updateConversation(
    conversationId: string,
    patch: { assigned_staff_email?: string | null; status?: 'open' | 'resolved' }
  ): Promise<boolean> {
    const clean: Record<string, unknown> = {};
    if ('assigned_staff_email' in patch) clean.assigned_staff_email = patch.assigned_staff_email || null;
    if (patch.status === 'open' || patch.status === 'resolved') clean.status = patch.status;
    if (Object.keys(clean).length === 0) return true;

    if (isCloudActive() && supabase) {
      try {
        const { data, error } = await supabase
          .from('whatsapp_conversations')
          .update({ ...clean, updated_at: new Date().toISOString() })
          .eq('id', conversationId)
          .select('id');
        if (error || !data || data.length === 0) {
          console.error('[whatsappService] Conversation update was not saved:', error);
          return false;
        }
      } catch (err) {
        console.error('[whatsappService] Conversation update failed:', err);
        return false;
      }
    }

    const convs = getLocal<WhatsAppConversation[]>(CONVERSATIONS_KEY, []);
    const idx = convs.findIndex(c => c.id === conversationId);
    if (idx >= 0) {
      convs[idx] = { ...convs[idx], ...clean } as WhatsAppConversation;
      setLocal(CONVERSATIONS_KEY, convs);
    }
    return true;
  }

  private liveSubscribers = new Set<{
    onMessage: (msg: WhatsAppMessage) => void;
    onStatusUpdate?: (update: { id: string; status: WhatsAppMessage['status']; error_message?: string }) => void;
  }>();
  private liveChannel: any = null;

  /**
   * Subscribes to real-time incoming messages via Supabase Realtime channel.
   * Uses a safe singleton subscriber registry so multiple components can subscribe
   * without creating conflicting duplicate channels or throwing post-subscribe errors.
   */
  subscribeToLiveInbox(
    onMessage: (msg: WhatsAppMessage) => void,
    onStatusUpdate?: (update: { id: string; status: WhatsAppMessage['status']; error_message?: string }) => void
  ): () => void {
    if (!isCloudActive() || !supabase) {
      return () => {};
    }

    const sub = { onMessage, onStatusUpdate };
    this.liveSubscribers.add(sub);

    if (!this.liveChannel) {
      try {
        const client = supabase;
        const channelName = `whatsapp_live_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        this.liveChannel = client
          .channel(channelName)
          .on(
            'postgres_changes',
            { event: 'INSERT', schema: 'public', table: 'whatsapp_messages' },
            (payload) => {
              if (payload.new) {
                const msg = payload.new as WhatsAppMessage;
                this.liveSubscribers.forEach(s => {
                  try { s.onMessage(msg); } catch (e) { console.warn(e); }
                });
              }
            }
          )
          .on(
            'postgres_changes',
            { event: 'UPDATE', schema: 'public', table: 'whatsapp_messages' },
            (payload) => {
              if (payload.new) {
                const update = {
                  id: payload.new.id,
                  status: payload.new.status,
                  error_message: payload.new.error_message
                };
                this.liveSubscribers.forEach(s => {
                  try { s.onStatusUpdate?.(update); } catch (e) { console.warn(e); }
                });
              }
            }
          )
          .subscribe();
      } catch (err) {
        console.warn('[whatsappService] Error setting up live channel:', err);
      }
    }

    return () => {
      this.liveSubscribers.delete(sub);
      if (this.liveSubscribers.size === 0 && this.liveChannel && supabase) {
        try {
          supabase.removeChannel(this.liveChannel);
        } catch (e) {}
        this.liveChannel = null;
      }
    };
  }
}

export const whatsappService = new WhatsAppService();
