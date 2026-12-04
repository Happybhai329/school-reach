/**
 * Employee authentication.
 *
 * There is one credential: the employee ID from the staff sheet. A row must be
 * present and Active to sign in. The session is an HMAC-signed cookie holding
 * just that ID, so there is no session store to lose on a Render restart, and
 * every request re-checks the roster row - marking someone Resigned on the sheet
 * cuts off an existing session on its next request.
 */
import crypto from 'node:crypto';
import { findEmployeeById, isActiveEmployee, normalizeEmployeeId } from './employees.js';

export const SESSION_COOKIE = 'sr_session';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

function secret() {
  const configured = (process.env.AUTH_SECRET || process.env.DASHBOARD_PASSWORD || '').trim();
  return configured || 'school-reach-dev-secret';
}

/** True when no AUTH_SECRET is set, so the cookie signature uses the dev key. */
export function sessionSecretIsDefault() {
  return !(process.env.AUTH_SECRET || process.env.DASHBOARD_PASSWORD || '').trim();
}

function sign(payload) {
  return crypto.createHmac('sha256', secret()).update(payload).digest('base64url');
}

export function createSessionToken(employeeId, now = Date.now()) {
  const payload = Buffer.from(
    JSON.stringify({ sub: normalizeEmployeeId(employeeId), exp: now + SESSION_TTL_MS }),
  ).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

/** The claims of a valid, unexpired token, or null. */
export function readSessionToken(token) {
  if (!token || typeof token !== 'string') return null;
  const [payload, signature] = token.split('.');
  if (!payload || !signature) return null;

  const expected = sign(payload);
  const given = Buffer.from(signature);
  const wanted = Buffer.from(expected);
  if (given.length !== wanted.length || !crypto.timingSafeEqual(given, wanted)) return null;

  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!claims?.sub || !Number.isFinite(claims.exp) || claims.exp <= Date.now()) return null;
    return claims;
  } catch {
    return null;
  }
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

function cookieBase(req) {
  // Only mark the cookie Secure on a real HTTPS connection, so a production
  // build served over plain http (local preview, LAN) can still sign in.
  const secure = Boolean(req?.secure) || req?.headers?.['x-forwarded-proto'] === 'https';
  return [secure ? 'Secure' : null].filter(Boolean);
}

export function setSessionCookie(req, res, employeeId) {
  const token = createSessionToken(employeeId);
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
    ...cookieBase(req),
  ];
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(res) {
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
  );
}

/** Employee ID from a valid session cookie, without touching the database. */
export function sessionEmployeeId(req) {
  const claims = readSessionToken(readCookie(req, SESSION_COOKIE));
  return claims?.sub || null;
}

/**
 * Gate for every private API route. Resolves the roster row on each request so
 * an unknown or newly Resigned employee is refused even with a valid cookie.
 */
export async function requireEmployee(req, res, next) {
  try {
    const employeeId = sessionEmployeeId(req);
    if (!employeeId) {
      return res.status(401).json({ error: 'Sign in with your employee ID to continue' });
    }

    const employee = await findEmployeeById(employeeId);
    if (!employee) {
      clearSessionCookie(res);
      return res.status(401).json({ error: 'Your session is no longer valid. Sign in again.' });
    }
    if (!isActiveEmployee(employee)) {
      const status = String(employee.status || '').trim();
      return res.status(403).json({
        error: /^not on sheet$/i.test(status)
          ? 'That employee ID is no longer on the staff sheet, so access is closed.'
          : 'That employee ID is marked Resigned on the staff sheet, so access is closed.',
      });
    }

    req.employee = employee;
    return next();
  } catch (error) {
    return next(error);
  }
}
