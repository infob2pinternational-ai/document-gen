import https from 'https';
import {
  describeInboundMessage, normaliseProviderStatus, providerErrorText, sharedSecretMatches, statusUpdatePath
} from '../server/whatsappHelpers.js';

let warnedNoSecret = false;

// Read raw request body stream
function readBody(req) {
  return new Promise((resolve, reject) => {
    if (req.body && typeof req.body === 'object') {
      return resolve(req.body);
    }
    const chunks = [];
    let size = 0;
    req.on('data', chunk => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buffer.length;
      if (size > 1024 * 1024) {
        reject(new Error('Request body too large'));
        return;
      }
      chunks.push(buffer);
    });
    req.on('end', () => {
      try {
        const str = Buffer.concat(chunks).toString('utf8');
        resolve(str ? JSON.parse(str) : {});
      } catch {
        resolve({});
      }
    });
    req.on('error', reject);
    req.on('aborted', () => reject(new Error('Request aborted')));
  });
}

// Helper to make HTTPS requests using Node's native module
function httpsRequest(url, options, bodyContent) {
  return new Promise((resolve, reject) => {
    const req = https.request(url, options, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        resolve({
          ok: res.statusCode >= 200 && res.statusCode < 300,
          status: res.statusCode,
          json: () => {
            try {
              return JSON.parse(data);
            } catch {
              return { error: 'Failed to parse JSON response', raw: data };
            }
          },
          text: () => data
        });
      });
    });

    req.on('error', (err) => reject(err));

    if (bodyContent) {
      req.write(bodyContent);
    }
    req.end();
  });
}

// Helper to query Supabase REST API securely from serverless function
async function supabaseRest(endpoint, method = 'GET', body = null) {
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseKey) {
    console.warn(`[Bizylead Webhook] supabaseRest SKIPPED: url=${!!supabaseUrl}, key=${!!supabaseKey}, SERVICE_ROLE_KEY=${!!process.env.SUPABASE_SERVICE_ROLE_KEY} (len=${(process.env.SUPABASE_SERVICE_ROLE_KEY||'').length}), ANON_KEY=${!!process.env.SUPABASE_ANON_KEY}`);
    return null;
  }

  const url = `${supabaseUrl.replace(/\/$/, '')}/rest/v1/${endpoint}`;
  const headers = {
    'apikey': supabaseKey,
    'Authorization': `Bearer ${supabaseKey}`,
    'Content-Type': 'application/json',
    'Prefer': 'return=representation'
  };

  try {
    const res = await httpsRequest(url, { method, headers }, body ? JSON.stringify(body) : null);
    if (res.ok) {
      return res.json();
    }
    console.warn(`[Bizylead Webhook] Supabase REST ${method} ${endpoint} returned ${res.status}:`, res.text());
    return null;
  } catch (err) {
    console.error('[Bizylead Webhook] Supabase REST exception:', err);
    return null;
  }
}

// Replies typed inside Bizylead never reach the CRM: Bizylead only reports their delivery status, not
// their text, so those chats showed only the customer's side. On "delivered"/"read" - a few seconds after
// sending, by which time a reply sent from the CRM is already stored under the same id - a placeholder is
// added to the customer's existing chat. New chats are never created here, so Bizylead campaigns do not
// fill the inbox. If any lookup fails nothing is written, so a duplicate is never risked.
// Bizylead sends a message's events within a second of each other ("delivered" and "read" for a reply,
// or the customer's own message plus its status), each in its own request. So the placeholder is only
// written once the message has been absent for a moment, and afterwards the newest of any copies that
// still slipped through in parallel removes itself.
const pause = ms => (ms > 0 ? new Promise(resolve => setTimeout(resolve, ms)) : Promise.resolve());

