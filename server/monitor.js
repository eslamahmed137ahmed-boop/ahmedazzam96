import crypto from 'node:crypto';
import { getDb, save, now, decryptSecret } from './store.js';
import { addEvent, mergeDiscovered, settingsFor, networkDevices } from './helpers.js';
import { getDriver } from './router.js';

/* نقاط قياس عامة ومجانية من Cloudflare (تُستخدم في اختبار السرعة الحقيقي) */
export const SPEED_TARGETS = {
  provider: 'Cloudflare Speed Test (مجاني وعام)',
  downloadUrl: 'https://speed.cloudflare.com/__down?bytes=',
  uploadUrl: 'https://speed.cloudflare.com/__up',
  pingUrl: 'https://speed.cloudflare.com/__down?bytes=0',
  note: 'القياس يستهلك بيانات حقيقية: نحو 10 ميغابايت للتنزيل و3 ميغابايت للرفع في الاختبار الافتراضي.',
};

function round1(n) {
  return Math.round(n * 10) / 10;
}

function toNum(v) {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

async function timedFetch(url, opts, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...opts, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** قياس سرعة حقيقي من جهة الخادم (تنزيل/رفع/بث) عبر Cloudflare */
export async function measureSpeed({ downBytes = 5_000_000, upBytes = 1_000_000, timeoutMs = 45000 } = {}) {
  // 1) قياس زمن الاستجابة (4 طلبات صغيرة)
  const pings = [];
  for (let i = 0; i < 4; i++) {
    const t0 = performance.now();
    const res = await timedFetch(SPEED_TARGETS.pingUrl, { cache: 'no-store' }, timeoutMs);
    await res.arrayBuffer();
    pings.push(performance.now() - t0);
  }
  const pingMs = round1(Math.min(...pings));
  const avg = pings.reduce((a, b) => a + b, 0) / pings.length;
  const jitterMs = round1(Math.sqrt(pings.reduce((a, b) => a + (b - avg) ** 2, 0) / pings.length));

  // 2) تنزيل: قراءة تدفق حتى انتهاء البايتات
  const tDown = performance.now();
  const downRes = await timedFetch(`${SPEED_TARGETS.downloadUrl}${downBytes}`, { cache: 'no-store' }, timeoutMs);
  let received = 0;
  if (downRes.body) {
    for await (const chunk of downRes.body) received += chunk.byteLength;
  } else {
    received = (await downRes.arrayBuffer()).byteLength;
  }
  const downSecs = (performance.now() - tDown) / 1000;
  const downloadMbps = downSecs > 0 ? round1((received * 8) / (downSecs * 1e6)) : 0;

  // 3) رفع: إرسال بيانات عشوائية
  const payload = crypto.randomBytes(Math.min(upBytes, 3_000_000));
  const tUp = performance.now();
  const upRes = await timedFetch(
    SPEED_TARGETS.uploadUrl,
    { method: 'POST', body: payload, headers: { 'content-type': 'application/octet-stream' }, cache: 'no-store' },
    timeoutMs,
  );
  if (!upRes.ok) throw new Error(`فشل اختبار الرفع (HTTP ${upRes.status})`);
  await upRes.arrayBuffer();
  const upSecs = (performance.now() - tUp) / 1000;
  const uploadMbps = upSecs > 0 ? round1((payload.length * 8) / (upSecs * 1e6)) : 0;

  return {
    downloadMbps,
    uploadMbps,
    pingMs,
    jitterMs,
    bytesDown: received,
    bytesUp: payload.length,
    server: SPEED_TARGETS.provider,
  };
}

export function recordSpeedTest(networkId, result, source = 'manual') {
  const db = getDb();
  const s = settingsFor(db, networkId);
  const record = {
    id: 's_' + crypto.randomBytes(6).toString('hex'),
    networkId,
    ts: now(),
    downloadMbps: toNum(result.downloadMbps),
    uploadMbps: toNum(result.uploadMbps),
    pingMs: toNum(result.pingMs),
    jitterMs: toNum(result.jitterMs),
    server: result.server || SPEED_TARGETS.provider,
    source,
    bytesDown: toNum(result.bytesDown),
    bytesUp: toNum(result.bytesUp),
    isDemo: false,
  };
  db.speedTests.push(record);
  if (db.speedTests.length > 2000) db.speedTests.splice(0, db.speedTests.length - 2000);
  db.meta.lastSpeedRunAt = record.ts;
  const threshold = Number(s.lowSpeedMbps) || 5;
  const alerts = db.settings.global.alerts || {};
  if (alerts.lowSpeed !== false && record.downloadMbps > 0 && record.downloadMbps < threshold) {
    addEvent(db, {
      networkId,
      type: 'low_speed',
      title: `انخفاض سرعة الإنترنت: ${record.downloadMbps} ميجابت/ث`,
      detail: `الحد الذي حددته ${threshold} ميجابت/ث — التنزيل ${record.downloadMbps} والرفع ${record.uploadMbps} والبث ${record.pingMs} مللي ثانية`,
      severity: 'warning',
    });
  }
  save();
  return record;
}

export async function runSpeedTestForNetwork(networkId, source = 'scheduled') {
  const result = await measureSpeed();
  return recordSpeedTest(networkId, result, source);
}

/** فحص حالة الاتصال بالإنترنت من جهة الخادم */
export async function probeInternet() {
  const db = getDb();
  const url = db.settings.global.probeUrl || SPEED_TARGETS.pingUrl;
  const t0 = performance.now();
  let online = false;
  let latency = 0;
  try {
    const res = await timedFetch(url, { cache: 'no-store' }, 8000);
    online = res.ok;
    await res.arrayBuffer();
    latency = Math.round(performance.now() - t0);
  } catch {
    online = false;
  }
  const prev = db.meta.internetOnline;
  db.meta.internetOnline = online;
  db.meta.lastProbeAt = now();
  db.meta.internetLatencyMs = latency;
  if (prev === true && online === false) {
    for (const n of db.networks) {
      addEvent(db, { networkId: n.id, type: 'internet_down', title: 'انقطاع الاتصال بالإنترنت', detail: `فشل فحص الاتصال على ${url}`, severity: 'critical' });
    }
  } else if (prev === false && online === true) {
    for (const n of db.networks) {
      addEvent(db, { networkId: n.id, type: 'internet_up', title: 'عاد الاتصال بالإنترنت', detail: 'تمكن الخادم من الوصول للإنترنت مرة أخرى', severity: 'info', alert: false });
    }
  }
  save();
  return { online, latency, checkedAt: db.meta.lastProbeAt };
}

function driverConfig(network) {
  const integration = network.integration || {};
  return {
    host: integration.host || network.gateway || '',
    port: Number(integration.port) || 49000,
    username: integration.username || '',
    password: decryptSecret(integration.encryptedPassword || ''),
  };
}

/** استطلاع راوتر متكامل (TR-064): الأجهزة + إعدادات الواي فاي + سرعة الخط */
export async function pollRouter(network) {
  const db = getDb();
  const integration = network.integration || {};
  if (!integration.type || integration.type === 'none') return null;
  const driver = getDriver(integration.type);
  if (!driver) return null;
  const cfg = driverConfig(network);
  const prev = db.routerCache[network.id] || {};
  const cache = {
    ts: now(),
    ok: false,
    integration: { type: integration.type, label: driver.label, capabilities: driver.capabilities },
    wifi: prev.wifi || [],
    wan: prev.wan || null,
    hostCount: 0,
    error: '',
  };
  try {
    const probe = await driver.probe(cfg);
    if (!probe.ok) throw new Error(probe.error || 'تعذر الاتصال بالراوتر');
    cache.ok = true;
    if (driver.capabilities.hosts) {
      const hosts = await driver.getHosts(cfg);
      cache.hostCount = hosts.length;
      mergeDiscovered(db, network.id, hosts, 'router');
    }
    if (driver.capabilities.wifiConfig) {
      try {
        cache.wifi = await driver.getWifi(cfg);
      } catch (err) {
        cache.wifi = [];
      }
    }
    if (driver.capabilities.wanRates) {
      try {
        cache.wan = await driver.getWan(cfg);
      } catch {
        cache.wan = null;
      }
    }
    cache.integration.capabilities = driver.capabilities;
  } catch (err) {
    cache.error = err.message;
    if (prev.ok !== false) {
      addEvent(db, {
        networkId: network.id,
        type: 'filter_stopped',
        title: 'تعذر الاتصال بوحدة تكامل الراوتر',
        detail: `فشل استطلاع ${driver.label}: ${err.message}`,
        severity: 'warning',
      });
    }
  }
  db.routerCache[network.id] = cache;
  save();
  return cache;
}

/** تحديث حالة الاتصال للأجهزة التي انقطعت منذ مدة (عند وجود مصدر اكتشاف فعّال) */
function markStaleOffline() {
  const db = getDb();
  const cutoff = now() - 20 * 60 * 1000;
  let changed = false;
  for (const d of db.devices) {
    if (d.isDemo) continue;
    const hasSource = d.source === 'router' || d.source === 'agent';
    if (hasSource && d.online && d.lastSeen < cutoff) {
      d.online = false;
      changed = true;
      addEvent(db, { networkId: d.networkId, type: 'device_offline', title: `غادر الجهاز الشبكة: ${d.name || d.ip || d.mac}`, detail: 'لم يظهر في الفحوص الأخيرة', severity: 'info', deviceId: d.id, alert: false });
    }
  }
  if (changed) save();
}

let timers = [];
let monitorRunning = false;

async function tick() {
  if (monitorRunning) return;
  monitorRunning = true;
  try {
    const db = getDb();
    await probeInternet();

    // اختبارات السرعة المجدولة
    const sched = db.settings.global.schedule || {};
    if (sched.speedEnabled) {
      const intervalMs = Math.max(15, Number(sched.speedIntervalMinutes) || 180) * 60 * 1000;
      if (now() - (db.meta.lastSpeedRunAt || 0) >= intervalMs) {
        for (const n of db.networks) {
          if (n.isPrimary) {
            try {
              await runSpeedTestForNetwork(n.id, 'scheduled');
            } catch (err) {
              addEvent(db, { networkId: n.id, type: 'speed_error', title: 'فشل اختبار السرعة المجدول', detail: err.message, severity: 'warning', alert: false });
            }
          }
        }
      }
    }

    // استطلاع الراوترات
    for (const n of db.networks.slice()) {
      if (n.integration && n.integration.type !== 'none' && sched.routerPollEnabled) {
        await pollRouter(n);
      }
    }
    markStaleOffline();
  } catch (err) {
    console.error('خطأ في المراقبة الدورية:', err.message);
  } finally {
    monitorRunning = false;
  }
}

export function startMonitor() {
  if (timers.length) return;
  timers.push(setTimeout(() => { tick(); }, 1500));
  timers.push(setInterval(() => { tick(); }, 60 * 1000));
  for (const t of timers) t.unref?.();
}

export function stopMonitor() {
  for (const t of timers) clearTimeout(t), clearInterval(t);
  timers = [];
}

export { driverConfig };
