import { formatOwnerEveningReport } from '../server/ownerEveningReport.js';
import { OWNER_WHATSAPP_NUMBER } from '../server/detailedStaffReport.js';

async function database(path, method, body) {
  const base = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key) throw new Error('Missing database settings');
  const response = await fetch(base.replace(/\/$/, '') + '/rest/v1/' + path, {
    method, redirect: 'error', signal: AbortSignal.timeout(6500),
    headers: { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', Prefer: 'return=representation' },
    body: JSON.stringify(body)
  });
  if (!response.ok) throw new Error('Database operation failed');
  return response.json();
}

async function send(text) {
  const key = process.env.BIZYLEAD_API_KEY;
  const phoneNoId = process.env.BIZYLEAD_PHONE_NUMBER_ID.replace(/^982427143955673$/, '992427143955673');
  const base = process.env.BIZYLEAD_BASE_URL || 'https://app.bizylead.com/api/v2/whatsapp-business';
  const result = await fetch(base.replace(/\/$/, '') + '/messages', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ to: OWNER_WHATSAPP_NUMBER, phoneNoId, type: 'text', text })
  });
  const body = await result.json();
  if (!result.ok || body?.success === false || body?.error) {
    return { status: 'failed', error: Number(body?.error?.code) === 131047
      ? 'WhatsApp requires an approved template outside the reply window.'
      : 'Bizylead rejected the report (HTTP ' + result.status + ').' };
  }
  const id = body?.messageId || body?.messages?.[0]?.id || body?.id || body?.data?.id || body?.data?.messageId;
  if (!id || typeof id !== 'string') throw new Error('Acceptance uncertain');
  return { status: 'sent', sent_at: new Date().toISOString(), sent_count: 1, message_ids: [id] };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).end();
  const ticket = req.body?.ticket;
  if (typeof ticket !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(ticket)) {
    return res.status(403).end();
  }
  try {
    const job = await database('rpc/take_owner_evening_report', 'POST', { p_ticket: ticket });
    if (!job) return res.status(403).end();
    if (job.duplicate) return res.status(200).json({ status: 'duplicate' });
    if (job.recipient !== OWNER_WHATSAPP_NUMBER || !process.env.BIZYLEAD_API_KEY || !process.env.BIZYLEAD_PHONE_NUMBER_ID) {
      return res.status(503).json({ status: 'configuration_error' });
    }
    const text = formatOwnerEveningReport(job.report);
    if (job.preview === true) return res.status(200).json({ status: 'preview', length: text.length });
    if (job.preview !== false || job.id !== 'arun_shiva_' + job.report.day) return res.status(403).end();
    // Never retry a timed-out send. The database claim is unique per IST day.
    const outcome = await send(text).catch(() => ({
      status: 'requires_manual_review', error: 'Provider acceptance uncertain. Verify before resending.'
    }));
    const rows = await database('owner_report_dispatches?id=eq.' + encodeURIComponent(job.id)
      + '&report_type=eq.arun_shiva&status=eq.in_progress', 'PATCH',
      { ...outcome, updated_at: new Date().toISOString() });
    if (rows?.length !== 1) throw new Error('Unconfirmed update');
    return res.status(outcome.status === 'sent' ? 200 : 502).json({ status: outcome.status });
  } catch {
    return res.status(503).json({ status: 'verification_required' });
  }
}
