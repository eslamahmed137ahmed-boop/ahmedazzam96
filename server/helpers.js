import { uid, now, save } from './store.js';

/* مصنّعو الأجهزة الشائعون حسب بادئة عنوان MAC (قائمة مختصرة محلية بدون خدمة خارجية) */
const OUI = {
  'A4:5E:60': 'Apple', '3C:22:FB': 'Apple', 'F0:18:98': 'Apple', 'BC:D0:74': 'Apple', 'A8:96:8A': 'Apple',
  'DC:A6:32': 'Raspberry Pi', 'B8:27:EB': 'Raspberry Pi', 'E4:5F:01': 'Raspberry Pi',
  '44:65:0D': 'Amazon', '74:75:48': 'Amazon', 'F0:81:73': 'Amazon', '68:54:FD': 'Amazon',
  '8C:DE:52': 'Samsung', 'A0:82:1F': 'Samsung', '5C:0A:5B': 'Samsung', '34:23:BA': 'Samsung',
  'F8:95:C7': 'Xiaomi', '64:CC:2E': 'Xiaomi', '78:02:F8': 'Xiaomi', '34:CE:00': 'Xiaomi', '50:8F:4C': 'Xiaomi',
  'F4:8C:50': 'Intel', '9C:B6:D0': 'Intel', '3C:F0:11': 'Intel',
  '00:1A:79': 'Huawei', 'F4:9F:F3': 'Huawei', '70:72:3C': 'Huawei', '24:69:68': 'Huawei',
  '30:5F:77': 'OnePlus', '94:65:2D': 'OnePlus', '64:A2:F9': 'OnePlus',
  'E8:50:8B': 'Xiaomi/Redmi', '60:AB:D2': 'Xiaomi/Redmi', 'F2:45:9C': 'OPPO', 'C0:EE:FB': 'Realme',
  'F0:AF:06': 'Sony', 'FC:0F:E6': 'Sony', 'A0:AB:1B': 'LG', 'C4:36:6C': 'LG', '88:36:6C': 'LG',
  '00:1E:58': 'Dell', '14:18:77': 'Dell', 'F8:63:3F': 'Dell', 'AC:7B:A1': 'HP', '3C:52:82': 'HP',
  '94:57:A5': 'HP', '00:26:B9': 'Dell', 'B0:BE:76': 'TP-Link', '50:C7:BF': 'TP-Link', 'F4:F2:6D': 'TP-Link',
  'AC:84:C6': 'TP-Link', 'D8:0D:17': 'TP-Link', 'C0:25:E9': 'TP-Link', '28:EE:52': 'TP-Link',
  '60:38:E0': 'Belkin', '94:10:3E': 'Belkin', '00:24:B2': 'Netgear', '2C:30:33': 'Netgear',
  'A0:40:A0': 'Netgear', 'B0:B9:8A': 'Netgear', '00:0C:29': 'VMware', '00:50:56': 'VMware',
  '00:15:5D': 'Microsoft (Hyper-V)', '00:03:FF': 'Microsoft', '28:18:78': 'Microsoft', '7C:1E:52': 'Microsoft',
  '64:BC:0C': 'LG Electronics', 'DC:2C:6E': 'Routerboard', 'E4:8D:8C': 'Routerboard',
  '00:1B:2F': 'Netgear', 'D4:6E:0E': 'TP-Link', 'C4:E9:84': 'TP-Link', '10:27:F5': 'TP-Link',
  'A4:2B:B0': 'TP-Link', 'F4:EC:38': 'TP-Link', '34:AB:37': 'Apple', '78:7B:8A': 'Apple',
  '20:0C:C8': 'Netgear', '0C:47:C9': 'HP', '98:83:89': 'Samsung', '8C:77:12': 'Samsung',
  '50:01:BB': 'Samsung', '04:5F:A7': 'Xiaomi', '9C:99:A0': 'Xiaomi', 'F8:87:F1': 'Apple',
};

