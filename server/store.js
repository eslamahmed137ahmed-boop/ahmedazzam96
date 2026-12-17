import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const KEY_FILE = path.join(DATA_DIR, 'secret.key');

export function dataDir() {
  return DATA_DIR;
}

function ensureDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

export function uid(prefix = '') {
  return `${prefix}${crypto.randomBytes(8).toString('hex')}`;
}

export function now() {
  return Date.now();
}

export function defaultSettings() {
  return {
    probeUrl: 'https://speed.cloudflare.com/__down?bytes=1',
    alerts: {
      newDevice: true,
      unknownDevice: true,
      lowSpeed: true,
      blockedSite: true,
      internetOutage: true,
      usageLimit: true,
      filteringStopped: true,
    },
    schedule: {
      speedEnabled: false,
      speedIntervalMinutes: 180,
      routerPollEnabled: false,
      routerPollMinutes: 10,
    },
  };
}

function defaults() {
  return {
    version: 1,
    users: [],
    sessions: [],
    networks: [],
    devices: [],
    children: [],
    speedTests: [],
    events: [],
    visits: [],
    agents: [],
    routerCache: {},
    wifiScans: [],
    dnsReports: [],
    settings: { global: defaultSettings(), networks: {} },
    seededDemo: false,
    meta: { createdAt: now(), lastSpeedRunAt: 0, internetOnline: null, lastProbeAt: 0 },
  };
}

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

let db = null;
let saveTimer = null;
let dirty = false;

function load() {
  ensureDir();
  if (!fs.existsSync(DB_FILE)) {
    db = defaults();
    persist();
    return db;
  }
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    const base = defaults();
    db = { ...base, ...parsed, settings: { ...base.settings, ...(parsed.settings || {}) }, meta: { ...base.meta, ...(parsed.meta || {}) } };
    if (!db.settings.global) db.settings.global = defaultSettings();
    if (!db.settings.networks) db.settings.networks = {};
    // نظّف الجلسات المنتهية عند التحميل
    const t = now();
    db.sessions = db.sessions.filter((s) => s.expiresAt > t);
  } catch (err) {
    // ملف تالف: احتفظ بنسخة للاستعادة ولا نوقف التطبيق
    try {
      fs.copyFileSync(DB_FILE, `${DB_FILE}.broken-${Date.now()}`);
    } catch {
      /* تجاهل */
    }
    db = defaults();
    persist();
  }
  return db;
}

function persist() {
  ensureDir();
  const tmp = `${DB_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(db, null, 1), { mode: 0o600 });
  fs.renameSync(tmp, DB_FILE);
  dirty = false;
}

export function getDb() {
  if (!db) load();
  return db;
}

/** جدولة حفظ مؤجلة (لتجميع التعديلات السريعة) */
export function save() {
  dirty = true;
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    if (dirty) {
      try {
        persist();
      } catch (err) {
        console.error('فشل حفظ قاعدة البيانات:', err.message);
      }
    }
  }, 120);
}

export function flush() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  if (db && (dirty || !fs.existsSync(DB_FILE))) persist();
}

/** استبدال كامل للبيانات (استيراد نسخة احتياطية) */
export function replaceDb(next) {
  const base = defaults();
  db = { ...base, ...clone(next), settings: { ...base.settings, ...(next.settings || {}) } };
  if (!db.settings.global) db.settings.global = defaultSettings();
  if (!db.settings.networks) db.settings.networks = {};
  persist();
  return db;
}

export function resetDb() {
  db = defaults();
  persist();
  return db;
}

/* ---------------- التشفير ---------------- */

let cachedKey = null;

function secretKey() {
  if (cachedKey) return cachedKey;
  ensureDir();
  let hex = process.env.APP_SECRET;
  if (!hex) {
    if (fs.existsSync(KEY_FILE)) {
      hex = fs.readFileSync(KEY_FILE, 'utf8').trim();
    } else {
      hex = crypto.randomBytes(32).toString('hex');
      fs.writeFileSync(KEY_FILE, hex, { mode: 0o600 });
    }
  }
  cachedKey = crypto.createHash('sha256').update(hex).digest();
  return cachedKey;
}

export function encryptSecret(text) {
  if (!text) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', secretKey(), iv);
  const enc = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${Buffer.concat([iv, tag, enc]).toString('base64')}`;
}

export function decryptSecret(value) {
  if (!value) return '';
  if (!String(value).startsWith('v1:')) return String(value);
  try {
    const buf = Buffer.from(String(value).slice(3), 'base64');
    const iv = buf.subarray(0, 12);
    const tag = buf.subarray(12, 28);
    const enc = buf.subarray(28);
    const decipher = crypto.createDecipheriv('aes-256-gcm', secretKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

load();
