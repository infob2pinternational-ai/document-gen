// The media endpoint lets signed-in staff open a customer's voice note/photo. Meta and Supabase are faked.
import { test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import media from '../api/whatsapp-media.js';

const savedEnv = { ...process.env };
const company = '11111111-1111-4111-8111-111111111111';
const messageId = '22222222-2222-4222-8222-222222222222';
const response = () => ({ headers: {}, statusCode: 200,
  setHeader(k, v) { this.headers[k] = v; }, status(c) { this.statusCode = c; return this; },
  json(b) { this.body = b; return this; }, send(b) { this.body = b; return this; } });
const get = (query = { message_id: messageId }, headers = { authorization: 'Bearer staff-session' }) => ({ method: 'GET', query, headers });

function route({ rows = [{ id: messageId, company_id: company, raw_payload: { media: { id: '1139555442469796' } } }],
  info = { url: 'https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1', mime_type: 'audio/ogg', file_size: 4 } } = {}) {
  fetch.mock.mockImplementation(async (url, init = {}) => {
    const u = String(url);
    if (u.endsWith('/auth/v1/user')) return Response.json({ id: 'staff' });
    if (u.includes('/rest/v1/whatsapp_messages')) return Response.json(rows);
    if (u.includes('/rest/v1/profiles')) return Response.json([{ id: company }]);
    if (u.startsWith('https://graph.facebook.com/')) return Response.json(info);
    if (u.startsWith('https://lookaside.fbsbx.com/')) return new Response(new Uint8Array([1, 2, 3, 4]), { headers: { 'content-type': 'audio/ogg' } });
    throw new Error(`Unexpected request ${u} ${JSON.stringify(init.headers)}`);
  });
}
const calls = prefix => fetch.mock.calls.filter(c => String(c.arguments[0]).startsWith(prefix));

beforeEach(() => {
  process.env.SUPABASE_URL = 'https://test.invalid';
  process.env.SUPABASE_ANON_KEY = 'test-public-key';
  process.env.META_WHATSAPP_ACCESS_TOKEN = 'meta-test-token';
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected network request'); });
  mock.method(console, 'error', () => {});
});
afterEach(() => {
  for (const key of Object.keys(process.env)) if (!(key in savedEnv)) delete process.env[key];
  Object.assign(process.env, savedEnv);
  mock.restoreAll();
});

test('bad requests and signed-out callers are refused before any network call', async () => {
  for (const [req, code] of [[{ ...get(), method: 'POST' }, 405], [get({ message_id: 'x/../y' }), 400], [get(undefined, {}), 401]]) {
    const res = response();
    await media(req, res);
    assert.equal(res.statusCode, code);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('a signed-in user gets the voice note, read with their own session and the Meta token', async () => {
  route();
  const res = response();
  await media(get(), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['Content-Type'], 'audio/ogg');
  assert.deepEqual([...res.body], [1, 2, 3, 4]);
  assert.equal(calls('https://test.invalid/rest/v1/whatsapp_messages')[0].arguments[1].headers.Authorization, 'Bearer staff-session');
  for (const c of [...calls('https://graph.facebook.com/'), ...calls('https://lookaside.fbsbx.com/')]) {
    assert.equal(c.arguments[1].headers.Authorization, 'Bearer meta-test-token');
  }
});

test('a message the user cannot see, or one without a file, never reaches Meta', async () => {
  for (const rows of [[], [{ id: messageId, company_id: company, raw_payload: null }]]) {
    fetch.mock.resetCalls();
    route({ rows });
    const res = response();
    await media(get(), res);
    assert.equal(res.statusCode, 404);
    assert.equal(calls('https://graph.facebook.com/').length, 0);
  }
});

test('missing token, unexpected file host, oversized and unknown file types are refused', async () => {
  delete process.env.META_WHATSAPP_ACCESS_TOKEN;
  route();
  let res = response();
  await media(get(), res);
  assert.equal(res.statusCode, 503);

  process.env.META_WHATSAPP_ACCESS_TOKEN = 'meta-test-token';
  const cases = [
    [{ url: 'https://evil.example.com/file', mime_type: 'audio/ogg', file_size: 4 }, 502],
    [{ url: 'https://lookaside.fbsbx.com/x', mime_type: 'audio/ogg', file_size: 50 * 1024 * 1024 }, 413],
    [{ url: 'https://lookaside.fbsbx.com/x', mime_type: 'text/html', file_size: 4 }, 415],
  ];
  for (const [info, code] of cases) {
    fetch.mock.resetCalls();
    route({ info });
    res = response();
    await media(get(), res);
    assert.equal(res.statusCode, code);
    if (code !== 415) assert.equal(calls('https://lookaside.fbsbx.com/').length, 0);
  }
});
