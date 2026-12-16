import handler from '../server/dailyReport.js';
export * from '../server/dailyReport.js';

// The handler validates sessions and cron secrets independently. Require actual
// office membership before a signed-in caller can trigger even a test or sync.
export default async function dailyReport(req,res) {
  const action = req.query.action || (req.method === 'GET' ? 'cron' : 'send-report');
  const cron = action === 'cron' || Boolean(req.headers['x-vercel-cron']);
  if (!cron && req.method !== 'OPTIONS' && /^Bearer\s+\S+$/i.test(req.headers.authorization || '')) {
    const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
    const apikey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
    if (!url || !apikey) return res.status(503).json({error:'Authentication is not configured.'});
    try {
      const response = await fetch(url.replace(/\/$/,'') + '/rest/v1/rpc/current_app_role',{
        method:'POST',headers:{apikey,Authorization:req.headers.authorization},signal:AbortSignal.timeout(10000)
      });
      if (!response.ok) return res.status(response.status >= 500 ? 503 : 401).json({error:'Unable to verify session.'});
      if (!['owner','admin','staff','sales'].includes(await response.json())) {
        return res.status(403).json({error:'Office membership required.'});
      }
    } catch {
      return res.status(503).json({error:'Unable to check report access.'});
    }
  }
  return handler(req,res);
}
