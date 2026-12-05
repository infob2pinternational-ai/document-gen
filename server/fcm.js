// Firebase Cloud Messaging (HTTP v1) sender for server jobs. Uses the same
// service-account variables as api/doc.js: FIREBASE_PROJECT_ID,
// FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY.
import crypto from 'crypto';

let cachedToken = null;
let cachedExpiry = 0;

function formatPrivateKey(raw) {
  let key = String(raw || '').trim();
  if ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'"))) key = key.slice(1, -1);
  key = key.replace(/\r/g, '').replace(/\\n/g, '\n');
  return key.endsWith('\n') ? key : `${key}\n`;
}

function signJwt(payload, privateKey) {
  const enc = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const toSign = `${enc({ alg: 'RS256', typ: 'JWT' })}.${enc(payload)}`;
  const signature = crypto.createSign('RSA-SHA256').update(toSign).sign(formatPrivateKey(privateKey), 'base64url');
  return `${toSign}.${signature}`;
}

export function fcmConfigured() {
  return Boolean(process.env.FIREBASE_PROJECT_ID && process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PRIVATE_KEY);
}

async function accessToken() {
  const now = Math.floor(Date.now() / 1000);
  if (cachedToken && cachedExpiry > now + 300) return cachedToken;
  const assertion = signJwt({
    iss: process.env.FIREBASE_CLIENT_EMAIL,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600
  }, process.env.FIREBASE_PRIVATE_KEY);
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${assertion}`,
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error(`Google sign-in for notifications failed (${response.status}).`);
  const data = await response.json();
  cachedToken = data.access_token;
  cachedExpiry = now + 3600;
  return cachedToken;
}

/**
 * Sends one notification to one device token.
 * Returns { ok: true } or { ok: false, gone: boolean, error } where gone means
 * the token no longer works (uninstalled / permission removed) and should be deleted.
 */
export async function sendPush(token, { title, body, data = {} }) {
  const projectId = process.env.FIREBASE_PROJECT_ID;
  const stringData = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, String(v)]));
  const response = await fetch(`https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { token, notification: { title, body }, data: stringData } }),
    signal: AbortSignal.timeout(15000)
  });
  if (response.ok) return { ok: true };
  let detail = {};
  try { detail = await response.json(); } catch { /* not JSON */ }
  const code = detail?.error?.details?.find?.(d => d.errorCode)?.errorCode || detail?.error?.status || '';
  const gone = response.status === 404 || code === 'UNREGISTERED' || (response.status === 400 && code === 'INVALID_ARGUMENT');
  return { ok: false, gone, error: `${response.status} ${code}`.trim() };
}