export function vendorFromMac(mac) {
  const prefix = String(mac || '').toUpperCase().slice(0, 8);
  return OUI[prefix] || '';
}

export function guessTypeFromHostname(name = '', vendor = '', mac = '') {
  const n = String(name).toLowerCase();
  if (/iphone|ipad|ipod/.test(n)) return 'هاتف/جهاز أبل';
  if (/android|galaxy|redmi|mi-|poco|oppo|realme|vivo|huawei/.test(n)) return 'هاتف أندرويد';
  if (/tv|chromecast|shield|appletv|smart-tv|roku/.test(n)) return 'تلفاز ذكي';
  if (/printer|hp-|canon|epson|brother/.test(n)) return 'طابعة';
  if (/laptop|desktop|pc|win-|macbook|thinkpad/.test(n)) return 'حاسوب';
  if (/router|gateway|extender|repeater|ap/.test(n)) return 'جهاز شبكة';
  if (/camera|cam|doorbell/.test(n)) return 'كاميرا';
  if (/ps4|ps5|playstation|xbox|switch/.test(n)) return 'جهاز ألعاب';
  if (/alexa|echo|google-home|homepod/.test(n)) return 'مساعد منزلي';
  if (/raspberry|pi/.test(n)) return 'حاسوب صغير';
  if (/Apple/.test(vendor)) return 'جهاز أبل';
  if (/Samsung|Xiaomi|Huawei|OPPO|Realme|OnePlus/.test(vendor)) return 'هاتف أو جهاز ذكي';
  if (/TP-Link|Netgear/.test(vendor)) return 'جهاز شبكة';
  if (mac && /^02:|^06:|^0A:|^0E:/.test(String(mac).toUpperCase())) return 'عنوان عشوائي (هاتف حديث)';
  return 'جهاز غير معروف';
}

export const ALERT_TYPES = new Set([
  'new_device',
  'unknown_device',
  'blocked_site',
  'internet_down',
  'blocked_attempt',
  'low_speed',
  'usage_limit',
  'filter_stopped',
  'router_new_host',
]);

export function addEvent(db, { networkId, type, title, detail = '', severity = 'info', deviceId = null, alert = null, isDemo = false, ts = now() }) {
  const ev = {
    id: uid('e_'),
    ts,
    networkId,
    type,
    title,
    detail,
    severity,
    deviceId,
    alert: alert === null ? ALERT_TYPES.has(type) : alert,
    read: false,
    isDemo,
  };
  db.events.push(ev);
  if (db.events.length > 3000) db.events.splice(0, db.events.length - 3000);
  save();
  return ev;
}

export function normalizeMac(mac) {
  if (!mac) return '';
  const hex = String(mac).toUpperCase().replace(/[^0-9A-F]/g, '');
  if (hex.length !== 12) return String(mac).toUpperCase();
  return hex.match(/.{2}/g).join(':');
}

export function networkDevices(db, networkId) {
  return db.devices.filter((d) => d.networkId === networkId);
}

