import { requireUser, requireCompanyAccess } from '../server/auth.js';

const GRAPH = 'https://graph.facebook.com/v21.0';
// Vercel functions cannot return more than ~4.5 MB; larger files stay in Bizylead/WhatsApp.
const MAX_BYTES = 4 * 1024 * 1024;
const ALLOWED_TYPES = /^(audio|image|video)\/[\w.+-]+|^application\/pdf$/i;
const META_HOSTS = /(^|\.)(fbsbx\.com|facebook\.com|fbcdn\.net|whatsapp\.net)$/i;

export default async function handler(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed.' });

  const messageId = String(req.query?.message_id || '');
  if (!/^[0-9a-f-]{36}$/i.test(messageId)) return res.status(400).json({ error: 'A valid message_id is required.' });

  const auth = await requireUser(req, res);
  if (!auth) return;

  // Read the message with the caller's own session, so database access rules decide who may open it.
  let message;
  try {
    const found = await fetch(`${auth.url}/rest/v1/whatsapp_messages?id=eq.${messageId}&select=id,company_id,raw_payload&limit=1`, {
      headers: auth.headers, signal: AbortSignal.timeout(10000)
    });
    if (!found.ok) return res.status(found.status >= 500 ? 503 : 403).json({ error: 'Unable to load this message.' });
    [message] = await found.json();
  } catch {
    return res.status(503).json({ error: 'Unable to load this message.' });
  }
  if (!message) return res.status(404).json({ error: 'Message not found.' });
  if (!await requireCompanyAccess(auth, message.company_id, res)) return;

  const mediaId = String(message.raw_payload?.media?.id || '');
  if (!/^\d{5,40}$/.test(mediaId)) return res.status(404).json({ error: 'This message has no file the CRM can open.' });

  const token = process.env.META_WHATSAPP_ACCESS_TOKEN;
  if (!token) return res.status(503).json({ error: 'Media download is not configured.' });
  const metaHeaders = { Authorization: `Bearer ${token}` };

  try {
    const info = await fetch(`${GRAPH}/${mediaId}`, { headers: metaHeaders, signal: AbortSignal.timeout(10000) });
    if (!info.ok) {
      console.error(`[whatsapp-media] Meta lookup failed for message ${messageId}: HTTP ${info.status}`);
      return res.status(info.status === 404 ? 410 : 502).json({
        error: info.status === 404 ? 'WhatsApp no longer has this file (files expire after about 30 days).' : 'WhatsApp would not return this file right now.'
      });
    }
    const meta = await info.json();
    let fileUrl;
    try { fileUrl = new URL(meta?.url); } catch { fileUrl = null; }
    if (!fileUrl || fileUrl.protocol !== 'https:' || !META_HOSTS.test(fileUrl.hostname)) {
      return res.status(502).json({ error: 'WhatsApp returned an unexpected file address.' });
    }
    if (Number(meta.file_size) > MAX_BYTES) {
      return res.status(413).json({ error: 'This file is too large to open in the CRM. Open it in Bizylead or WhatsApp.' });
    }

    const file = await fetch(fileUrl, { headers: metaHeaders, signal: AbortSignal.timeout(20000) });
    if (!file.ok) return res.status(502).json({ error: 'WhatsApp would not return this file right now.' });
    const contentType = String(meta.mime_type || file.headers.get('content-type') || '').split(';')[0].trim();
    if (!ALLOWED_TYPES.test(contentType)) return res.status(415).json({ error: 'This file type cannot be opened in the CRM.' });
    const body = Buffer.from(await file.arrayBuffer());
    if (body.length > MAX_BYTES) {
      return res.status(413).json({ error: 'This file is too large to open in the CRM. Open it in Bizylead or WhatsApp.' });
    }

    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Length', String(body.length));
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('Content-Disposition', 'inline');
    return res.status(200).send(body);
  } catch (error) {
    console.error(`[whatsapp-media] Download failed for message ${messageId}:`, error instanceof Error ? error.message : error);
    return res.status(502).json({ error: 'WhatsApp would not return this file right now.' });
  }
}
