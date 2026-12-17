#!/usr/bin/env node
/**
 * حارس البيت — الوكيل المنزلي (اختياري)
 * يعمل على جهاز داخل نفس شبكة الواي فاي (راسبيري باي أو حاسوب أو هاتف Android عبر Termux)
 * ليجمع بيانات حقيقية لا تستطيع صفحة الويب قراءتها: الأجهزة في الشبكة المحلية (مسح نشط + جدول ARP)،
 * ومسح قنوات الواي فاي، ونظام DNS المستخدم على الجهاز، وقواعد حجب الأطفال.
 *
 * التشغيل:
 *   node home-agent.mjs --server https://your-app.example --token hg_xxx
 * أو عبر متغيرات البيئة:
 *   SERVER_URL=https://your-app.example AGENT_TOKEN=hg_xxx node home-agent.mjs
 * التوكن يُنشأ من التطبيق: إعدادات الحماية ← الوكيل المنزلي ← إنشاء وكيل، ولا يُخزّن في الكود.
 */
import os from 'node:os';
import fs from 'node:fs';
import net from 'node:net';
import dns from 'node:dns/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const exec = promisify(execFile);

/* ---------- قراءة الإعدادات من المعاملات أو متغيرات البيئة ---------- */
function readArg(name) {
  const argv = process.argv.slice(2);
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : undefined;
}

const SERVER = String(readArg('--server') || process.env.SERVER_URL || '').replace(/\/+$/, '');
const TOKEN = String(readArg('--token') || process.env.AGENT_TOKEN || '');
const INTERVAL = Math.max(15, Math.min(600, Number(readArg('--interval') || process.env.INTERVAL_SEC) || 30));
const NAME = readArg('--name') || process.env.AGENT_NAME || os.hostname() || 'وكيل منزلي';
const FAST_POLL = 4; // ثوانٍ: نبضة سريعة حتى يصل طلب «فحص الشبكة الآن» فورًا

if (!SERVER || !TOKEN) {
  console.error('مطلوب: --server و --token (أو متغيرا البيئة SERVER_URL و AGENT_TOKEN).');
  process.exit(1);
}

async function api(pathname, body) {
  const res = await fetch(SERVER + '/api' + pathname, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Agent-Token': TOKEN, Authorization: `Bearer ${TOKEN}` },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} على ${pathname}`);
  return res.json();
}

/* ---------- المسح النشط للشبكة المحلية ---------- */

/** استنتاج عناوين المرشحين من واجهات الشبكة المحلية (أول 254 عنوانًا في كل شبكة /24) */
function candidateIps() {
  const set = new Set();
  const ifaces = os.networkInterfaces();
  for (const list of Object.values(ifaces)) {
    for (const it of list || []) {
      if (it.family !== 'IPv4' || it.internal) continue;
      const parts = it.address.split('.').map(Number);
      if (parts.length !== 4) continue;
      const base = `${parts[0]}.${parts[1]}.${parts[2]}`;
      for (let i = 1; i <= 254; i += 1) {
        const ip = `${base}.${i}`;
        if (ip !== it.address) set.add(ip);
      }
      if (set.size >= 508) break;
    }
  }
  return [...set].slice(0, 508);
}

/** محاولة اتصال TCP قصيرة: أي رد (حتى الرفض) يعني أن الجهاز موجود وتُملأ ذاكرة ARP */
function probeHost(ip) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: ip, port: 80 });
    let done = false;
    const finish = (alive) => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve(alive);
    };
    socket.setTimeout(650, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', (err) => {
      // الرفض الفوري (ECONNREFUSED) يعني أن الجهاز حيّ؛ الأخطاء الشبكية تعني غير موجود
      finish(!['ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH', 'EHOSTDOWN'].includes(err.code));
    });
  });
}

async function sweepSubnet() {
  const ips = candidateIps();
  const alive = new Set();
  const BATCH = 64;
  for (let i = 0; i < ips.length; i += BATCH) {
    const chunk = ips.slice(i, i + BATCH);
    const results = await Promise.all(chunk.map(async (ip) => ({ ip, ok: await probeHost(ip) })));
    for (const r of results) if (r.ok) alive.add(r.ip);
  }
  return alive;
}

function parseArpLine(line) {
  // Linux /proc/net/arp أو arp -a: (192.168.1.5) at aa:bb:.. [ether] on wlan0
  const paren = line.match(/\(([\d.]+)\)\s+at\s+([0-9a-f:]{11,17}|[0-9a-f-]{11,17})/i);
  if (paren) return { ip: paren[1], mac: paren[2].toUpperCase().replace(/-/g, ':') };
  // Windows arp -a: 192.168.1.5   aa-bb-cc-dd-ee-ff   dynamic
  const win = line.trim().match(/^([\d.]+)\s+([0-9a-f]{2}(?:-[0-9a-f]{2}){5}|[0-9a-f]{2}(?::[0-9a-f]{2}){5})\s+/i);
  if (win) return { ip: win[1], mac: win[2].toUpperCase().replace(/-/g, ':') };
  return null;
}

