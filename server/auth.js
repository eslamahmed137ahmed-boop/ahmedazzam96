import crypto from 'node:crypto';
import { getDb, save, uid, now } from './store.js';

const SESSION_COOKIE = 'hg_session';
const SESSION_DAYS = 30;

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

export function verifyPassword(password, stored) {
  if (!stored || !stored.startsWith('scrypt$')) return false;
  const [, salt, hash] = stored.split('$');
  const candidate = crypto.scryptSync(String(password), salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
  const a = Buffer.from(candidate, 'hex');
  const b = Buffer.from(hash, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

export function createSession(userId) {
  const db = getDb();
  const token = crypto.randomBytes(32).toString('hex');
  const t = now();
  db.sessions.push({ token, userId, createdAt: t, expiresAt: t + SESSION_DAYS * 24 * 3600 * 1000 });
  // تنظيف الجلسات القديمة
  db.sessions = db.sessions.filter((s) => s.expiresAt > t);
  save();
  return token;
}

export function destroySession(token) {
  const db = getDb();
  db.sessions = db.sessions.filter((s) => s.token !== token);
  save();
}

function isSecure(req) {
  return req.secure || req.headers['x-forwarded-proto'] === 'https';
}

export function setSessionCookie(res, req, token) {
  const maxAge = SESSION_DAYS * 24 * 3600;
  const parts = [
    `${SESSION_COOKIE}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
  ];
  if (isSecure(req)) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(res, req) {
  const parts = [`${SESSION_COOKIE}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (isSecure(req)) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function currentUser(req) {
  const token = parseCookies(req)[SESSION_COOKIE];
  if (!token) return null;
  const db = getDb();
  const session = db.sessions.find((s) => s.token === token);
  if (!session || session.expiresAt <= now()) return null;
  const user = db.users.find((u) => u.id === session.userId);
  if (!user) return null;
  return user;
}

export function publicUser(user) {
  return { id: user.id, name: user.name, email: user.email, role: user.role, createdAt: user.createdAt };
}

export function requireAuth(req, res, next) {
  const user = currentUser(req);
  if (!user) return res.status(401).json({ error: 'يجب تسجيل الدخول أولًا', code: 'unauthenticated' });
  req.user = user;
  next();
}

export function requireOwner(req, res, next) {
  const user = currentUser(req);
  if (!user) return res.status(401).json({ error: 'يجب تسجيل الدخول أولًا', code: 'unauthenticated' });
  if (user.role !== 'owner') {
    return res.status(403).json({ error: 'هذه العملية متاحة لمالك التطبيق فقط', code: 'forbidden' });
  }
  req.user = user;
  next();
}

export function createUser({ name, email, password, role = 'member' }) {
  const db = getDb();
  const user = {
    id: uid('u_'),
    name: String(name || '').trim() || 'مستخدم',
    email: String(email || '').trim().toLowerCase(),
    role,
    passwordHash: hashPassword(password),
    createdAt: now(),
  };
  db.users.push(user);
  save();
  return user;
}

export function isValidPassword(password) {
  return typeof password === 'string' && password.length >= 8;
}

export function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || ''));
}
