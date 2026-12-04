// Regression tests for the WhatsApp review fixes: outbound document links, inbound webhook
// (status order, duplicates, visible failures, optional shared secret) and two client-side bugs.
// Nothing here touches Meta, Bizylead or Supabase: https.request and fetch are faked.
import { test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import whatsapp from '../api/whatsapp.js';
import bizylead from '../api/bizylead-webhook.js';
import {
  buildTextWithMedia, describeInboundMessage, normaliseProviderStatus, providerErrorText, sharedSecretMatches, statusUpdatePath
} from '../server/whatsappHelpers.js';
import { loadWhatsAppService } from './load-utils.mjs';

const service = await loadWhatsAppService();
const company = '11111111-1111-4111-8111-111111111111';
const savedEnv = { ...process.env };

function response() {
  return { headers: {}, statusCode: 200,
    setHeader(key, value) { this.headers[key] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    send(body) { this.body = body; return this; }, end() { return this; } };
}
function request(body, { method = 'POST', query = {}, headers = {} } = {}) {
  const req = Readable.from([Buffer.from(typeof body === 'string' ? body : JSON.stringify(body ?? {}))]);
  return Object.assign(req, { method, query, headers });
}
/** Replaces https.request; `route` sees each call and returns { status, json }. */
function fakeHttps(route) {
  const calls = [];
  mock.method(https, 'request', (url, options, callback) => {
    const chunks = [];
    const req = new EventEmitter();
    req.write = chunk => chunks.push(chunk);
    req.end = () => {
      const text = chunks.join('');
      const call = { url: String(url), method: options?.method || 'GET', body: text ? JSON.parse(text) : null };
      calls.push(call);
      const { status = 200, json = [] } = route(call) || {};
      const res = new EventEmitter();
      res.statusCode = status;
      callback(res);
      res.emit('data', JSON.stringify(json));
      res.emit('end');
    };
    return req;
  });
  return calls;
}

beforeEach(() => {
  process.env.SUPABASE_URL = 'https://test.invalid';
  process.env.SUPABASE_ANON_KEY = 'test-public-key';
  for (const key of ['SUPABASE_SERVICE_ROLE_KEY', 'BIZYLEAD_WEBHOOK_SECRET', 'WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_APP_SECRET']) delete process.env[key];
  process.env.BIZYLEAD_PLACEHOLDER_SETTLE_MS = '0';
  mock.method(console, 'error', () => {});
  mock.method(console, 'warn', () => {});
  mock.method(console, 'log', () => {});
  const store = new Map();
  globalThis.localStorage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) };
});
afterEach(() => {
  for (const key of Object.keys(process.env)) if (!(key in savedEnv)) delete process.env[key];
  Object.assign(process.env, savedEnv);
  delete globalThis.__waTestSupabase;
  mock.restoreAll();
});

// --- helpers -----------------------------------------------------------------

test('a document message keeps both its caption and its link', () => {
  assert.equal(buildTextWithMedia('Quotation Q-1', 'https://x.test/q.pdf'), 'Quotation Q-1\nhttps://x.test/q.pdf');
  assert.equal(buildTextWithMedia('', 'https://x.test/q.pdf'), 'https://x.test/q.pdf');
  assert.equal(buildTextWithMedia('Hello', undefined), 'Hello');
  assert.equal(buildTextWithMedia('  ', null), '');
});

test('status updates only move forward and an external id cannot add query parameters', () => {
  assert.equal(normaliseProviderStatus('Delivered'), 'delivered');
  assert.equal(normaliseProviderStatus('undelivered'), null);
  assert.ok(statusUpdatePath('wamid.A', 'delivered').endsWith('&status=in.(queued,sent)'));
  assert.ok(statusUpdatePath('wamid.A', 'read').endsWith('&status=in.(queued,sent,delivered)'));
  assert.ok(statusUpdatePath('wamid.A', 'sent').endsWith('&status=in.(queued)'));
  assert.ok(statusUpdatePath('wamid.A', 'failed').endsWith('&status=in.(queued,sent)'));
  const hostile = statusUpdatePath('x&status=eq.read', 'delivered');
  assert.equal(hostile.split('&').length, 2, 'the id stayed one encoded value');
  assert.ok(hostile.includes('x%26status%3Deq.read'));
});