async function readArp() {
  const hosts = new Map(); // mac|ip -> host
  const add = (ip, mac, active = true) => {
    if (!ip) return;
    const m = (mac || '').toUpperCase();
    if (m === '00:00:00:00:00:00') return;
    const key = m || `ip:${ip}`;
    const prev = hosts.get(key);
    if (prev) {
      if (active) prev.active = true;
      if (m && !prev.mac) prev.mac = m;
      return;
    }
    hosts.set(key, { ip, mac: m, hostname: '', active });
  };

  // 1) Linux /proc/net/arp
  try {
    if (fs.existsSync('/proc/net/arp')) {
      const lines = fs.readFileSync('/proc/net/arp', 'utf8').split('\n').slice(1);
      for (const line of lines) {
        const parts = line.trim().split(/\s+/);
        if (parts.length < 4 || !parts[0]) continue;
        add(parts[0], parts[3], parts[2] === '0x2');
      }
    }
  } catch { /* تجاهل */ }

  // 2) ip neigh (Linux / Android Termux)
  try {
    const { stdout } = await exec('ip', ['neigh', 'show'], { timeout: 6000 });
    for (const line of stdout.split('\n')) {
      const m = line.match(/^([\d.]+)\s+dev\s+\S+\s+lladdr\s+([0-9a-f:]{17})\s+(\w+)/i);
      if (m) add(m[1], m[2], /REACHABLE|DELAY|PROBE|PERMANENT/i.test(m[3]));
    }
  } catch { /* لا أداة أو صلاحية */ }

  // 3) arp -a (macOS / Windows)
  try {
    const args = process.platform === 'win32' ? ['-a'] : ['-an'];
    const { stdout } = await exec('arp', args, { timeout: 8000 });
    for (const line of stdout.split('\n')) {
      const hit = parseArpLine(line);
      if (hit) add(hit.ip, hit.mac, true);
    }
  } catch { /* تجاهل */ }

  return [...hosts.values()];
}

/** طلب أسماء الأجهزة (اختياري وبهادئ) عبر DNS العكسي */
async function resolveHostnames(hosts) {
  await Promise.all(hosts.slice(0, 64).map(async (h) => {
    try {
      const n = await Promise.race([
        dns.reverse(h.ip),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 700)),
      ]);
      if (n?.[0]) h.hostname = String(n[0]).slice(0, 100);
    } catch { /* تجاهل */ }
  }));
}

/** مسح نشط كامل: فحص العناوين + قراءة جدول ARP + أسماء الأجهزة */
async function discoverHosts() {
  let alive = new Set();
  try { alive = await sweepSubnet(); } catch { /* تجاهل */ }
  const hosts = await readArp();
  for (const h of hosts) if (alive.has(h.ip)) h.active = true;
  // لو لم يظهر جدول ARP إلا جزءًا من الأجهزة الحية، أضفها بعنوانها
  const seenIps = new Set(hosts.map((h) => h.ip));
  for (const ip of alive) {
    if (!seenIps.has(ip)) hosts.push({ ip, mac: '', hostname: '', active: true });
  }
  await resolveHostnames(hosts);
  return hosts;
}

/* ---------- DNS والبوابة ---------- */
async function readDns() {
  try {
    if (fs.existsSync('/etc/resolv.conf')) {
      const lines = fs.readFileSync('/etc/resolv.conf', 'utf8').split('\n');
      return lines.filter((l) => l.trim().startsWith('nameserver')).map((l) => l.trim().split(/\s+/)[1]).filter(Boolean).slice(0, 6);
    }
  } catch { /* تجاهل */ }
  return [];
}

async function readGateway() {
  try {
    if (process.platform === 'linux') {
      const { stdout } = await exec('ip', ['route', 'show', 'default'], { timeout: 5000 });
      const m = stdout.match(/default via ([\d.]+)/);
      if (m) return m[1];
    } else if (process.platform === 'win32') {
      const { stdout } = await exec('ipconfig', [], { timeout: 5000 });
      const m = stdout.match(/Default Gateway[^:]*:\s*([\d.]+)/i);
      if (m) return m[1];
    }
  } catch { /* تجاهل */ }
  return '';
}

