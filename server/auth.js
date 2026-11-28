/**
 * Single-password dashboard auth: HMAC-signed session cookie, no session store.
 */
import crypto from 'node:crypto';

export const SESSION_COOKIE = 'sr_session';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

function secret() {
  return process.env.AUTH_SECRET || process.env.DASHBOARD_PASSWORD || 'school-reach-dev-secret';
}

function password() {
  return process.env.DASHBOARD_PASSWORD || 'admin123';
}

export function passwordIsDefault() {
  return !process.env.DASHBOARD_PASSWORD;
}

/**
 * AUTH_DISABLED=true removes the password gate entirely: the dashboard opens
 * for anyone who has the URL, so the student data in it is public. `code` keeps
 * the cookie path intact, so turning the flag off restores the login screen.
 */
export function authDisabled() {
  const value = String(process.env.AUTH_DISABLED || '').trim().toLowerCase();
  return value === '1' || value === 'true' || value === 'yes';
}

function sign(payload) {
  return crypto.createHmac('sha256', secret()).update(payload).digest('base64url');
}

export function createSessionToken() {
  const payload = String(Date.now() + SESSION_TTL_MS);
  return `${payload}.${sign(payload)}`;
}

export function verifySessionToken(token) {
  if (!token || typeof token !== 'string') return false;
  const [payload, signature] = token.split('.');
  if (!payload || !signature) return false;

  const expected = sign(payload);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;

  const expiresAt = Number(payload);
  return Number.isFinite(expiresAt) && expiresAt > Date.now();
}

export function checkPassword(candidate) {
  const provided = Buffer.from(String(candidate || ''));
  const expected = Buffer.from(password());
  if (provided.length !== expected.length) return false;
  return crypto.timingSafeEqual(provided, expected);
}

function readCookie(req, name) {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const [rawKey, ...rest] = part.trim().split('=');
    if (rawKey === name) return decodeURIComponent(rest.join('='));
  }
  return null;
}

export function setSessionCookie(req, res) {
  const token = createSessionToken();
  // Only mark the cookie Secure when the connection really is HTTPS, so a
  // production build served over plain http (local preview, LAN) can log in.
  const secure = Boolean(req?.secure) || req?.headers?.['x-forwarded-proto'] === 'https';
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
  ];
  if (secure) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

export function isAuthenticated(req) {
  return verifySessionToken(readCookie(req, SESSION_COOKIE));
}

export function requireAuth(req, res, next) {
  if (authDisabled() || isAuthenticated(req)) return next();
  return res.status(401).json({ error: 'Not signed in' });
}