/** دمج قائمة أجهزة مكتشفة (من الراوتر أو الوكيل أو إدخال يدوي) مع سجل الأجهزة */
export function mergeDiscovered(db, networkId, hosts, source) {
  const added = [];
  const updated = [];
  const t = now();
  for (const h of hosts) {
    const mac = normalizeMac(h.mac || '');
    const ip = String(h.ip || '').trim();
    if (!mac && !ip) continue;
    if (h.isDemo) {
      // بيانات اختبار: تُحفظ منفصلة بوسم clear
    }
    let device = db.devices.find((d) => d.networkId === networkId && ((mac && d.mac === mac) || (!mac && d.ip === ip)));
    if (!device) {
      const vendor = h.vendor || vendorFromMac(mac);
      device = {
        id: uid('d_'),
        networkId,
        mac,
        ip,
        name: h.hostname || '',
        hostname: h.hostname || '',
        vendor,
        type: h.type || guessTypeFromHostname(h.hostname || '', vendor, mac),
        category: 'other',
        known: false,
        ownerNote: '',
        notes: '',
        childId: null,
        ownerName: '',
        firstSeen: t,
        lastSeen: t,
        online: h.active !== false,
        blocked: false,
        source: source || 'manual',
        isDemo: !!h.isDemo,
        createdAt: t,
      };
      db.devices.push(device);
      added.push(device);
      addEvent(db, {
        networkId,
        type: device.known ? 'new_device' : 'unknown_device',
        title: device.name ? `جهاز جديد ظهر على الشبكة: ${device.name}` : 'جهاز غير معروف ظهر على الشبكة',
        detail: `العنوان ${ip || 'غير متوفر'}${mac ? ' - ' + mac : ''}${vendor ? ' - ' + vendor : ''} — راجعه وسمِّه إن كان جهازًا معروفًا`,
        severity: device.known ? 'info' : 'warning',
        deviceId: device.id,
        isDemo: device.isDemo,
      });
    } else {
      const wasOnline = device.online;
      if (ip) device.ip = ip;
      if (mac) device.mac = mac;
      if (h.hostname && !device.name) device.name = h.hostname;
      if (h.hostname) device.hostname = h.hostname;
      if (!device.vendor && mac) device.vendor = vendorFromMac(mac);
      if (!device.type || device.type === 'جهاز غير معروف') device.type = guessTypeFromHostname(device.hostname || device.name, device.vendor, device.mac);
      device.lastSeen = t;
      device.online = h.active !== false;
      device.source = source || device.source;
      updated.push(device);
      if (!wasOnline && device.online) {
        addEvent(db, { networkId, type: 'device_online', title: `عاد الجهاز للاتصال: ${device.name || device.ip || device.mac}`, detail: device.ip || '', severity: 'info', deviceId: device.id, isDemo: device.isDemo });
      } else if (wasOnline && !device.online) {
        addEvent(db, { networkId, type: 'device_offline', title: `غادر الجهاز الشبكة: ${device.name || device.ip || device.mac}`, detail: device.ip || '', severity: 'info', deviceId: device.id, isDemo: device.isDemo });
      }
    }
  }
  save();
  return { added, updated };
}

export function settingsFor(db, networkId) {
  if (!db.settings.networks[networkId]) {
    db.settings.networks[networkId] = {
      lowSpeedMbps: 5,
      skipSetup: {},
    };
  }
  return db.settings.networks[networkId];
}

