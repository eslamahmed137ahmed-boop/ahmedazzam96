import http from 'node:http';
import crypto from 'node:crypto';

/**
 * وحدة تكامل الراوتر: بروتوكول TR-064 (UPnP IGD / إدارة أجهزة المنزل) مع مصادقة Digest.
 * تعمل مع الأجهزة التي تدعم المعيار (مثل Fritz!Box وبعض الراوترات المنزلية المفتوحة).
 * لا تفترض هذه الوحدة أن كل روتر بهذا البروتوكول؛ كل موديل يُفحص عند الطلب.
 */

function md5(text) {
  return crypto.createHash('md5').update(text).digest('hex');
}

function parseDigestChallenge(header) {
  const out = {};
  const re = /(\w+)=(?:"([^"]*)"|([^,]*))/g;
  let m;
  while ((m = re.exec(header))) {
    out[m[1].toLowerCase()] = m[2] !== undefined ? m[2] : (m[3] || '').trim();
  }
  return out;
}

function buildDigestHeader({ username, password, method, uri, challenge, nc = 1 }) {
  const { realm, nonce, qop, opaque, algorithm } = challenge;
  const cnonce = crypto.randomBytes(8).toString('hex');
  const ncHex = nc.toString(16).padStart(8, '0');
  const ha1 = md5(`${username}:${realm}:${password}`);
  const ha2 = md5(`${method}:${uri}`);
  let response;
  if (qop && qop.includes('auth')) {
    response = md5(`${ha1}:${nonce}:${ncHex}:${cnonce}:auth:${ha2}`);
  } else {
    response = md5(`${ha1}:${nonce}:${ha2}`);
  }
  const parts = [
    `username="${username}"`,
    `realm="${realm}"`,
    `nonce="${nonce}"`,
    `uri="${uri}"`,
    `response="${response}"`,
    `algorithm=${algorithm || 'MD5'}`,
    'qop=auth',
    `nc=${ncHex}`,
    `cnonce="${cnonce}"`,
  ];
  if (opaque) parts.push(`opaque="${opaque}"`);
  return `Digest ${parts.join(', ')}`;
}

function rawRequest({ host, port, path, method, headers, body, timeoutMs = 6000 }) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host, port, path, method, headers, timeout: timeoutMs }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('timeout', () => req.destroy(new Error('انتهت مهلة الاتصال بالراوتر')));
    req.on('error', (err) => reject(err));
    if (body) req.write(body);
    req.end();
  });
}

export async function tr064Call({ host, port = 49000, path, service, action, args = {}, username, password, timeoutMs = 6000 }) {
  let argXml = '';
  for (const [k, v] of Object.entries(args)) {
    argXml += `<${k}>${String(v)}</${k}>`;
  }
  const body =
    `<?xml version="1.0" encoding="utf-8"?>` +
    `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">` +
    `<s:Body><u:${action} xmlns:u="${service}">${argXml}</u:${action}></s:Body></s:Envelope>`;
  const baseHeaders = {
    'Content-Type': 'text/xml; charset="utf-8"',
    'Content-Length': Buffer.byteLength(body),
    SOAPACTION: `"${service}#${action}"`,
  };

  let res = await rawRequest({ host, port, path, method: 'POST', headers: baseHeaders, body, timeoutMs });
  if (res.status === 401) {
    const challenge = parseDigestChallenge(res.headers['www-authenticate'] || '');
    if (!challenge.realm || !username) {
      const err = new Error('الراوتر يطلب مصادقة ولم يتم إدخال بيانات دخول');
      err.code = 'AUTH_REQUIRED';
      throw err;
    }
    const authorization = buildDigestHeader({ username, password: password || '', method: 'POST', uri: path, challenge });
    res = await rawRequest({ host, port, path, method: 'POST', headers: { ...baseHeaders, Authorization: authorization }, body, timeoutMs });
  }
  if (res.status >= 400) {
    const fault = /<faultstring>([^<]*)<\/faultstring>/.exec(res.body)?.[1] || /<errorDescription>([^<]*)<\/errorDescription>/.exec(res.body)?.[1] || '';
    const err = new Error(res.status === 401 ? 'بيانات دخول الراوتر غير صحيحة' : `رفض الراوتر الطلب (${res.status})${fault ? ': ' + fault : ''}`);
    err.code = res.status === 401 ? 'AUTH_FAILED' : 'SOAP_ERROR';
    throw err;
  }
  const out = {};
  const re = /<([A-Za-z0-9]+)>([^<]*)<\/\1>/g;
  let m;
  while ((m = re.exec(res.body))) out[m[1]] = m[2];
  return out;
}

const SERVICES = {
  hosts: { service: 'urn:dslforum-org:service:Hosts:1', path: '/upnp/control/hosts' },
  wan: { service: 'urn:dslforum-org:service:WANCommonInterfaceConfig:1', path: '/upnp/control/wancommonifcfg1' },
  wlan1: { service: 'urn:dslforum-org:service:WLANConfiguration:1', path: '/upnp/control/wlan1' },
  wlan2: { service: 'urn:dslforum-org:service:WLANConfiguration:1', path: '/upnp/control/wlan2' },
  wlan3: { service: 'urn:dslforum-org:service:WLANConfiguration:1', path: '/upnp/control/wlan3' },
};

