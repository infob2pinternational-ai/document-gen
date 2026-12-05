// Follow-up reminder notifications for field staff.
//   GET  (Vercel Cron, daily 9:00 AM India): sends each salesperson one push
//        notification listing the visits whose follow-up date is today.
//        Requires Authorization: Bearer CRON_SECRET (Vercel Cron sends it).
//   POST ?action=test (signed-in user): sends a test notification to the
//        caller's own registered phones, so they can see reminders work.
import { requireUser } from '../server/auth.js';
import { fcmConfigured, sendPush } from '../server/fcm.js';
import { buildReminders, indiaToday } from '../server/followupReminders.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOTIFICATION_DATA = { tag: 'followup-reminder', url: '/billing/' };

async function adminRest(path, init = {}) {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Database access is not configured on the server.');
  const response = await fetch(`${url.replace(/\/$/, '')}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error(`Database request failed (${response.status}).`);
  return response.status === 204 ? null : response.json();
}

async function devicesFor(userIds) {
  const ids = userIds.filter(id => UUID_RE.test(id));
  if (ids.length === 0) return [];
  return adminRest(`user_push_devices?select=token,user_id&user_id=in.(${ids.join(',')})`);
}

async function deliver(devices, message) {
  let sent = 0;
  const stale = [];
  for (const device of devices) {
    try {
      const result = await sendPush(device.token, message);
      if (result.ok) sent++;
      else if (result.gone) stale.push(device.token);
      else console.warn('[followup-reminders] push failed:', result.error);
    } catch (err) {
      console.warn('[followup-reminders] push error:', err instanceof Error ? err.message : err);
    }
  }
  // Phones that uninstalled the app or removed permission: stop trying them.
  for (const token of stale) {
    await adminRest(`user_push_devices?token=eq.${encodeURIComponent(token)}`, { method: 'DELETE' }).catch(() => {});
  }
  return { sent, removed: stale.length };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!fcmConfigured()) return res.status(503).json({ error: 'Notifications are not configured on the server.' });

  try {
    if (req.method === 'POST' && req.query?.action === 'test') {
      const auth = await requireUser(req, res);
      if (!auth) return;
      const devices = await devicesFor([auth.user.id]);
      if (devices.length === 0) return res.status(404).json({ error: 'This phone is not registered for reminders yet.' });
      const result = await deliver(devices, {
        title: 'Reminders are on ✅',
        body: 'You will get a notification at 9 AM on each follow-up date you enter.',
        data: NOTIFICATION_DATA
      });
      return res.status(200).json({ success: result.sent > 0, ...result });
    }

    if (req.method === 'GET') {
      const secret = process.env.CRON_SECRET;
      if (!secret || req.headers?.authorization !== `Bearer ${secret}`) return res.status(401).json({ error: 'Unauthorized.' });

      const today = indiaToday();
      const visits = await adminRest(
        `field_visits?select=id,business_name,phone,salesperson_id,follow_up_date,status&follow_up_date=eq.${today}&status=neq.rejected&salesperson_id=not.is.null`
      );
      const reminders = buildReminders(visits, today);
      const devices = await devicesFor(reminders.map(r => r.userId));
      let sent = 0, removed = 0, noPhone = 0;
      for (const reminder of reminders) {
        const own = devices.filter(d => d.user_id === reminder.userId);
        if (own.length === 0) { noPhone++; continue; }
        const result = await deliver(own, { title: reminder.title, body: reminder.body, data: NOTIFICATION_DATA });
        sent += result.sent;
        removed += result.removed;
      }
      console.log(`[followup-reminders] ${today}: ${reminders.length} salesperson(s) due, ${sent} sent, ${noPhone} without a registered phone, ${removed} stale removed`);
      return res.status(200).json({ success: true, date: today, salespeople: reminders.length, sent, noPhone, removed });
    }

    return res.status(405).json({ error: 'Method not allowed.' });
  } catch (err) {
    console.error('[followup-reminders]', err);
    return res.status(500).json({ error: err instanceof Error ? err.message : 'Reminder job failed.' });
  }
}
