export async function req(path, { method = 'GET', body } = {}) {
  const res = await fetch('/api' + path, {
    method,
    credentials: 'same-origin',
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const err = new Error((data && data.error) || `فشل الطلب (رمز ${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

export function qs(params) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params || {})) {
    if (v !== undefined && v !== null && v !== '' && v !== false) p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}

/* ====== قياس السرعة الحقيقي من المتصفح ====== */
const CF = {
  name: 'Cloudflare Speed Test (مجاني وعام)',
  down: (bytes) => `https://speed.cloudflare.com/__down?bytes=${bytes}`,
  up: 'https://speed.cloudflare.com/__up',
  ping: 'https://speed.cloudflare.com/__down?bytes=0',
};

async function timedFetch(url, opts, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...opts, cache: 'no-store', signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function readBodyLen(res) {
  if (!res.body || !res.body.getReader) {
    const buf = await res.arrayBuffer();
    return buf.byteLength;
  }
  const reader = res.body.getReader();
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
  }
  return total;
}

function randomBytes(n) {
  const buf = new Uint8Array(n);
  crypto.getRandomValues(buf.subarray(0, Math.min(n, 65536)));
  for (let i = 65536; i < n; i += 65536) {
    buf.set(buf.subarray(0, Math.min(65536, n - i)), i);
  }
  return buf;
}

/**
 * يقيس السرعة فعليًا من المتصفح عبر Cloudflare المجاني، وإن فشل (حجب/CORS)
 * يستخدم خادم التطبيق نفسه عبر /api/speed/raw (يقيس اتصال الخادم بالإنترنت).
 * يعيد { downloadMbps, uploadMbps, pingMs, jitterMs, server, bytesDown, bytesUp, mode }
 */
export async function runBrowserSpeedTest(onProgress = () => {}) {
  const round1 = (n) => Math.round(n * 10) / 10;
  let mode = 'cloudflare';
  let server = CF.name;

  onProgress({ stage: 'ping', text: 'جارٍ قياس زمن الاستجابة…' });
  const pings = [];
  let usedLocal = false;
  for (let i = 0; i < 4; i++) {
    const t0 = performance.now();
    try {
      if (!usedLocal) {
        const res = await timedFetch(CF.ping, {}, 8000);
        await res.arrayBuffer();
      } else {
        const res = await timedFetch('/api/ping', {}, 4000);
        await res.json();
      }
      pings.push(performance.now() - t0);
    } catch {
      if (!usedLocal) {
        usedLocal = true;
        mode = 'server-relay';
        server = 'خادم حارس البيت (قياس عبر الخادم)';
        i -= 1;
        continue;
      }
      throw new Error('تعذر قياس زمن الاستجابة: لا يوجد اتصال بالإنترنت');
    }
  }
  const pingMin = Math.min(...pings);
  const avg = pings.reduce((a, b) => a + b, 0) / pings.length;
  const jitter = Math.sqrt(pings.reduce((a, b) => a + (b - avg) ** 2, 0) / pings.length) * 100;
  const pingMs = round1(mode === 'server-relay' ? avg : pingMin);
  const jitterMs = round1(jitter);

  onProgress({ stage: 'download', text: 'جارٍ قياس سرعة التنزيل (حتى 10 ميجابايت)…' });
  const downBytes = mode === 'cloudflare' ? 10_000_000 : 8_000_000;
  const downUrl = mode === 'cloudflare' ? CF.down(downBytes) : `/api/speed/raw/download?bytes=${downBytes}`;
  const tDown = performance.now();
  let received = 0;
  try {
    const res = await timedFetch(downUrl, {}, 30000);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    received = await readBodyLen(res);
  } catch (err) {
    if (mode === 'cloudflare') {
      mode = 'server-relay';
      server = 'خادم حارس البيت (قياس عبر الخادم)';
      const t2 = performance.now();
      const res2 = await timedFetch(`/api/speed/raw/download?bytes=${downBytes}`, {}, 30000);
      received = await readBodyLen(res2);
      const secs = (performance.now() - t2) / 1000;
      const downloadMbps = secs > 0 ? round1((received * 8) / (secs * 1e6)) : 0;
      return await finishUpload({ downloadMbps, received, pingMs, jitterMs, server, mode });
    }
    throw err;
  }
  const downSecs = Math.max(0.001, (performance.now() - tDown) / 1000);
  const downloadMbps = round1((received * 8) / (downSecs * 1e6));

  async function finishUpload({ downloadMbps, received, pingMs, jitterMs, server, mode }) {
    onProgress({ stage: 'upload', text: 'جارٍ قياس سرعة الرفع (حتى 3 ميجابايت)…' });
    const upBytes = 3_000_000;
    const payload = randomBytes(upBytes);
    const tUp = performance.now();
    let uploaded = 0;
    try {
      if (mode === 'cloudflare') {
        const res = await timedFetch(CF.up, { method: 'POST', body: payload, headers: { 'content-type': 'application/octet-stream' } }, 30000);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        await res.arrayBuffer();
        uploaded = upBytes;
      } else {
        const res = await timedFetch('/api/speed/raw/upload', { method: 'POST', body: payload, headers: { 'content-type': 'application/octet-stream' } }, 30000);
        const data = await res.json();
        uploaded = data.bytes || 0;
      }
    } catch {
      if (mode === 'cloudflare') {
        mode = 'server-relay';
        server = 'خادم حارس البيت (قياس عبر الخادم)';
        const res = await timedFetch('/api/speed/raw/upload', { method: 'POST', body: payload, headers: { 'content-type': 'application/octet-stream' } }, 30000);
        const data = await res.json();
        uploaded = data.bytes || 0;
      } else {
        throw new Error('تعذر قياس سرعة الرفع');
      }
    }
    const upSecs = Math.max(0.001, (performance.now() - tUp) / 1000);
    const uploadMbps = round1((uploaded * 8) / (upSecs * 1e6));
    return { downloadMbps, uploadMbps, pingMs, jitterMs, server, mode, bytesDown: received, bytesUp: uploaded };
  }

  return finishUpload({ downloadMbps, received, pingMs, jitterMs, server, mode });
}

/* ====== أدوات عرض ====== */
const AR = 'ar-EG';
export function fmtTime(ts) {
  if (!ts) return '—';
  try {
    return new Date(ts).toLocaleTimeString(AR, { hour: '2-digit', minute: '2-digit', hour12: true });
  } catch {
    return '—';
  }
}
export function fmtDate(ts) {
  if (!ts) return '—';
  try {
    return new Date(ts).toLocaleDateString(AR, { day: 'numeric', month: 'short', year: 'numeric' });
  } catch {
    return '—';
  }
}
export function fmtDateTime(ts) {
  if (!ts) return '—';
  return `${fmtDate(ts)} — ${fmtTime(ts)}`;
}
export function fmtAgo(ts) {
  if (!ts) return '—';
  const diff = Math.max(0, Date.now() - ts);
  const m = Math.floor(diff / 60000);
  if (m < 1) return 'الآن';
  if (m < 60) return `منذ ${m} دقيقة`;
  const h = Math.floor(m / 60);
  if (h < 24) return `منذ ${h} ساعة`;
  const d = Math.floor(h / 24);
  return `منذ ${d} يوم`;
}
export function fmtMinutes(mins) {
  const m = Math.round(Number(mins) || 0);
  if (m < 60) return `${m} دقيقة`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} ساعة و${r} دقيقة` : `${h} ساعة`;
}
export function num(n, digits = 0) {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return '—';
  return Number(n).toFixed(digits);
}