test('provider errors become short text, and the shared secret check fails closed', () => {
  assert.equal(providerErrorText({ message: 'Number not on WhatsApp' }), 'Number not on WhatsApp');
  assert.equal(providerErrorText('plain'), 'plain');
  assert.equal(providerErrorText(null), null);
  assert.equal(providerErrorText('x'.repeat(900)).length, 500);
  assert.equal(sharedSecretMatches('', undefined), true, 'no secret configured: open, as before');
  assert.equal(sharedSecretMatches('s', undefined), false);
  assert.equal(sharedSecretMatches('s', 'wrong'), false);
  assert.equal(sharedSecretMatches('s', 's'), true);
});

// --- outbound: api/whatsapp.js ---------------------------------------------------

function authorisedSend(body) {
  mock.method(globalThis, 'fetch', async url => Response.json(url.endsWith('/auth/v1/user') ? { id: 'user' } : [{ id: company }]));
  return request({ company_id: company, phone: '9999999999', ...body }, { query: { action: 'send-message' }, headers: { authorization: 'Bearer token' } });
}

test('Bizylead send: a document with a caption still delivers its link', async () => {
  process.env.BIZYLEAD_API_KEY = 'key';
  process.env.BIZYLEAD_PHONE_NUMBER_ID = '123';
  const calls = fakeHttps(() => ({ json: { messageId: 'wamid.1' } }));
  const res = response();
  await whatsapp(authorisedSend({ type: 'document', text: 'Quotation Q-1', media_url: 'https://x.test/q.pdf', media_filename: 'Q.pdf' }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.text, 'Quotation Q-1\nhttps://x.test/q.pdf');
});

test('Bizylead send: an empty message is refused instead of sent', async () => {
  process.env.BIZYLEAD_API_KEY = 'key';
  process.env.BIZYLEAD_PHONE_NUMBER_ID = '123';
  const calls = fakeHttps(() => ({ json: { messageId: 'wamid.1' } }));
  const res = response();
  await whatsapp(authorisedSend({ type: 'text', text: '   ' }), res);
  assert.equal(res.statusCode, 400);
  assert.equal(calls.length, 0);
});

// --- inbound: api/bizylead-webhook.js ---------------------------------------------

const inbound = { senderPhoneNumber: '919876543210', content: { text: 'hello' }, messageId: 'wamid.IN1', senderName: 'Asha' };
function webhookRoute({ existing = [], messageInsert = { json: [{ id: 'msg-1' }] } } = {}) {
  return ({ url, method }) => {
    if (url.includes('/whatsapp_messages?wa_message_id=eq.') && method === 'GET') return { json: existing };
    if (url.includes('/profiles')) return { json: [{ id: company }] };
    if (url.includes('/whatsapp_conversations') && method === 'GET') return { json: [] };
    if (url.endsWith('/whatsapp_conversations') && method === 'POST') return { json: [{ id: 'conv-1' }] };
    if (url.endsWith('/whatsapp_messages') && method === 'POST') return messageInsert;
    return { json: [] };
  };
}
const posted = (calls, table) => calls.filter(call => call.method === 'POST' && call.url.endsWith(`/${table}`));

test('webhook: a new inbound message is stored once and reported as success', async () => {
  const calls = fakeHttps(webhookRoute());
  const res = response();
  await bizylead(request(inbound), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.success, true);
  assert.equal(posted(calls, 'whatsapp_messages').length, 1);
  assert.equal(posted(calls, 'whatsapp_messages')[0].body.wa_message_id, 'wamid.IN1');
});

// A reply typed in the WhatsApp Business app on the business phone, as Bizylead reports it.
const fromPhoneApp = { event: 'message', data: {
  content: { text: 'LED wall is 110 per sq.ft' }, messageId: 'wamid.OUT1', senderName: '', messageType: 'text',
  messageTimestamp: '1796365278', senderPhoneNumber: '919961143392', receiverPhoneNumber: '919961143392',
  senderPhoneNumberId: '992427143955673'
} };

test('webhook: a reply sent from the business phone is stored as ours, not as the customer\'s', async () => {
  const calls = fakeHttps(webhookRoute());
  const res = response();
  await bizylead(request(fromPhoneApp), res);
  assert.equal(res.body.success, true);
  const [stored] = posted(calls, 'whatsapp_messages');
  assert.equal(stored.body.sender_type, 'staff');
  assert.equal(stored.body.sender_name, 'WhatsApp app');
  assert.equal(stored.body.status, 'sent');
  assert.equal(stored.body.text, 'LED wall is 110 per sq.ft');
  assert.equal(posted(calls, 'whatsapp_conversations')[0].body.unread_count, 0, 'our own reply is not unread');
});

test('webhook: a reply from the business phone does not raise unread or reopen the chat', async () => {
  const calls = fakeHttps(call => {
    if (call.url.includes('/whatsapp_conversations?phone=eq.919961143392') && call.method === 'GET') return { json: [{ id: 'conv-9', unread_count: 0, company_id: company }] };
    return webhookRoute()(call);
  });
  await bizylead(request(fromPhoneApp), response());
  const patch = calls.find(call => call.method === 'PATCH' && call.url.includes('/whatsapp_conversations?id=eq.conv-9'));
  assert.ok(patch);
  assert.equal('unread_count' in patch.body, false);
  assert.equal('status' in patch.body, false);
  assert.equal(patch.body.last_message, 'LED wall is 110 per sq.ft');
});

test('webhook: a customer message is still stored as the customer\'s', async () => {
  const calls = fakeHttps(webhookRoute());
  await bizylead(request({ event: 'message', data: { ...inbound, recipientPhoneNumberId: '992427143955673' } }), response());
  assert.equal(posted(calls, 'whatsapp_messages')[0].body.sender_type, 'customer');
  assert.equal(posted(calls, 'whatsapp_conversations')[0].body.unread_count, 1);
});

test('webhook: a Bizylead placeholder gets the real text once the phone reply arrives', async () => {
  const calls = fakeHttps(webhookRoute({ existing: [{ id: 'ph-1', raw_payload: { sentFromBizylead: true } }] }));
  await bizylead(request(fromPhoneApp), response());
  const patch = calls.find(call => call.method === 'PATCH' && call.url.includes('/whatsapp_messages?id=eq.ph-1'));
  assert.ok(patch);
  assert.equal(patch.body.text, 'LED wall is 110 per sq.ft');
  assert.equal(posted(calls, 'whatsapp_messages').length, 0);
});

test('webhook: a repeated delivery is skipped and does not raise the unread count again', async () => {
  const calls = fakeHttps(webhookRoute({ existing: [{ id: 'already-stored' }] }));
  const res = response();
  await bizylead(request(inbound), res);
  assert.equal(res.body.success, true);
  assert.equal(res.body.duplicateMessages, 1);
  assert.equal(posted(calls, 'whatsapp_messages').length, 0);
  assert.equal(calls.filter(call => call.method === 'PATCH').length, 0);
});

test('webhook: a message that could not be saved is reported, not claimed as success', async () => {
  fakeHttps(webhookRoute({ messageInsert: { status: 500, json: { message: 'db down' } } }));
  const res = response();
  await bizylead(request(inbound), res);
  assert.equal(res.statusCode, 200, 'still 200 so the provider does not disable the webhook');
  assert.equal(res.body.success, false);
  assert.equal(res.body.failedMessages, 1);
});

test('webhook: status updates are forward-only, encoded, and unknown statuses are ignored', async () => {
  const calls = fakeHttps(() => ({ json: [] }));
  const res = response();
  await bizylead(request({ statuses: [
    { id: 'wamid.A&status=eq.read', status: 'delivered' },
    { id: 'wamid.B', status: 'bogus' },
    { id: 'wamid.C', status: 'failed', error: { message: 'Number not on WhatsApp' } }
  ] }), res);
  const patches = calls.filter(call => call.method === 'PATCH');
  assert.equal(patches.length, 2, 'the unknown status was not sent to the database');
  assert.ok(patches[0].url.includes('wa_message_id=eq.wamid.A%26status%3Deq.read&status=in.(queued,sent)'));
  assert.deepEqual(patches[0].body, { status: 'delivered', error_message: null });
  assert.deepEqual(patches[1].body, { status: 'failed', error_message: 'Number not on WhatsApp' });
});

test('webhook: with a secret configured, requests without it are rejected before any database call', async () => {
  process.env.BIZYLEAD_WEBHOOK_SECRET = 's3cret';
  const calls = fakeHttps(webhookRoute());
  for (const bad of [request(inbound), request(inbound, { headers: { 'x-webhook-secret': 'nope' } }), request(inbound, { query: { secret: 'nope' } })]) {
    const res = response();
    await bizylead(bad, res);
    assert.equal(res.statusCode, 401);
  }
  assert.equal(calls.length, 0);
  for (const good of [request(inbound, { headers: { 'x-webhook-secret': 's3cret' } }), request(inbound, { query: { secret: 's3cret' } })]) {
    const res = response();
    await bizylead(good, res);
    assert.equal(res.statusCode, 200);
  }
  const ping = response();
  await bizylead(request('', { method: 'GET' }), ping);
  assert.equal(ping.statusCode, 200, 'the verification ping stays open');
});

test('webhook: without a secret configured it keeps accepting posts, so existing delivery is not interrupted', async () => {
  fakeHttps(webhookRoute());
  const res = response();
  await bizylead(request(inbound), res);
  assert.equal(res.statusCode, 200);
});

// --- client: src/services/whatsappService.ts ------------------------------------------

function fakeCloud({ conversations = { data: [], error: null }, inserts = [] } = {}) {
  globalThis.__waTestSupabase = {
    from: () => ({
      select: () => ({ order: async () => conversations }),
      insert: async row => { inserts.push(row); return { error: null }; },
      update: () => ({ eq: async () => ({ error: null }) })
    })
  };
  return inserts;
}

test('client: the reason a send failed is saved with the message, not only shown once', async () => {
  const inserts = fakeCloud();
  mock.method(globalThis, 'fetch', async () => Response.json({ error: 'Number not on WhatsApp' }, { status: 400 }));
  const message = await service.sendMessage({ conversationId: 'c1', phone: '9999999999', text: 'Hi', senderName: 'Staff' });
  assert.equal(message.status, 'failed');
  assert.equal(inserts.length, 1);
  assert.equal(inserts[0].status, 'failed');
  assert.equal(inserts[0].error_message, 'Number not on WhatsApp');
});

test('client: an account the cloud shows no conversations to never sees another user\'s cached chats', async () => {
  localStorage.setItem('docgen_whatsapp_conversations', JSON.stringify([
    { id: 'c-other', customer_name: 'Previous User Customer', phone: '919000000000', last_message: 'private', status: 'open' }
  ]));
  fakeCloud({ conversations: { data: [], error: null } });
  assert.deepEqual(await service.getConversations(), [], 'cloud answered with nothing: show nothing');
  assert.deepEqual(JSON.parse(localStorage.getItem('docgen_whatsapp_conversations')), [], 'the stale copy is replaced');
});

test('client: the cached conversations are still used when the cloud cannot be reached', async () => {
  localStorage.setItem('docgen_whatsapp_conversations', JSON.stringify([
    { id: 'c1', customer_name: 'Asha', phone: '919876543210', last_message: 'hello', status: 'open' }
  ]));
  fakeCloud({ conversations: { data: null, error: { message: 'offline' } } });
  const list = await service.getConversations();
  assert.deepEqual(list.map(c => c.id), ['c1']);
});

// --- non-text customer messages (shapes copied from real Bizylead events) ------------------------

const event = (messageType, content) => ({ event: 'message', data: {
  messageId: `wamid.${messageType}`, messageTimestamp: '1795944000', messageType, content,
  senderName: 'Asha', senderPhoneNumber: '919876543210', receiverPhoneNumber: '918139009034' } });

test('every kind of customer message gets a readable label instead of being dropped', () => {
  const d = (type, content) => describeInboundMessage(event(type, content).data);
  assert.deepEqual(d('text', { text: 'hii' }), { text: 'hii', messageType: 'text' });
  assert.match(d('audio', { mediaId: 'm1', mimeType: 'audio/ogg; codecs=opus' }).text, /^🎤 Voice note/);
  assert.equal(d('audio', { mediaId: 'm1', mimeType: 'audio/ogg; codecs=opus' }).messageType, 'document');
  assert.match(d('video', { mediaId: 'm2', mimeType: 'video/mp4' }).text, /^🎥 Video/);
  assert.deepEqual(d('image', { mediaId: 'm3', mimeType: 'image/jpeg', caption: 'Site photo' }), { text: '📷 Photo: Site photo', messageType: 'image', attachmentType: 'image' });
  assert.deepEqual(d('document', { mediaId: 'm4', mimeType: 'application/pdf', filename: 'PO-55.pdf' }),
    { text: '📄 PO-55.pdf (open Bizylead to view)', messageType: 'document', attachmentType: 'pdf', attachmentName: 'PO-55.pdf' });
  assert.deepEqual(d('interactive', { interactiveType: 'button_reply', buttonReply: { id: 'b1', title: 'Yes, interested' } }), { text: '🔘 Yes, interested', messageType: 'interactive' });
  assert.equal(d('edit', { rawMessagePart: { message: { type: 'text', text: { body: 'Need 2 vans' } }, original_message_id: 'x' } }).text, '✏️ Edited message: Need 2 vans');
  assert.equal(d('revoke', { rawMessagePart: { original_message_id: 'x' } }).text, '🚫 The customer deleted a message');
  assert.equal(d('contacts', { contacts: [{ name: { formatted_name: 'Ravi' }, phones: [{ phone: '+91 90000 00000' }] }] }).text, '👤 Shared a contact: Ravi (+91 90000 00000)');
  assert.match(d('location', { latitude: 10.52, longitude: 76.21, name: 'Office' }).text, /^📍 Location: Office https:\/\/maps\.google\.com\/\?q=10\.52,76\.21$/);
  assert.match(d('unsupported', { details: 'x' }).text, /cannot show/);
  assert.equal(d('text', { text: '   ' }), null, 'an empty text message stores nothing');
});

test('webhook: a voice note is stored (it used to be dropped) with its label and type', async () => {
  const calls = fakeHttps(webhookRoute());
  const res = response();
  await bizylead(request(event('audio', { mediaId: 'm1', mimeType: 'audio/ogg; codecs=opus', sha256: 'abc' })), res);
  assert.equal(res.body.success, true);
  const stored = posted(calls, 'whatsapp_messages');
  assert.equal(stored.length, 1);
  assert.match(stored[0].body.text, /^🎤 Voice note/);
  assert.equal(stored[0].body.message_type, 'document');
  assert.equal(stored[0].body.wa_message_id, 'wamid.audio');
});

test('webhook: a document keeps its file name; a status event is never mistaken for a message', async () => {
  const calls = fakeHttps(webhookRoute());
  await bizylead(request(event('document', { mediaId: 'm4', mimeType: 'application/pdf', filename: 'PO-55.pdf' })), response());
  const stored = posted(calls, 'whatsapp_messages');
  assert.equal(stored[0].body.attachment_name, 'PO-55.pdf');
  assert.equal(stored[0].body.attachment_type, 'pdf');
  const before = calls.length;
  await bizylead(request({ event: 'status', data: { messageId: 'wamid.out', status: 'delivered', recipientPhoneNumber: '919876543210' } }), response());
  assert.equal(posted(calls.slice(before), 'whatsapp_messages').length, 0);
});

test('webhook: the 24-hour WhatsApp rule is saved as a plain explanation, and "played" counts as read', async () => {
  const calls = fakeHttps(() => ({ json: [] }));
  await bizylead(request({ event: 'status', data: { messageId: 'wamid.out', status: 'failed',
    error: { code: 131047, message: 'Re-engagement message', details: 'Message failed to send because more than 24 hours have passed since the customer last replied to this number.' } } }), response());
  await bizylead(request({ event: 'status', data: { messageId: 'wamid.voice', status: 'played' } }), response());
  const patches = calls.filter(call => call.method === 'PATCH');
  assert.match(patches[0].body.error_message, /more than 24 hours.*template/);
  assert.equal(patches[1].body.status, 'read');
});

test('media messages keep their WhatsApp media id so staff can open them in the CRM', async () => {
  const d = (type, content) => describeInboundMessage(event(type, content).data);
  assert.deepEqual(d('audio', { mediaId: '1139555442469796', mimeType: 'audio/ogg; codecs=opus' }).media,
    { id: '1139555442469796', mimeType: 'audio/ogg; codecs=opus', kind: 'audio' });
  assert.equal(d('image', { mediaId: '22223333444', mimeType: 'image/jpeg' }).media.kind, 'image');
  assert.equal(d('audio', { mediaId: '../../etc', mimeType: 'audio/ogg' }).media, undefined, 'only real numeric ids are kept');
  assert.equal(d('text', { text: 'hii' }).media, undefined);
  const calls = fakeHttps(webhookRoute());
  await bizylead(request(event('audio', { mediaId: '1139555442469796', mimeType: 'audio/ogg; codecs=opus' })), response());
  assert.deepEqual(posted(calls, 'whatsapp_messages')[0].body.raw_payload,
    { media: { id: '1139555442469796', mimeType: 'audio/ogg; codecs=opus', kind: 'audio' } });
});

// --- replies typed inside Bizylead: only their status reaches the CRM ----------------------------

function statusRoute({ stored = [], conversations = [{ id: 'conv-9', company_id: company }] } = {}) {
  return ({ url, method }) => {
    if (url.includes('/whatsapp_messages?wa_message_id=eq.') && method === 'GET') return { json: stored };
    if (url.includes('/whatsapp_conversations?phone=eq.') && method === 'GET') return { json: conversations };
    if (url.includes('/profiles')) return { json: [{ id: company }] };
    if (url.endsWith('/whatsapp_messages') && method === 'POST') return { json: [{ id: 'msg-9' }] };
    return { json: [] };
  };
}
const outgoingStatus = (status, extra = {}) => ({ event: 'status', data: {
  messageId: 'wamid.OUT1', recipientPhoneNumber: '919495110271', status, timestamp: '1796045794',
  pricing: { category: 'service' }, ...extra } });

test('webhook: a reply typed in Bizylead shows in the customer\'s chat as a placeholder', async () => {
  const calls = fakeHttps(statusRoute());
  await bizylead(request(outgoingStatus('delivered')), response());
  const stored = posted(calls, 'whatsapp_messages');
  assert.equal(stored.length, 1);
  assert.equal(stored[0].body.sender_type, 'staff');
  assert.equal(stored[0].body.wa_message_id, 'wamid.OUT1');
  assert.equal(stored[0].body.conversation_id, 'conv-9');
  assert.equal(stored[0].body.company_id, company);
  assert.equal(stored[0].body.status, 'delivered');
  assert.equal(stored[0].body.timestamp, new Date(1796045794 * 1000).toISOString());
  assert.deepEqual(stored[0].body.raw_payload, { sentFromBizylead: true });
  assert.match(stored[0].body.text, /^Reply sent from Bizylead/);
  assert.equal(posted(calls, 'whatsapp_conversations').length, 0, 'never creates a chat');
});

test('webhook: no placeholder when the message is already stored, only "sent", or the chat is unknown', async () => {
  for (const [event, route] of [
    [outgoingStatus('read'), statusRoute({ stored: [{ id: 'crm-reply' }] })],
    [outgoingStatus('sent'), statusRoute()],
    [outgoingStatus('delivered'), statusRoute({ conversations: [] })],
    [outgoingStatus('delivered'), statusRoute({ conversations: [{ id: 'conv-9', company_id: null }] })],
  ]) {
    const calls = fakeHttps(route);
    await bizylead(request(event), response());
    assert.equal(posted(calls, 'whatsapp_messages').length, 0, JSON.stringify(event.data.status));
    assert.equal(posted(calls, 'whatsapp_conversations').length, 0);
    mock.restoreAll();
    mock.method(console, 'error', () => {}); mock.method(console, 'warn', () => {}); mock.method(console, 'log', () => {});
  }
});

test('webhook: a campaign or template sent from Bizylead is labelled as a template', async () => {
  const calls = fakeHttps(statusRoute());
  await bizylead(request(outgoingStatus('delivered', { pricing: { category: 'marketing' } })), response());
  assert.match(posted(calls, 'whatsapp_messages')[0].body.text, /^Template message sent from Bizylead/);
});

test('webhook: a message that turns up while the placeholder waits gets no placeholder', async () => {
  let lookups = 0;
  const calls = fakeHttps(call => {
    if (call.url.includes('/whatsapp_messages?wa_message_id=eq.') && call.method === 'GET') return { json: lookups++ === 0 ? [] : [{ id: 'customer-voice-note' }] };
    return statusRoute()(call);
  });
  await bizylead(request(outgoingStatus('read')), response());
  assert.equal(posted(calls, 'whatsapp_messages').length, 0);
});

test('webhook: of two placeholders written in parallel, or one next to the real message, only one stays', async () => {
  for (const copies of [
    [{ id: 'earlier-placeholder', raw_payload: { sentFromBizylead: true } }, { id: 'msg-9', raw_payload: { sentFromBizylead: true } }],
    [{ id: 'msg-9', raw_payload: { sentFromBizylead: true } }, { id: 'real-message', raw_payload: null }],
  ]) {
    let lookups = 0;
    const calls = fakeHttps(call => {
      if (call.url.includes('/whatsapp_messages?wa_message_id=eq.') && call.method === 'GET') return { json: lookups++ < 2 ? [] : copies };
      return statusRoute()(call);
    });
    await bizylead(request(outgoingStatus('delivered')), response());
    const deleted = calls.filter(c => c.method === 'DELETE');
    assert.equal(deleted.length, 1);
    assert.match(deleted[0].url, /whatsapp_messages\?id=eq\.msg-9$/);
    mock.restoreAll();
    mock.method(console, 'error', () => {}); mock.method(console, 'warn', () => {}); mock.method(console, 'log', () => {});
  }
});

test('webhook: the first placeholder for a message is kept', async () => {
  let lookups = 0;
  const calls = fakeHttps(call => {
    if (call.url.includes('/whatsapp_messages?wa_message_id=eq.') && call.method === 'GET') return { json: lookups++ < 2 ? [] : [{ id: 'msg-9', raw_payload: { sentFromBizylead: true } }, { id: 'later', raw_payload: { sentFromBizylead: true } }] };
    return statusRoute()(call);
  });
  await bizylead(request(outgoingStatus('delivered')), response());
  assert.equal(calls.filter(c => c.method === 'DELETE').length, 0);
});