/* ---------- مسح قنوات الواي فاي ---------- */
async function scanWifi() {
  const aps = [];
  try {
    const { stdout } = await exec('iw', ['dev'], { timeout: 5000 });
    const iface = (stdout.match(/Interface\s+(\S+)/) || [])[1];
    if (iface) {
      const { stdout: scanOut } = await exec('iw', ['dev', iface, 'scan'], { timeout: 20000 });
      let cur = null;
      for (const line of scanOut.split('\n')) {
        if (/^\s*BSS\s+([0-9a-f:]{17})/i.test(line)) {
          cur = { bssid: line.match(/([0-9a-f:]{17})/i)[1].toUpperCase(), ssid: '', band: '2.4GHz', channel: 1, rssi: -70 };
          aps.push(cur);
        } else if (cur && /\bSSID:\s*(.+)/.test(line)) cur.ssid = line.split('SSID:')[1].trim().slice(0, 80);
        else if (cur && /DS Parameter set: channel (\d+)/.test(line)) cur.channel = Number(line.match(/channel (\d+)/)[1]);
        else if (cur && /\* freq:\s*(\d+)/.test(line)) { cur.band = Number(line.match(/freq:\s*(\d+)/)[1]) > 2500 ? '5GHz' : '2.4GHz'; }
        else if (cur && /signal:\s*(-?\d+(\.\d+)?)/.test(line)) cur.rssi = Math.round(Number(line.match(/signal:\s*(-?\d+(?:\.\d+)?)/)[1]));
      }
    }
  } catch { /* يحتاج صلاحية root / قدرات الشبكة — غير متاح */ }
  return aps;
}

/* ---------- الحلقة الرئيسية ---------- */
let pollSec = INTERVAL;
let lastScanAt = 0;
let lastRulesAt = 0;
let lastWifiAt = 0;
let lastWifiCount = 0;
let sys = { dnsServers: [], gateway: '', platform: `${os.platform()} ${os.release()}` };
let sysAt = 0;

async function refreshSystem() {
  if (Date.now() - sysAt < 60000) return;
  sysAt = Date.now();
  sys = {
    dnsServers: await readDns(),
    gateway: await readGateway(),
    platform: `${os.platform()} ${os.release()}`,
  };
}

async function fullScan(nowTs) {
  const hosts = await discoverHosts();
  let discoverResult = null;
  if (hosts.length) discoverResult = await api('/agent/discover', { hosts });
  // مسح الواي فاي كل دقيقتين أو عند أول تشغيل (يحتاج صلاحية؛ لا يعطّل الفحص لو فشل)
  if (nowTs - lastWifiAt > 120000) {
    try {
      const aps = await scanWifi();
      lastWifiCount = aps.length;
      if (aps.length) await api('/agent/wifi-scan', { aps });
      lastWifiAt = nowTs;
    } catch { /* تجاهل */ }
  }
  await refreshSystem();
  return { hosts: hosts.length, discoverResult };
}

async function loadRulesIfDue(force = false) {
  if (!force && Date.now() - lastRulesAt < 60000) return;
  lastRulesAt = Date.now();
  try {
    const rules = await api('/agent/filter-rules');
    const outFile = path.join(os.tmpdir(), 'home-guardian-filter-rules.json');
    fs.writeFileSync(outFile, JSON.stringify(rules), { mode: 0o600 });
  } catch { /* تجاهل */ }
}

async function loop() {
  try {
    await refreshSystem();
    const capabilities = ['arp', 'tcp-sweep', ...(lastWifiCount ? ['wifi-scan'] : []), ...(sys.dnsServers.length ? ['dns-config'] : [])];
    const hb = await api('/agent/heartbeat', {
      name: NAME, version: '1.1.0', capabilities,
      system: { ...sys, intervalSec: pollSec, wifiScannedAt: lastWifiCount ? lastWifiAt : undefined },
    });
    if (hb?.pollSec) pollSec = hb.pollSec;
    const due = Date.now() - lastScanAt >= pollSec * 1000;
    if (hb?.requestScan || due) {
      lastScanAt = Date.now();
      const started = Date.now();
      const out = await fullScan(lastScanAt);
      console.log(`[${new Date().toISOString()}] فحص الشبكة: ${out.hosts} جهاز${hb?.requestScan ? ' (بطلب فوري من التطبيق)' : ''} — ${Math.round((Date.now() - started) / 100) / 10} ثانية`);
    }
    await loadRulesIfDue();
  } catch (err) {
    console.error(`[${new Date().toISOString()}] تعذر الاتصال بالخادم: ${err.message}`);
  }
  setTimeout(loop, FAST_POLL * 1000);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  console.log(`وكيل حارس البيت يعمل — الخادم: ${SERVER} — نبضة كل ${FAST_POLL} ثوانٍ — مسح الشبكة كل ${pollSec} ثانية أو عند الطلب`);
  loop();
}

export { candidateIps, parseArpLine, readArg };