export function networkSummary(db, network) {
  const devices = networkDevices(db, network.id).filter((d) => !d.isDemo);
  const children = db.children.filter((c) => c.networkId === network.id);
  const online = devices.filter((d) => d.online);
  const known = devices.filter((d) => d.known);
  const unknown = devices.filter((d) => !d.known);
  const tests = db.speedTests.filter((s) => s.networkId === network.id && !s.isDemo).sort((a, b) => b.ts - a.ts);
  const latest = tests[0] || null;
  const agents = db.agents.filter((a) => a.networkId === network.id);
  const activeAgent = agents.find((a) => a.lastSeen && now() - a.lastSeen < 5 * 60 * 1000);
  const routerCache = db.routerCache[network.id] || {};
  const integration = network.integration || { type: 'none' };
  const routerSupported = integration.type !== 'none';
  const internetOnline = db.meta.internetOnline;

  const filteringActive = children.some((c) => c.filteringEnabled) && (activeAgent ? activeAgent.capabilities?.includes('dnsFilter') : (routerCache.integration?.capabilities?.blockDevice ? true : false));

  const features = [
    {
      id: 'network',
      label: 'إعداد الشبكة',
      status: network.routerBrand && network.adminUrl ? 'ok' : 'needs_setup',
      detail: network.routerBrand && network.adminUrl ? 'بيانات الشبكة والراوتر مسجلة' : 'أكمل اسم الراوتر وعنوان صفحة الإدارة',
    },
    {
      id: 'internet',
      label: 'مراقبة الإنترنت',
      status: internetOnline === null ? 'needs_setup' : internetOnline ? 'ok' : 'error',
      detail: internetOnline === null ? 'لم يتم الفحص بعد' : internetOnline ? 'الاتصال بالإنترنت يعمل' : 'انقطاع في الاتصال بالإنترنت',
    },
    {
      id: 'discovery',
      label: 'اكتشاف الأجهزة',
      status: routerSupported || activeAgent ? 'ok' : 'needs_setup',
      detail: routerSupported ? 'متصل عبر وحدة الراوتر' : activeAgent ? 'متصل عبر الوكيل المنزلي' : 'شغّل الوكيل المنزلي أو اربط راوترًا يدعم TR-064 لاكتشاف الأجهزة فعليًا',
    },
    {
      id: 'blocking',
      label: 'حظر الأجهزة من الراوتر',
      status: routerCache.integration?.capabilities?.blockDevice ? 'ok' : 'unsupported',
      detail: 'الحظر من الراوتر يحتاج وحدة تكامل تدعمه؛ لا نعرض زرًا وهميًا',
    },
    {
      id: 'child',
      label: 'حماية الأطفال',
      status: children.length === 0 ? 'needs_setup' : filteringActive ? 'ok' : 'needs_setup',
      detail: children.length === 0 ? 'أضف ملفًا لطفلك واربط جهازه' : filteringActive ? 'الفلترة تعمل عبر الوكيل/الراوتر' : 'الملفات جاهزة لكن الفلترة تحتاج تشغيل الوكيل المنزلي (فلترة DNS)',
    },
    {
      id: 'speed',
      label: 'قياس السرعة',
      status: 'ok',
      detail: latest ? `آخر اختبار ${new Date(latest.ts).toLocaleString('ar-EG')}` : 'لم يُجرَ اختبار بعد',
    },
  ];

  return {
    id: network.id,
    name: network.name,
    ssid: network.ssid,
    routerBrand: network.routerBrand,
    routerModel: network.routerModel || 'غير معروف',
    isPrimary: network.isPrimary,
    deviceCount: devices.length,
    onlineCount: online.length,
    knownCount: known.length,
    unknownCount: unknown.length,
    childrenCount: children.length,
    latestSpeed: latest,
    lastEvent: db.events.filter((e) => e.networkId === network.id && !e.isDemo).sort((a, b) => b.ts - a.ts)[0] || null,
    unreadAlerts: db.events.filter((e) => e.networkId === network.id && e.alert && !e.read && !e.isDemo).length,
    agent: activeAgent ? { id: activeAgent.id, name: activeAgent.name, lastSeen: activeAgent.lastSeen, capabilities: activeAgent.capabilities || [] } : null,
    router: routerCache.integration || null,
    internetOnline,
    features,
    today: todaySummary(db, network.id),
  };
}

export function startOfDay(ts = now(), daysBack = 0) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - daysBack);
  return d.getTime();
}

export function todaySummary(db, networkId) {
  const from = startOfDay();
  const to = from + 24 * 3600 * 1000;
  const events = db.events.filter((e) => e.networkId === networkId && !e.isDemo && e.ts >= from && e.ts < to);
  const visits = db.visits.filter((v) => v.networkId === networkId && !v.isDemo && v.ts >= from && v.ts < to);
  const tests = db.speedTests.filter((s) => s.networkId === networkId && !s.isDemo && s.ts >= from);
  return {
    events: events.length,
    alerts: events.filter((e) => e.alert).length,
    blockedAttempts: visits.filter((v) => v.blocked).length,
    visits: visits.length,
    speedTests: tests.length,
  };
}