async function recordReplySentOutsideCrm(update, status) {
  const id = String(update.id);
  const lookup = `whatsapp_messages?wa_message_id=eq.${encodeURIComponent(id)}`;
  const isAbsent = async () => {
    const rows = await supabaseRest(`${lookup}&select=id&limit=1`);
    return Array.isArray(rows) && rows.length === 0;
  };
  if (!await isAbsent()) return;
  const digits = String(update.to).replace(/\D/g, '');
  const phone91 = digits.length === 10 ? '91' + digits : digits;
  if (!/^\d{8,15}$/.test(phone91)) return;
  const convs = await supabaseRest(`whatsapp_conversations?phone=eq.${phone91}&select=id,company_id&limit=1`);
  const conv = Array.isArray(convs) ? convs[0] : null;
  if (!conv?.id || !conv.company_id) return;
  await pause(Number(process.env.BIZYLEAD_PLACEHOLDER_SETTLE_MS ?? 2500));
  if (!await isAbsent()) return;
  const seconds = Number(update.timestamp);
  const sentAt = Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000).toISOString() : new Date().toISOString();
  const template = ['marketing', 'utility', 'authentication'].includes(String(update.category || '').toLowerCase());
  const created = await supabaseRest('whatsapp_messages', 'POST', {
    conversation_id: conv.id,
    company_id: conv.company_id,
    wa_message_id: id,
    sender_type: 'staff',
    sender_name: 'Bizylead',
    message_type: 'text',
    text: template ? 'Template message sent from Bizylead (text not available in the CRM)' : 'Reply sent from Bizylead (text not available in the CRM)',
    status,
    timestamp: sentAt,
    raw_payload: { sentFromBizylead: true }
  });
  const mine = Array.isArray(created) ? created[0]?.id : null;
  if (!mine) return;
  const copies = await supabaseRest(`${lookup}&select=id,created_at,raw_payload&order=created_at.asc,id.asc`);
  if (!Array.isArray(copies)) return;
  const keep = copies.find(row => row.raw_payload?.sentFromBizylead !== true) || copies[0];
  if (keep && keep.id !== mine) {
    await supabaseRest(`whatsapp_messages?id=eq.${encodeURIComponent(mine)}`, 'DELETE');
  }
}

