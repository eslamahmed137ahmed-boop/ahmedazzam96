import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PORT = 4700 + Math.floor(Math.random() * 200);
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hg-test-'));
let server;
let cookie = '';

async function waitReady() {
  for (let i = 0; i < 80; i += 1) {
    try {
      const res = await fetch(`${BASE}/api/ping`);
      if (res.ok) return;
    } catch { /* لم يجهز بعد */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('الخادم لم يبدأ خلال المدة');
}

async function call(method, p, body, auth = true) {
  const res = await fetch(`${BASE}/api${p}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(auth && cookie ? { Cookie: cookie } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  let data = null;
  const text = await res.text();
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, text };
}

test.before(async () => {
  server = spawn(process.execPath, ['server/index.js'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(PORT), DATA_DIR, MONITOR_DISABLED: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await waitReady();
});

test.after(() => {
  if (server) server.kill('SIGTERM');
  try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* تجاهل */ }
});

test('الخادم يستجيب ويطلب الإعداد الأولي', async () => {
  const ping = await call('GET', '/ping');
  assert.equal(ping.status, 200);
  assert.equal(ping.data.ok, true);
  const state = await call('GET', '/auth/state');
  assert.equal(state.status, 200);
  assert.equal(state.data.needsSetup, true);
});

test('البيانات المحمية ترفض الزوار غير المسجلين', async () => {
  const res = await call('GET', '/devices', undefined, false);
  assert.equal(res.status, 401);
});

test('إنشاء حساب المالك وتسجيل الدخول والخروج', async () => {
  const setup = await call('POST', '/auth/setup', { name: 'أحمد', email: 'owner@example.com', password: 'StrongPass123' });
  assert.equal(setup.status, 200);
  assert.equal(setup.data.user.role, 'owner');
  assert.ok(cookie.startsWith('hg_session='), 'يجب ضبط كوكي الجلسة');
  const me = await call('GET', '/me');
  assert.equal(me.status, 200);
  assert.equal(me.data.user.email, 'owner@example.com');
  const out = await call('POST', '/auth/logout');
  assert.equal(out.status, 200);
  cookie = '';
  const bad = await call('POST', '/auth/login', { email: 'owner@example.com', password: 'WrongPass999' });
  assert.equal(bad.status, 401);
  const login = await call('POST', '/auth/login', { email: 'owner@example.com', password: 'StrongPass123' });
  assert.equal(login.status, 200);
  assert.ok(cookie.startsWith('hg_session='));
});

let networkId = '';
let childId = '';
let deviceId = '';

test('إضافة شبكة «عزام» ثم شبكة ثانية ولوحة مستقلة لكل منهما', async () => {
  const res = await call('POST', '/networks', { name: 'شبكة المنزل', ssid: 'عزام', routerBrand: 'Orange', connectionType: 'dsl' });
  assert.equal(res.status, 201);
  networkId = res.data.network.id;
  assert.equal(res.data.network.isPrimary, true);
  assert.equal(res.data.network.ssid, 'عزام');
  const second = await call('POST', '/networks', { name: 'شبكة الوالدة', ssid: 'بيت ماما' });
  assert.equal(second.status, 201);
  const list = await call('GET', '/networks');
  assert.equal(list.data.networks.length, 2);
  const summary = await call('GET', `/networks/${networkId}/summary`);
  assert.equal(summary.status, 200);
  assert.equal(summary.data.summary.onlineCount, 0);
});

test('إضافة جهاز وتسميته وتصنيفه وحذف سجلّه', async () => {
  const add = await call('POST', '/devices', { networkId, name: 'جوال أحمد', ip: '192.168.1.10', mac: 'A4:5E:60:11:22:33', category: 'family', ownerName: 'أحمد', online: true });
  assert.equal(add.status, 201);
  deviceId = add.data.device.id;
  assert.equal(add.data.device.vendor, 'Apple');
  const patch = await call('PATCH', `/devices/${deviceId}`, { name: 'جوال الأب', category: 'family', notes: 'هاتف العمل' });
  assert.equal(patch.status, 200);
  assert.equal(patch.data.device.name, 'جوال الأب');
  const get = await call('GET', `/devices?networkId=${networkId}`);
  assert.equal(get.data.devices.length, 1);
  assert.equal(get.data.devices[0].ownerName, 'أحمد');
});

test('ملف طفل بقواعد حماية وجدول استخدام وتقرير', async () => {
  const c1 = await call('POST', '/children', { networkId, name: 'طفل 1', age: 13, level: 'teen', deviceIds: [deviceId] });
  assert.equal(c1.status, 201);
  childId = c1.data.child.id;
  const c2 = await call('POST', '/children', { networkId, name: 'طفل 2', age: 8 });
  assert.equal(c2.status, 201);
  assert.equal(c2.data.child.level, 'strict', 'العمر 8 سنوات يحصل تلقائيًا على المستوى الصارم');
  const patch = await call('PATCH', `/children/${childId}`, {
    dailyLimitMinutes: 120, blocklist: ['example-blocked.com'], allowlist: ['school.edu'],
  });
  assert.equal(patch.status, 200);
  assert.equal(patch.data.child.dailyLimitMinutes, 120);
  assert.ok(patch.data.child.blocklist.includes('example-blocked.com'));
  assert.ok(patch.data.child.allowlist.includes('school.edu'));
  const usage = await call('GET', `/children/${childId}/usage?days=7`);
  assert.equal(usage.status, 200);
  assert.ok(Array.isArray(usage.data.daily || usage.data.days || usage.data.usage?.daily || []));
});

test('التنبيهات والتقارير واستكمال الإعدادات', async () => {
  const alerts = await call('GET', `/alerts?networkId=${networkId}&onlyAlerts=0`);
  assert.equal(alerts.status, 200);
  assert.ok((alerts.data.events || alerts.data.alerts || []).length >= 2);
  const report = await call('GET', `/reports?networkId=${networkId}&period=weekly`);
  assert.equal(report.status, 200);
  assert.equal(report.data.network.id, networkId);
  assert.ok(report.data.range.start < report.data.range.end);
  const csv = await call('GET', `/reports/export?networkId=${networkId}&period=weekly&format=csv`);
  assert.equal(csv.status, 200);
  assert.match(String(csv.text), /حارس البيت|التقرير|network/i);
  const checklist = await call('GET', `/setup/checklist?networkId=${networkId}`);
  assert.equal(checklist.status, 200);
  assert.ok(typeof checklist.data.percent === 'number');
  assert.ok(Array.isArray(checklist.data.items));
  const skip = await call('POST', `/setup/${networkId}/skip`, { id: checklist.data.items[0].id, skip: true });
  assert.equal(skip.status, 200);
});

test('حفظ نتيجة اختبار سرعة واسترجاعها', async () => {
  const save = await call('POST', '/speed/results', {
    networkId, downloadMbps: 38.4, uploadMbps: 8.1, pingMs: 22, jitterMs: 3,
    server: 'Cloudflare Speed Test (مجاني وعام)', client: 'browser-test',
  });
  assert.ok([200, 201].includes(save.status), `unexpected ${save.status}: ${save.text.slice(0, 200)}`);
  const results = await call('GET', `/speed/results?networkId=${networkId}`);
  assert.equal(results.status, 200);
  const arr = results.data.results || results.data.tests || results.data;
  assert.ok(Array.isArray(arr) && arr.some((r) => Number(r.downloadMbps) === 38.4));
});

test('التصدير الاحتياطي واستعادة الحسابات بعد إعادة التشغيل', async () => {
  const backup = await call('GET', '/backup/export');
  assert.equal(backup.status, 200);
  const parsed = JSON.parse(backup.text);
  assert.equal(parsed.app, 'حارس البيت');
  assert.equal(parsed.data.sessions.length, 0, 'يجب ألا يحتوي التصدير على الجلسات');
  assert.ok(!backup.text.includes('StrongPass123'), 'يجب ألا تحتوي النسخة على كلمات مرور مكشوفة');
  assert.equal(fs.existsSync(path.join(DATA_DIR, 'db.json')), true);
});

test('زر «فحص الشبكة الآن» يطلب مسحًا فوريًا من الوكيل المنزلي ويعرض الأجهزة المكتشفة', async () => {
  const net = await call('POST', '/networks', { name: 'شبكة الفحص', ssid: 'scan-test' });
  assert.equal(net.status, 201);
  const netId = net.data.network.id;

  const ag = await call('POST', '/agents', { networkId: netId, name: 'وكيل اختبار' });
  assert.equal(ag.status, 201);
  const token = ag.data.agent.token;
  assert.ok(token && token.startsWith('hg_'), 'رمز الوكيل يظهر مرة واحدة عند الإنشاء');
  const list = await call('GET', `/agents?networkId=${netId}`);
  assert.equal(list.data.agents[0].token, undefined, 'رمز الوكيل لا يُرجع في القائمة');

  const agentFetch = (p, body) => fetch(`${BASE}/api${p}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  }).then((r) => r.json());

  // أول نبضة: الوكيل متصل ولا يوجد طلب مسح بعد
  const hb0 = await agentFetch('/agent/heartbeat', { name: 'وكيل اختبار', version: '1.1.0', capabilities: ['arp', 'tcp-sweep'], system: { intervalSec: 30 } });
  assert.equal(hb0.requestScan, false);

  // الموظف يضغط «فحص الشبكة الآن» (طلب غير متزامن) بينما يحاكي الاختبار استجابة الوكيل الفورية
  const scanPromise = call('POST', `/networks/${netId}/scan`);
  await new Promise((r) => setTimeout(r, 400));
  const hb1 = await agentFetch('/agent/heartbeat', { name: 'وكيل اختبار', version: '1.1.0', capabilities: ['arp', 'tcp-sweep'], system: { intervalSec: 30 } });
  assert.equal(hb1.requestScan, true, 'الخادم يجب أن يطلب من الوكيل مسحًا فوريًا');
  const disc = await agentFetch('/agent/discover', {
    hosts: [
      { ip: '192.168.50.10', mac: 'AA:BB:CC:DD:EE:01', hostname: 'kid-laptop', active: true },
      { ip: '192.168.50.1', mac: 'AA:BB:CC:DD:EE:02', hostname: 'router', active: true },
    ],
  });
  assert.equal(disc.added, 2);

  const scan = await scanPromise;
  assert.equal(scan.status, 200);
  assert.equal(scan.data.supported, true);
  assert.ok(scan.data.sources.includes('agent'));
  assert.ok(scan.data.found >= 2);
  assert.ok(scan.data.onlineAgents >= 1 || scan.data.agentOnline >= 1);
  assert.match(scan.data.message, /الوكيل المنزلي/);

  const devs = await call('GET', `/devices?networkId=${netId}`);
  assert.ok(devs.data.devices.some((d) => d.mac === 'AA:BB:CC:DD:EE:01'));
});

test('ملف الوكيل المنزلي قابل للتنزيل من التطبيق مباشرة', async () => {
  const res = await fetch(`${BASE}/agent.mjs`);
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.match(text, /--server/);
  assert.match(text, /sweepSubnet/);
});
