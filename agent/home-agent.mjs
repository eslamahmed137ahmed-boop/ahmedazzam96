#!/usr/bin/env node
/**
 * حارس البيت — الوكيل المنزلي (اختياري)
 * يعمل على جهاز داخل نفس شبكة الواي فاي (راسبيري باي أو حاسوب أو هاتف Android عبر Termux)
 * ليجمع بيانات حقيقية لا تستطيع صفحة الويب قراءتها: الأجهزة في الشبكة المحلية، ومسح قنوات الواي فاي،
 * ونظام DNS المستخدم على الجهاز، وقواعد حجب الأطفال (لتفعيلها محليًا عبر DNS محلي/راوتر).
 *
 * التشغيل:  SERVER_URL=https://your-app.example AGENT_TOKEN=hg_xxx node agent/home-agent.mjs
 * التوكن يُنشأ من التطبيق: إعدادات الحماية ← الوكيل المنزلي ← إنشاء وكيل، ولا يُخزّن في الكود.
 */
import os from 'node:os';
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const SERVER = (process.env.SERVER_URL || '').replace(/\/+$/, '');
const TOKEN = process.env.AGENT_TOKEN || '';
const INTERVAL = Math.max(5, Math.min(600, Number(process.env.INTERVAL_SEC) || 30));
const NAME = process.env.AGENT_NAME || os.hostname() || 'وكيل منزلي';

if (!SERVER || !TOKEN) {
  console.error('مطلوب متغيرا البيئة: SERVER_URL و AGENT_TOKEN (لا تضع التوكن داخل الكود).');
  process.exit(1);
}

async function api(path, body) {
  const res = await fetch(SERVER + '/api' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Agent-Token': TOKEN },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} على ${path}`);
  return res.json();
}

/** قراءة جدول ARP المحلي (Linux /proc/net/arp مع fallback إلى arp -a) */
async function readArp() {
  const hosts = [];
  try {
    if (process.platform === 'linux' && fs.existsSync('/proc/net/arp')) {
      const lines = fs.readFileSync('/proc/net/arp', 'utf8').split('\n').slice(1);
      for (const line of lines) {
        const parts = line.trim().split(/\s+/);
        if (parts.length < 6 || !parts[0] || parts[3] === '00:00:00:00:00:00') continue;
        hosts.push({ ip: parts[0], mac: parts[3].toUpperCase(), active: parts[2] === '0x2', hostname: '' });
      }
    } else {
      const { stdout } = await exec('arp', ['-an'], { timeout: 8000 });
      for (const line of stdout.split('\n')) {
        const m = line.match(/\(([\d.]+)\)\s+at\s+([0-9a-f:]{11,17})/i);
        if (m) hosts.push({ ip: m[1], mac: m[2].toUpperCase(), active: true, hostname: '' });
      }
    }
  } catch { /* لا صلاحية أو أداة مفقودة */ }
  // محاولة استنتاج أسماء الأجهزة عبر DNS العكسي (اختياري وبهادئ)
  await Promise.all(hosts.slice(0, 40).map(async (h) => {
    try {
      const dns = await import('node:dns/promises');
      const n = await dns.reverse(h.ip);
      if (n?.[0]) h.hostname = n[0].slice(0, 100);
    } catch { /* تجاهل */ }
  }));
  return hosts;
}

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
    }
  } catch { /* تجاهل */ }
  return '';
}

/** مسح قنوات الواي فاي 2.4GHz/5GHz عبر iw أو nmcli إذا كانت متاحة (Linux) */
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

let pollSec = INTERVAL;
let lastRules = 0;

async function tick() {
  const hosts = await readArp();
  if (hosts.length) await api('/agent/discover', { hosts });
  const aps = await scanWifi();
  if (aps.length) await api('/agent/wifi-scan', { aps });
  const system = { dnsServers: await readDns(), gateway: await readGateway(), platform: `${os.platform()} ${os.release()}`, intervalSec: pollSec, wifiScannedAt: aps.length ? Date.now() : undefined };
  const capabilities = ['arp', ...(aps.length ? ['wifi-scan'] : []), ...(system.dnsServers.length ? ['dns-config'] : [])];
  const res = await api('/agent/heartbeat', { name: NAME, version: '1.0.0', capabilities, system });
  if (res?.pollSec) pollSec = res.pollSec;
  if (Date.now() - lastRules > 60000) {
    lastRules = Date.now();
    const rules = await api('/agent/filter-rules');
    const outFile = path.join(os.tmpdir(), 'home-guardian-filter-rules.json');
    fs.writeFileSync(outFile, JSON.stringify(rules), { mode: 0o600 });
    console.log(`[${new Date().toISOString()}] أجهزة: ${hosts.length} — شبكات: ${aps.length} — حُفظت قواعد الفلترة في ${outFile}`);
  } else {
    console.log(`[${new Date().toISOString()}] أجهزة: ${hosts.length} — شبكات: ${aps.length}`);
  }
}

async function loop() {
  try { await tick(); } catch (err) { console.error('فشل الدورة:', err.message); }
  setTimeout(loop, pollSec * 1000);
}
console.log(`وكيل حارس البيت يعمل — الخادم: ${SERVER} — كل ${pollSec} ثانية`);
loop();