function normHost(host) {
  return String(host || '').replace(/^https?:\/\//, '').replace(/\/.*$/, '').trim();
}

export const tr064Driver = {
  id: 'tr064',
  label: 'TR-064 (معيار إدارة أجهزة المنزل)',
  capabilities: { hosts: true, wanRates: true, wifiConfig: true, setWifiChannel: true, blockDevice: false },
  async probe(cfg) {
    const host = normHost(cfg.host);
    if (!host) return { ok: false, error: 'عنوان الراوتر غير محدد' };
    const port = Number(cfg.port) || 49000;
    try {
      const res = await tr064Call({ host, port, ...SERVICES.hosts, action: 'GetHostNumberOfEntries', username: cfg.username, password: cfg.password });
      return { ok: true, hostCount: Number(res.NewHostNumberOfEntries) || 0, protocol: 'TR-064', port };
    } catch (err) {
      return { ok: false, error: err.message, code: err.code || 'UNREACHABLE' };
    }
  },
  async getHosts(cfg) {
    const host = normHost(cfg.host);
    const port = Number(cfg.port) || 49000;
    const count = Number((await tr064Call({ host, port, ...SERVICES.hosts, action: 'GetHostNumberOfEntries', username: cfg.username, password: cfg.password })).NewHostNumberOfEntries) || 0;
    const hosts = [];
    for (let i = 0; i < Math.min(count, 100); i++) {
      try {
        const entry = await tr064Call({ host, port, ...SERVICES.hosts, action: 'GetGenericHostEntry', args: { NewIndex: i }, username: cfg.username, password: cfg.password });
        hosts.push({
          ip: entry.NewIPAddress || '',
          mac: entry.NewMACAddress || '',
          hostname: entry.NewHostName || '',
          active: String(entry.NewActive).toLowerCase() === '1' || String(entry.NewActive).toLowerCase() === 'true',
        });
      } catch {
        /* تخطي مدخلًا فشل قراءته */
      }
    }
    return hosts;
  },
  async getWan(cfg) {
    const host = normHost(cfg.host);
    const port = Number(cfg.port) || 49000;
    const out = await tr064Call({ host, port, ...SERVICES.wan, action: 'GetCommonLinkProperties', username: cfg.username, password: cfg.password });
    return {
      downstreamKbps: Number(out.NewLayer1DownstreamMaxBitRate) || 0,
      upstreamKbps: Number(out.NewLayer1UpstreamMaxBitRate) || 0,
      physicalLinkStatus: out.NewPhysicalLinkStatus || '',
      accessType: out.NewWANAccessType || '',
    };
  },
  async getWifi(cfg) {
    const host = normHost(cfg.host);
    const port = Number(cfg.port) || 49000;
    const results = [];
    for (const [key, svc] of Object.entries({ wlan1: SERVICES.wlan1, wlan2: SERVICES.wlan2, wlan3: SERVICES.wlan3 })) {
      try {
        const info = await tr064Call({ host, port, ...svc, action: 'GetInfo', username: cfg.username, password: cfg.password });
        results.push({
          index: Number(key.replace('wlan', '')),
          band: key === 'wlan1' ? '2.4GHz' : '5GHz',
          ssid: info.NewSSID || '',
          channel: Number(info.NewChannel) || 0,
          enabled: String(info.NewEnable).toLowerCase() === '1',
        });
      } catch {
        /* بعض الراوترات لا تدعم شبكة ثانية */
      }
    }
    return results;
  },
  async setWifiChannel(cfg, index, channel) {
    if (![1, 2, 3].includes(Number(index))) throw new Error('رقم الشبكة غير صالح');
    if (!(channel >= 1 && channel <= 140)) throw new Error('القناة غير صالحة');
    const host = normHost(cfg.host);
    const port = Number(cfg.port) || 49000;
    const svc = SERVICES[`wlan${index}`];
    await tr064Call({ host, port, ...svc, action: 'SetChannel', args: { NewChannel: String(channel) }, username: cfg.username, password: cfg.password });
    return { ok: true, index: Number(index), channel: Number(channel) };
  },
};

export const DRIVERS = { tr064: tr064Driver };

export function getDriver(type) {
  return DRIVERS[type] || null;
}

export const ROUTER_NOTES = {
  unsupported: 'هذا الموديل لا يوفر واجهة برمجية موثوقة معروفة. يمكن استخدام «الوكيل المنزلي» لفحص الأجهزة المحلية وفلترة DNS.',
  orange: 'راوترات Orange المقدمة من المزود غالبًا لا تتيح واجهة إدارة برمجية (TR-064). استخدم صفحة إدارة الراوتر اليدوية أو الوكيل المنزلي.',
};