export default async function handler(req, res) {
  // 1. CORS headers
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  // 2. GET verification ping
  // When Bizylead tests or pings the endpoint upon registration, return 200 OK immediately
  if (req.method === 'GET') {
    return res.status(200).json({
      status: 'ok',
      service: 'B2P Bizylead WhatsApp Webhook Receiver',
      timestamp: new Date().toISOString()
    });
  }

  // 3. POST: Inbound Webhook Event from Bizylead
  if (req.method === 'POST') {
    // Optional shared secret. Until BIZYLEAD_WEBHOOK_SECRET is set (and the webhook URL in
    // Bizylead carries it as ?secret=..., or the x-webhook-secret header), the endpoint stays
    // open exactly as before so existing delivery is not interrupted.
    const secret = process.env.BIZYLEAD_WEBHOOK_SECRET;
    if (!secret && !warnedNoSecret) {
      warnedNoSecret = true;
      console.warn('[Bizylead Webhook] BIZYLEAD_WEBHOOK_SECRET is not set: anyone can post inbound messages to this endpoint.');
    }
    if (!sharedSecretMatches(secret, req.headers?.['x-webhook-secret'] ?? req.query?.secret)) {
      return res.status(401).json({ error: 'Invalid webhook secret.' });
    }

    let payload;
    try {
      payload = await readBody(req);
    } catch (err) {
      console.error('[Bizylead Webhook] Failed to read body:', err);
      return res.status(400).json({ error: 'Unable to parse request body' });
    }

    console.log('[Bizylead Webhook] Received payload:', JSON.stringify(payload));

    // Log raw webhook event to database if table exists
    await supabaseRest('whatsapp_webhooks_log', 'POST', {
      event_type: 'bizylead_webhook',
      payload: payload || {},
      processed: true
    }).catch(() => {});

    if (!payload || typeof payload !== 'object') {
      return res.status(200).json({ status: 'ignored', reason: 'empty_payload' });
    }

    const incomingMessages = [];
    const statusUpdates = [];

    // Parse Format A: Meta WABA structure (if Bizylead passes raw event)
    if (payload.entry && Array.isArray(payload.entry)) {
      for (const entry of payload.entry) {
        for (const change of (entry.changes || [])) {
          const val = change.value;
          if (!val) continue;

          if (Array.isArray(val.messages)) {
            for (const m of val.messages) {
              incomingMessages.push({
                from: m.from,
                text: m.text?.body || m.caption || (m.type ? `[${m.type}]` : '[Message]'),
                id: m.id,
                name: val.contacts?.[0]?.profile?.name || 'WhatsApp Customer',
                timestamp: m.timestamp ? new Date(Number(m.timestamp) * 1000).toISOString() : new Date().toISOString()
              });
            }
          }

          if (Array.isArray(val.statuses)) {
            for (const s of val.statuses) {
              statusUpdates.push({
                id: s.id,
                status: s.status, // delivered, read, failed, sent
                error: s.errors?.[0]?.message || null
              });
            }
          }
        }
      }
    }

    // Parse Format B: Bizylead structured messages array
    if (payload.messages && Array.isArray(payload.messages)) {
      for (const m of payload.messages) {
        incomingMessages.push({
          from: m.from || m.phone || m.sender || m.wa_id,
          text: m.text?.body || m.text || m.message || m.body || '',
          id: m.id || m.messageId || m.message_id || `bizy_${Date.now()}`,
          name: m.name || m.contact_name || m.senderName || 'WhatsApp Customer',
          timestamp: m.timestamp || new Date().toISOString()
        });
      }
    } else if (payload.data?.messages && Array.isArray(payload.data.messages)) {
      for (const m of payload.data.messages) {
        incomingMessages.push({
          from: m.from || m.phone || m.sender,
          text: m.text?.body || m.text || m.message || '',
          id: m.id || m.message_id || `bizy_${Date.now()}`,
          name: m.name || m.contact_name || 'WhatsApp Customer',
          timestamp: m.timestamp || new Date().toISOString()
        });
      }
    }

    // Parse Format C: Single message payload (Bizylead event: "message", or raw data)
    const singleData = payload.data || payload;
    const phone = singleData.senderPhoneNumber || singleData.phone || singleData.from || singleData.sender || singleData.wa_id;
    const text = singleData.content?.text || singleData.content?.body || (typeof singleData.content === 'string' ? singleData.content : null) ||
                 singleData.text?.body || singleData.text || singleData.message?.text || (typeof singleData.message === 'string' ? singleData.message : null) || singleData.body || '';

    // Bizylead "message" events carry a messageType; anything other than plain text (voice notes,
    // photos, files, button replies...) used to be dropped here because it has no text.
    const described = singleData.messageType ? describeInboundMessage(singleData) : (text ? { text, messageType: 'text' } : null);

    // A reply typed in the WhatsApp Business app on the business phone comes back as a "message"
    // event too, but sent FROM the business: it carries the business's own number id
    // (senderPhoneNumberId) and the customer as receiverPhoneNumber. A customer's message carries
    // recipientPhoneNumberId instead. These replies used to be stored as customer messages.
    const outgoing = Boolean(singleData.senderPhoneNumberId) ||
      (Boolean(singleData.receiverPhoneNumber) && !singleData.recipientPhoneNumberId);
    const chatPhone = outgoing ? (singleData.receiverPhoneNumber || phone) : phone;

    if (chatPhone && described) {
      const rawTs = singleData.messageTimestamp || singleData.timestamp;
      let isoTs = new Date().toISOString();
      if (rawTs) {
        const numTs = Number(rawTs);
        if (!isNaN(numTs)) {
          isoTs = String(rawTs).length <= 10 ? new Date(numTs * 1000).toISOString() : new Date(numTs).toISOString();
        } else {
          isoTs = new Date(rawTs).toISOString();
        }
      }
      incomingMessages.push({
        from: chatPhone,
        outgoing,
        text: described.text,
        messageType: described.messageType,
        attachmentType: described.attachmentType,
        attachmentName: described.attachmentName,
        media: described.media,
        id: singleData.messageId || singleData.id || singleData.message_id || `bizy_${Date.now()}`,
        name: singleData.senderName || singleData.name || singleData.contact_name || 'WhatsApp Customer',
        timestamp: isoTs
      });
    }

    // Parse Format D: Status update events
    if (payload.statuses && Array.isArray(payload.statuses)) {
      for (const s of payload.statuses) {
        statusUpdates.push({
          id: s.id || s.messageId || s.message_id,
          status: s.status,
          error: s.error || null
        });
      }
    } else if (payload.event === 'status' && payload.data) {
      statusUpdates.push({
        id: payload.data.messageId || payload.data.id || payload.data.message_id,
        status: payload.data.status,
        error: payload.data.error || null,
        to: payload.data.recipientPhoneNumber || null,
        timestamp: payload.data.timestamp || null,
        category: payload.data.pricing?.category || payload.data.conversation?.origin || null
      });
    } else if (payload.status && (payload.messageId || payload.message_id || payload.id)) {
      statusUpdates.push({
        id: payload.messageId || payload.message_id || payload.id,
        status: payload.status,
        error: payload.error || null
      });
    }

    // 4. Process Status Updates
    for (const statusObj of statusUpdates) {
      const status = normaliseProviderStatus(statusObj.status);
      if (!statusObj.id || !status) continue;   // a status the table would reject is ignored, not retried
      await supabaseRest(statusUpdatePath(statusObj.id, status), 'PATCH', {
        status,
        error_message: status === 'failed' ? providerErrorText(statusObj.error) : null
      }).catch(() => {});
      if ((status === 'delivered' || status === 'read') && statusObj.to) {
        await recordReplySentOutsideCrm(statusObj, status).catch(() => {});
      }
    }

    // Fetch default company_id from profiles so RLS scopes allow portal users to view records
    let defaultCompanyId = null;
    try {
      const profiles = await supabaseRest('profiles?limit=1&select=id');
      if (profiles && profiles.length > 0) {
        defaultCompanyId = profiles[0].id;
      }
    } catch (e) {
      console.warn('[Bizylead Webhook] Could not fetch default company_id:', e);
    }

    // 5. Process Inbound Messages
    let failedMessages = 0;
    let duplicateMessages = 0;
    for (const msg of incomingMessages) {
      if (!msg.from) continue;

      let cleanDigits = String(msg.from).replace(/\D/g, '');
      const phone91 = cleanDigits.length === 10 ? '91' + cleanDigits : cleanDigits;

      const customerName = msg.name || 'WhatsApp Contact';
      const textContent = msg.text || '';
      const waMsgId = msg.id || `bizy_${Date.now()}`;

      // Bizylead can deliver the same event more than once. A message already stored under the
      // provider's own id is skipped, so it is neither shown twice nor counted as unread again.
      // (An id we generated ourselves carries no such guarantee.) If the lookup itself fails we
      // carry on and store the message: a duplicate is better than a lost customer message.
      if (!String(waMsgId).startsWith('bizy_')) {
        const existing = await supabaseRest(`whatsapp_messages?wa_message_id=eq.${encodeURIComponent(String(waMsgId))}&select=id,raw_payload&limit=1`);
        if (Array.isArray(existing) && existing.length > 0) {
          // A "Reply sent from Bizylead (text not available)" placeholder gets the real text.
          if (msg.outgoing && existing[0].raw_payload?.sentFromBizylead === true) {
            await supabaseRest(`whatsapp_messages?id=eq.${encodeURIComponent(existing[0].id)}`, 'PATCH', {
              sender_name: 'WhatsApp app',
              message_type: msg.messageType || 'text',
              text: textContent,
              attachment_type: msg.attachmentType || null,
              attachment_name: msg.attachmentName || null,
              raw_payload: msg.media ? { media: msg.media } : null
            }).catch(() => {});
          }
          duplicateMessages++;
          continue;
        }
      }

      // A. Sync to whatsapp_conversations table
      let convId = null;
      try {
        const existingConvs = await supabaseRest(`whatsapp_conversations?phone=eq.${phone91}&select=id,unread_count,company_id`);
        if (existingConvs && existingConvs.length > 0) {
          convId = existingConvs[0].id;
          // Our own reply is not unread and does not reopen a resolved chat.
          const patchBody = msg.outgoing ? {
            last_message: textContent,
            last_message_at: new Date().toISOString(),
            updated_at: new Date().toISOString()
          } : {
            last_message: textContent,
            last_message_at: new Date().toISOString(),
            unread_count: (existingConvs[0].unread_count || 0) + 1,
            status: 'open',   // a new customer message reopens a resolved chat
            updated_at: new Date().toISOString()
          };
          if (!existingConvs[0].company_id && defaultCompanyId) {
            patchBody.company_id = defaultCompanyId;
          }
          await supabaseRest(`whatsapp_conversations?id=eq.${convId}`, 'PATCH', patchBody);
        } else {
          const newConv = await supabaseRest('whatsapp_conversations', 'POST', {
            company_id: defaultCompanyId,
            customer_name: msg.outgoing ? 'WhatsApp Customer' : customerName,
            phone: phone91,
            last_message: textContent,
            last_message_at: new Date().toISOString(),
            unread_count: msg.outgoing ? 0 : 1,
            status: 'open'
          });
          convId = newConv?.[0]?.id;
        }
      } catch (err) {
        console.warn('[Bizylead Webhook] Error updating whatsapp_conversations:', err);
      }

      // B. Sync message to whatsapp_messages table
      let stored = null;
      if (convId) {
        stored = await supabaseRest('whatsapp_messages', 'POST', {
          conversation_id: convId,
          company_id: defaultCompanyId,
          wa_message_id: waMsgId,
          sender_type: msg.outgoing ? 'staff' : 'customer',
          sender_name: msg.outgoing ? 'WhatsApp app' : customerName,
          message_type: msg.messageType || 'text',
          text: textContent,
          attachment_type: msg.attachmentType || null,
          attachment_name: msg.attachmentName || null,
          raw_payload: msg.media ? { media: msg.media } : null,
          status: msg.outgoing ? 'sent' : 'delivered',
          created_at: new Date().toISOString()
        }).catch(() => null);
      }
      if (!stored) {
        failedMessages++;
        console.error(`[Bizylead Webhook] Inbound message ${waMsgId} from ${phone91} was NOT stored (conversation=${convId || 'none'}).`);
      }
    }

    // Still HTTP 200 so Bizylead does not disable the webhook, but the body no longer claims
    // success when a customer message could not be saved.
    return res.status(200).json({
      success: failedMessages === 0,
      processedMessages: incomingMessages.length,
      processedStatuses: statusUpdates.length,
      duplicateMessages,
      failedMessages
    });
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
