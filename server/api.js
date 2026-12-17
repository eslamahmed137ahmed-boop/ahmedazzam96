import express from 'express';
import crypto from 'node:crypto';
import {
  getDb, save, uid, now, decryptSecret, encryptSecret, replaceDb, flush,
} from './store.js';
import {
  currentUser, publicUser, requireAuth, requireOwner, createUser, verifyPassword, hashPassword,
  isValidPassword, isValidEmail, createSession, destroySession, setSessionCookie, clearSessionCookie,
} from './auth.js';
import {
  addEvent, mergeDiscovered, settingsFor, networkSummary, normalizeMac, vendorFromMac,
  guessTypeFromHostname, startOfDay, networkDevices, todaySummary,
} from './helpers.js';
import {
  classifyDomain, evaluateChildRule, categoryLabel, LEVELS, suggestLevel, listStatus, refreshLists,
  rulesBundle, normalizeDomain, CATEGORY_LABELS,
} from './domains.js';
import { getDriver, ROUTER_NOTES } from './router.js';
import { measureSpeed, recordSpeedTest, probeInternet, pollRouter, runSpeedTestForNetwork, SPEED_TARGETS, driverConfig } from './monitor.js';
import { dataDir } from './store.js';

const DAY = 24 * 60 * 60 * 1000;

function clampNum(v, def, min, max) {
  const n = Number(v);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, n));
}

function cleanStr(v, max = 200) {
  return String(v ?? '').trim().slice(0, max);
}

function findNetwork(req, res) {
  const db = getDb();
  const network = db.networks.find((n) => n.id === req.params.id);
  if (!network) {
    res.status(404).json({ error: 'الشبكة غير موجودة' });
    return null;
  }
  return network;
}

function publicNetwork(network) {
  const integration = network.integration || { type: 'none' };
  return {
    ...network,
    integration: {
      type: integration.type || 'none',
      host: integration.host || '',
      port: integration.port || 49000,
      username: integration.username || '',
      hasPassword: !!integration.encryptedPassword,
    },
    encryptedPassword: undefined,
    password: undefined,
  };
}

function networkDevicesList(db, networkId) {
  return networkDevices(db, networkId).sort((a, b) => Number(b.online) - Number(a.online) || (a.lastSeen || 0) < (b.lastSeen || 0) ? 1 : -1);
}

function deviceVisits(db, device, days = 7) {
  const from = startOfDay(now(), days - 1);
  return db.visits
    .filter((v) => v.ts >= from && (v.deviceId === device.id || (device.ip && v.ip === device.ip)))
    .sort((a, b) => b.ts - a.ts);
}

function childUsage(db, child, days = 7) {
  const from = startOfDay(now(), days - 1);
  const childDevices = db.devices.filter((d) => d.networkId === child.networkId && (child.deviceIds || []).includes(d.id));
  const deviceIds = new Set(childDevices.map((d) => d.id));
  const ips = new Set(childDevices.map((d) => d.ip).filter(Boolean));
  const visits = db.visits.filter((v) => v.ts >= from && !v.isDemo && (v.childId === child.id || (v.deviceId && deviceIds.has(v.deviceId)) || (v.ip && ips.has(v.ip))));
  const bucketMap = new Map();
  const dayNames = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
  for (let i = days - 1; i >= 0; i--) {
    const dayStart = startOfDay(now(), i);
    bucketMap.set(new Date(dayStart).toISOString().slice(0, 10), {
      date: dayStart,
      label: dayNames[new Date(dayStart).getDay()],
      minutes: 0,
      visits: 0,
      blocked: 0,
      categories: {},
    });
  }
  for (const v of visits) {
    const key = new Date(v.ts).toISOString().slice(0, 10);
    const day = bucketMap.get(key);
    if (!day) continue;
    day.visits += 1;
    if (v.blocked) day.blocked += 1;
    const cat = v.category || 'unknown';
    day.categories[cat] = (day.categories[cat] || 0) + 1;
  }
  const buckets = new Set();
  for (const v of visits) buckets.add(v.ts + '|' + v.domain);
  for (const v of visits) {
    const key = new Date(v.ts).toISOString().slice(0, 10);
    const day = bucketMap.get(key);
    if (day) day._buckets = day._buckets || new Set();
    day?._buckets?.add(Math.floor(v.ts / (5 * 60 * 1000)));
  }
  const daily = [...bucketMap.values()].map((d) => {
    const minutes = d._buckets ? d._buckets.size * 5 : 0;
    delete d._buckets;
    return { ...d, minutes };
  });
  const categories = {};
  const domains = {};
  for (const v of visits) {
    const cat = v.category || 'unknown';
    categories[cat] = (categories[cat] || 0) + 1;
    domains[v.domain] = (domains[v.domain] || 0) + 1;
  }
  let todayMinutes = 0;
  for (const v of visits) {
    const dayKey = new Date(startOfDay(now(), 0)).toISOString().slice(0, 10);
    if (new Date(v.ts).toISOString().slice(0, 10) === dayKey) {
      const b = new Set([Math.floor(v.ts / (5 * 60 * 1000))]);
      todayMinutes += b.size * 0;
    }
  }
  todayMinutes = daily.length ? daily[daily.length - 1].minutes : 0;
  return {
    daily,
    todayMinutes,
    totals: { visits: visits.length, blocked: visits.filter((v) => v.blocked).length, minutes: daily.reduce((a, d) => a + d.minutes, 0) },
    categories,
    topDomains: Object.entries(domains).sort((a, b) => b[1] - a[1]).slice(0, 20).map(([domain, count]) => ({ domain, count, category: classifyDomain(domain), categoryLabel: categoryLabel(classifyDomain(domain)) })),
  };
}

function buildOptimize(db, network) {
  const recs = [];
  const cache = db.routerCache[network.id] || {};
  const routerOk = !!cache.ok;
  const integration = network.integration || { type: 'none' };
  const wifiScans = db.wifiScans.filter((s) => s.networkId === network.id).sort((a, b) => b.ts - a.ts);
  const latestScan = wifiScans[0] || null;
  const lastDns = db.dnsReports.filter((r) => r.networkId === network.id).sort((a, b) => b.ts - a.ts)[0] || null;
  const tests = db.speedTests.filter((t) => t.networkId === network.id && !t.isDemo).sort((a, b) => b.ts - a.ts);
  const latest = tests[0] || null;
  const deviceCount = networkDevices(db, network.id).filter((d) => !d.isDemo).length;
  const activeAgent = db.agents.find((a) => a.networkId === network.id && a.lastSeen && now() - a.lastSeen < 5 * 60 * 1000);

  // 1) تداخل قنوات 2.4GHz من مسح الواي فاي الفعلي
  if (latestScan && latestScan.aps?.length) {
    const ap24 = latestScan.aps.filter((a) => a.band === '2.4GHz' && Number.isFinite(a.channel));
    if (ap24.length) {
      const current = cache.wifi?.find((w) => w.band === '2.4GHz')?.channel || ap24.find((a) => a.ssid === network.ssid)?.channel || 0;
      const scores = [];
      for (const ch of [1, 6, 11]) {
        let score = 0;
        for (const ap of ap24) {
          if (ap.channel === current && ap.ssid === network.ssid) continue;
          const dist = Math.abs(ap.channel - ch);
          if (dist === 0) score += (ap.rssi ? -ap.rssi : 50) * 1.5;
          else if (dist <= 2) score += (ap.rssi ? -ap.rssi : 50);
          else if (dist <= 4) score += 20;
        }
        scores.push({ channel: ch, score });
      }
      scores.sort((a, b) => a.score - b.score);
      const best = scores[0];
      const channel24 = current || best.channel;
      if (best.channel !== channel24 || current === 0) {
        recs.push({
          id: 'wifi-channel',
          title: `تغيير قناة 2.4GHz إلى القناة ${best.channel}`,
          reason: `فحص الواي فاي رصد ${ap24.length} شبكة قريبة؛ القناة ${current || 'الحالية'} الأكثر ازدحامًا والقناة ${best.channel} هي الأقل تداخلًا حسب القياس.`,
          impact: 'تقليل تقطيع الاتصال وارتفاع بسيط في السرعة الفعلية على 2.4GHz',
          expected: 'تحسن ملحوظ في ثبات الاتصال للأجهزة البعيدة',
          available: !!cache.integration?.capabilities?.setWifiChannel && routerOk,
          action: { type: 'setChannel', index: 1, channel: best.channel, label: `تعيين القناة ${best.channel}` },
          steps: [
            'افتح صفحة إدارة الراوتر من زر «فتح صفحة الراوتر»',
            'اذهب إلى قسم الشبكة اللاسلكية ثم إعدادات 2.4GHz',
            'غيّر القناة (Channel) من الوضع التلقائي إلى القناة ' + best.channel,
            'احفظ الإعدادات وأعد تشغيل الواي فاي ثم أعد فحص الشبكة',
          ],
        });
      }
    }
  } else {
    recs.push({
      id: 'wifi-channel-unknown',
      title: 'افحص تداخل قنوات 2.4GHz',
      reason: 'لم يصلنا أي مسح واي فاي من الوكيل المنزلي بعد، لذا لا يمكن الجزم بأفضل قناة.',
      impact: 'معرفة القناة الأفضل تحتاج قياسًا فعليًا للشبكات المحيطة',
      expected: 'توصية دقيقة بعد التشغيل',
      available: false,
      steps: [
        'شغّل الوكيل المنزلي على جهاز متصل بالشبكة (يحتوي أمر فحص الواي فاي)',
        'من إعدادات الشبكة اضغط «طلب مسح الآن» ثم أعد تلقيم هذه الصفحة',
        'أو افحص القنوات يدويًا بتطبيق WiFi Analyzer على الهاتف',
      ],
    });
  }

  // 2) 5GHz
  const has5 = (network.bands || []).some((b) => String(b).includes('5')) || (cache.wifi || []).some((w) => w.band === '5GHz');
  if (!has5) {
    recs.push({
      id: 'use-5ghz',
      title: 'استخدم نطاق 5GHz إذا كان الراوتر يدعمه',
      reason: 'بيانات الشبكة الحالية لا تشير إلى نطاق 5GHz. النطاق الأسرع وأقل تداخلًا للأجهزة القريبة.',
      impact: 'سرعات أعلى وزمن استجابة أقل للأجهزة الداعمة',
      expected: 'أقل تداخل وأداء أفضل للبث والألعاب',
      available: false,
      steps: [
        'افتح صفحة إدارة الراوتر وتحقق من وجود شبكة 5GHz',
        'إن وُجدت فعّل شبكة 5GHz وسمّها باسم شبكتك مع 5G',
        'اربط الأجهزة الحديثة (الهواتف والأجهزة الذكية) بشبكة 5GHz',
      ],
    });
  } else {
    recs.push({
      id: 'use-5ghz-ok',
      title: 'ربط الأجهزة القريبة بشبكة 5GHz',
      reason: 'شبكتك تدعم نطاق 5GHz (مؤكد من بيانات الراوتر/المسح).',
      impact: 'تحسين سرعة الأجهزة القريبة وتقليل التداخل',
      expected: 'أداء أفضل بدون أي تكلفة',
      available: false,
      steps: ['اربط الهواتف والأجهزة الحديثة بشبكة 5GHz', 'اترك 2.4GHz للأجهزة البعيدة والأجهزة الذكية'],
    });
  }

  // 3) DNS
  const currentDns = lastDns?.dnsServers || [];
  const publicFree = { primary: '94.140.14.14', secondary: '94.140.15.15', provider: 'AdGuard DNS المجاني العام' };
  recs.push({
    id: 'dns',
    title: 'استخدم خوادم DNS سريعة ومجانية',
    reason: currentDns.length ? `خوادم DNS الحالية على أجهزة الشبكة: ${currentDns.join(' و ')}` : 'لم تصل قائمة خوادم DNS بعد من الوكيل المنزلي أو الراوتر.',
    impact: 'زمن فتح المواقع يعتمد على DNS؛ الخوادم البطيئة تسبب تأخرًا في كل طلب جديد',
    expected: 'فتح أسرع للمواقع وتحسين متصفح أكثر خصوصية (AdGuard يحجب الإعلانات)',
    available: false,
    steps: [
      `افتح صفحة إدارة الراوتر وابحث عن إعدادات DNS`,
      `اختر إعداد DNS يدوي: الأساسي ${publicFree.primary} والثانوي ${publicFree.secondary} (${publicFree.provider})`,
      'أو استخدم خيار مزود الموثوقية curl/speed test عبر 1.1.1.1 (Cloudflare) و8.8.8.8 (Google)',
      'احفظ ثم أعد خطوة الإعداد في الوكيل المنزلي لتقييم النتيجة',
    ],
  });

  // 4) حجم الشبكة وسرعة الإنترنت مقارنة بخطك
  if (deviceCount >= 10) {
    recs.push({
      id: 'congestion',
      title: `${deviceCount} جهازًا على نفس الشبكة — قلّل الاستهلاك غير الضروري`,
      reason: 'عدد الأجهزة الكبير يزيد الضغط على الراوتر وخاصة عند البث وتحديث التطبيقات في الخلفية.',
      impact: 'تفريغ نطاق الاتصال يخفض من ارتفاع زمن الاستجابة',
      expected: 'تحسن سرعة الأجهزة المستخدمة الآن',
      available: false,
      steps: ['أوقف تحديث الألعاب وتطبيقات الفيديو وقت العمل', 'أخفِ شبكة الضيوف الشبكة الرئيسية عن التوصيلات الزائدة', 'جرب قناة 5GHz للأجهزة الكبيرة'],
    });
  }
  if (latest && latest.downloadMbps > 0 && latest.downloadMbps < 10) {
    recs.push({
      id: 'low-link',
      title: 'السرعة المقاسة أقل من 10 ميجابت/ث',
      reason: `آخر قياس سجل ${latest.downloadMbps} ميجابت/ث (بث ${latest.pingMs} مللي ثانية) عبر ${latest.server}.`,
      impact: 'قد يكون سببها باقة الاشتراك أو تداخل الواي فاي أو ضغط الراوتر',
      expected: 'توضيح السبب والحل الانسب',
      available: false,
      steps: ['قِس السرعة من جهاز موصول بسلك بالراوتر للمقارنة', 'قارن السرعة عبر 5GHz', 'راجع باقتك مع مزود الخدمة إن كانت السرعة السلكية منخفضة'],
    });
  }

  // 5) موقع الراوتر
  recs.push({
    id: 'placement',
    title: 'ضع الراوتر في مكان مفتوح ومنتصف المنزل',
    reason: 'جدران الخرسانة وأجهزة الميكروويف والسوائل تضعف إشارة الواي فاي بشكل كبير.',
    impact: 'تحسن تغطية الإشارة من 20% إلى 40% بحسب مكان الراوتر',
    expected: 'تغطية أقوى للغرف البعيدة',
    available: false,
    steps: ['ارفع الراوتر بعيدًا عن الأرض وعن الأجهزة المعدنية', 'أبعده عن الميكروويف وأجهزة التلفاز والشاشات', 'ضعه في المكان المركزي للمنزل وبعيدًا عن الجدران السميكة', 'استخدم مكرر إشارة (Extender) إن كانت غرفة بعيدة محرومة'],
  });

  // 6) تحسينات الهاتف
  recs.push({
    id: 'phone',
    title: 'تحسينات إعدادات الهاتف المتصل بالواي فاي',
    reason: 'إعدادات الهاتف قد تسبب استهلاكًا للبطارية وقطعًا للاتصال عند ضعف الإشارة.',
    impact: 'استهلاك بطارية أقل وثبات أفضل للاتصال',
    expected: 'أداء ثابت في المناطق ذات الإشارة الضعيفة',
    available: false,
    steps: ['افتح الإعدادات ← الواي فاي ← خيارات متقدمة', 'فعّل «الواي فاي الذكي» أو إعادة الاتصال التلقائي عند ضعف الإشارة', 'أوقف التحديث التلقائي للتطبيقات الكبيرة (Play Store ← تلقائي ← عبر الواي فاي)', 'ألغِ تفعيل «الواي فاي دائمًا» في الإعدادات إن كنت تعاني نزيف بطارية'],
  });

  // 7) الراوتر غير متصل
  if (!routerOk) {
    recs.push({
      id: 'router-access',
      title: 'أضف تكامل راوتر موثوق أو شغّل الوكيل المنزلي',
      reason: integration.type === 'none' ? 'لم تُحدد وحدة تكامل للراوتر بعد.' : `تعذر استطلاع الراوتر: ${cache.error || 'لا بيانات'}`,
      impact: 'يمكن للوكيل المنزلي فحص الأجهزة وفلترة DNS دون تكامل الراوتر',
      expected: 'لوحة معلومات أغنى وتوصيات أدق',
      available: false,
      steps: [
        integration.type === 'none' ? 'من «إعدادات الحماية» اختر وحدة التكامل إن كان راوترك يدعم TR-064 واملأ المضيف وبيانات الدخول' : 'تحقق من عنوان الراوتر ومنفذه واسم المستخدم وكلمة المرور',
        'إن كان راوتر Orange لا يدعم TR-064 فاستخدم الوكيل المنزلي بدلًا منه',
      ],
    });
  }

  return { ts: now(), networkId: network.id, recommendations: recs };
}

async function scanNetwork(network) {
  const db = getDb();
  const cache = db.routerCache[network.id] || {};
  const out = { supported: false, sources: [], added: 0, updated: 0, found: 0, message: '', routerError: '', agentOnline: 0 };
  const integration = network.integration || { type: 'none' };
  if (integration.type && integration.type !== 'none') {
    const driver = getDriver(integration.type);
    if (driver?.capabilities?.hosts) {
      try {
        const hosts = await driver.getHosts(driverConfig(network));
        const res = mergeDiscovered(db, network.id, hosts, 'router');
        out.supported = true;
        out.sources.push('router');
        out.found += hosts.length;
        out.added += res.added.length;
        out.updated += res.updated.length;
        db.routerCache[network.id] = {
          ...cache, ts: now(), ok: true, integration: { type: integration.type, label: driver.label, capabilities: driver.capabilities },
        };
      } catch (err) {
        out.routerError = err.message;
      }
    }
  }
  const agents = db.agents.filter((a) => a.networkId === network.id);
  const onlineAgents = agents.filter((a) => a.lastSeen && now() - a.lastSeen < 60 * 1000);
  out.agentOnline = onlineAgents.length;
  let scannedNow = false;
  if (onlineAgents.length) {
    // طلب مسح فوري: الوكيل يفحص الشبكة المحلية ويرسل النتيجة خلال ثوانٍ
    const since = now();
    for (const a of onlineAgents) a.requestScanAt = since;
    save();
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      if (onlineAgents.some((a) => (a.scanAckAt || 0) >= since)) { scannedNow = true; break; }
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  for (const agent of agents) {
    const fresh = (agent.lastHostsAt || 0) > 0 && now() - agent.lastHostsAt < 15 * 60 * 1000;
    // نستخدم نتائج مسح جاهزة حديثًا، أو نتائج مسح فوري وصلت للتو
    if (agent.lastHosts?.length && (fresh || scannedNow)) {
      const res = mergeDiscovered(db, network.id, agent.lastHosts, 'agent');
      out.supported = true;
      if (!out.sources.includes('agent')) out.sources.push('agent');
      out.found += agent.lastHosts.length;
      out.added += res.added.length;
      out.updated += res.updated.length;
    }
  }
  if (!out.supported) {
    if (agents.length && !onlineAgents.length) {
      out.message = 'الوكيل المنزلي لهذه الشبكة غير متصل الآن. شغّله على جهاز داخل نفس شبكة الواي فاي (راجع: إعدادات الحماية ← الوكيل المنزلي) ثم أعد «فحص الشبكة الآن».';
    } else if (agents.length) {
      out.message = 'الوكيل المنزلي متصل لكنه لم يُرسل أجهزة بعد. تأكد من تشغيله على جهاز متصل بنفس الشبكة ثم أعد الفحص.';
    } else {
      out.message = 'لا توجد وسيلة اكتشاف فعلية متصلة الآن: اربط راوترًا يدعم المعيار TR-064 أو أنشئ وشغّل الوكيل المنزلي من «إعدادات الحماية ← الوكيل المنزلي». صفحة الويب وحدها لا تستطيع فحص أجهزة الشبكة المحلية.';
    }
  } else {
    out.message = `تم فحص الشبكة (المصادر: ${out.sources.map((s) => (s === 'router' ? 'الراوتر' : 'الوكيل المنزلي')).join(' و ')}) — أجهزة مرصودة: ${out.found} — جديدة: ${out.added} — محدَّثة: ${out.updated}`;
  }
  save();
  return out;
}

function periodRange(period) {
  const end = now();
  const start = period === 'daily' ? startOfDay(end, 0) : period === 'monthly' ? startOfDay(end, 29) : startOfDay(end, 6);
  return { start, end, days: period === 'daily' ? 1 : period === 'monthly' ? 30 : 7 };
}

function buildReport(db, network, period) {
  const { start, end, days } = periodRange(period);
  const devices = networkDevices(db, network.id).filter((d) => !d.isDemo);
  const inRangeDevices = devices.filter((d) => (d.lastSeen || 0) >= start || d.online || (d.firstSeen || 0) >= start);
  const events = db.events.filter((e) => e.networkId === network.id && e.ts >= start && e.ts <= end && !e.isDemo);
  const tests = db.speedTests.filter((s) => s.networkId === network.id && s.ts >= start && !s.isDemo);
  const visits = db.visits.filter((v) => v.networkId === network.id && v.ts >= start && !v.isDemo);
  const children = db.children.filter((c) => c.networkId === network.id);
  const deviceStates = db.devices.filter((d) => d.networkId === network.id && !d.isDemo);
  const avgSpeed = tests.length ? Math.round((tests.reduce((a, t) => a + t.downloadMbps, 0) / tests.length) * 10) / 10 : null;
  const categories = {};
  for (const v of visits) {
    const cat = v.category || 'unknown';
    categories[cat] = (categories[cat] || 0) + 1;
  }
  const dayNames = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
  const dailyDevices = [];
  for (let i = days - 1; i >= 0; i--) {
    const dayStart = startOfDay(end, i);
    const dayEnd = dayStart + DAY;
    const seen = inRangeDevices.filter((d) => (d.firstSeen || 0) < dayEnd && ((d.lastSeen || 0) >= dayStart || d.online)).length;
    const dayTests = tests.filter((t) => t.ts >= dayStart && t.ts < dayEnd);
    dailyDevices.push({
      date: dayStart,
      label: dayNames[new Date(dayStart).getDay()],
      devices: seen,
      down: dayTests.length ? Math.round((dayTests.reduce((a, t) => a + t.downloadMbps, 0) / dayTests.length) * 10) / 10 : null,
    });
  }
  const usage = {};
  for (const d of inRangeDevices) usage[d.id] = { name: d.name, visits: 0, blocked: 0, online: d.online };
  for (const v of visits) {
    if (v.deviceId && usage[v.deviceId]) {
      usage[v.deviceId].visits += 1;
      if (v.blocked) usage[v.deviceId].blocked += 1;
    }
  }
  return {
    network: { id: network.id, name: network.name, ssid: network.ssid },
    period,
    range: { start, end, days },
    devices: { total: devices.length, online: devices.filter((d) => d.online).length, known: devices.filter((d) => d.known).length, unknown: devices.filter((d) => !d.known).length, perDevice: Object.values(usage) },
    internet: { online: db.meta.internetOnline, outages: events.filter((e) => e.type === 'internet_down').length, latencyMs: db.meta.internetLatencyMs },
    speed: { tests: tests.length, avgDown: avgSpeed, maxDown: tests.length ? Math.max(...tests.map((t) => t.downloadMbps)) : null, minDown: tests.length ? Math.min(...tests.map((t) => t.downloadMbps)) : null },
    visits: { total: visits.length, blocked: visits.filter((v) => v.blocked).length, categories: Object.entries(categories).map(([cat, count]) => ({ cat, label: categoryLabel(cat), count })) },
    children: children.map((c) => ({ id: c.id, name: c.name, age: c.age, level: c.level, usage: childUsage(db, c, days) })),
    events: events.sort((a, b) => b.ts - a.ts).slice(0, 30),
    daily: dailyDevices,
    generatedAt: now(),
  };
}

function reportCsv(report) {
  const rows = [];
  const q = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;
  rows.push(['تقرير شبكة', report.network.name, 'الفترة', report.period, 'من', new Date(report.range.start).toLocaleString('ar-EG'), 'إلى', new Date(report.range.end).toLocaleString('ar-EG')].map(q).join(','));
  rows.push('');
  rows.push(['ملخص الأجهزة'].map(q));
  rows.push(['إجمالي الأجهزة', report.devices.total, 'متصل الآن', report.devices.online, 'معروف', report.devices.known, 'غير معروف', report.devices.unknown].map(q).join(','));
  rows.push(['أسماء الأجهزة'].map(q));
  rows.push(['الجهاز', 'زيارات', 'محجوب'].map(q).join(','));
  for (const d of report.devices.perDevice) rows.push([d.name || 'بدون اسم', d.visits, d.blocked].map(q).join(','));
  rows.push('');
  rows.push(['ملخص السرعة'].map(q));
  rows.push(['عدد الاختبارات', report.speed.tests, 'المتوسط ميجابت/ث', report.speed.avgDown ?? '', 'الأعلى', report.speed.maxDown ?? '', 'الأدنى', report.speed.minDown ?? ''].map(q).join(','));
  rows.push('');
  rows.push(['ملخص حماية الأطفال'].map(q));
  for (const c of report.children) {
    rows.push([c.name, 'العمر', c.age, 'المستوى', c.level, 'الزيارات', c.usage.totals.visits, 'المحجوبة', c.usage.totals.blocked, 'دقائق الاستخدام', c.usage.totals.minutes].map(q).join(','));
  }
  rows.push('');
  rows.push(['التصنيفات'].map(q));
  for (const c of report.visits.categories) rows.push([c.label, c.count].map(q).join(','));
  rows.push('');
  rows.push(['أهم الأحداث'].map(q));
  rows.push(['الوقت', 'النوع', 'العنوان', 'التفاصيل'].map(q).join(','));
  for (const e of report.events) rows.push([new Date(e.ts).toLocaleString('ar-EG'), e.type, e.title, e.detail].map(q).join(','));
  return '\uFEFF' + rows.join('\n');
}

/* ---------------- تجهيز قواعد بيانات تجريبية للاختبار ---------------- */
function seedDemo(db, network) {
  const t = now();
  const demoDevices = [
    { name: 'هاتف أحمد (بيانات اختبار)', ip: '192.168.1.101', mac: '02:AA:00:00:00:01', typeLabel: 'هاتف أندرويد', vendor: 'بيانات اختبار', category: 'family', ownerName: 'أحمد', known: true, online: true, childId: null },
    { name: 'جهاز طفل 8 سنوات (بيانات اختبار)', ip: '192.168.1.102', mac: '02:AA:00:00:00:02', typeLabel: 'تابلت', vendor: 'بيانات اختبار', category: 'child', ownerName: 'طفل صغير', known: true, online: true, childId: null },
    { name: 'جهاز طفل 13 سنة (بيانات اختبار)', ip: '192.168.1.103', mac: '02:AA:00:00:00:03', typeLabel: 'هاتف أندرويد', vendor: 'بيانات اختبار', category: 'child', ownerName: 'طفل كبير', known: true, online: false, childId: null },
  ];
  for (const d of demoDevices) {
    const device = {
      id: uid('d_'), networkId: network.id, ...d, notes: 'هذا الجهاز بيانات تجريبية للاختبار وليس جهازًا حقيقيًا', source: 'manual', isDemo: true,
      firstSeen: t - 3 * DAY, lastSeen: d.online ? t : t - 2 * 60 * 60 * 1000,
    };
    db.devices.push(device);
    addEvent(db, { networkId: network.id, type: 'device_online', title: `جهاز اختباري: ${d.name}`, detail: 'بيانات تجريبية لاختبار العرض', severity: 'info', deviceId: device.id, isDemo: true, alert: false });
  }
  const visits = [
    { domain: 'youtube.com', blocked: false, category: 'video' },
    { domain: 'scratch.mit.edu', blocked: false, category: 'education' },
    { domain: 'pornhub.com', blocked: true, category: 'adult' },
    { domain: 'whatsapp.com', blocked: false, category: 'social' },
  ];
  const demoChild = db.devices.find((d) => d.name?.includes('8 سنوات'));
  for (const v of visits) {
    db.visits.push({
      id: uid('v_'), networkId: network.id, deviceId: demoChild?.id || null, childId: null, ip: demoChild?.ip || '',
      domain: v.domain, category: v.category, blocked: v.blocked, ts: t - 3600 * 1000, source: 'demo', isDemo: true,
    });
  }
  db.speedTests.push({
    id: uid('s_'), networkId: network.id, ts: t - 24 * 60 * 60 * 1000, downloadMbps: 42.5, uploadMbps: 9.8, pingMs: 24, jitterMs: 4,
    server: 'بيانات اختبار (لم يُقس فعليًا)', source: 'demo', isDemo: true,
  });
  db.seededDemo = true;
}

export function registerApi(app) {
  const api = express.Router();
  api.use(express.json({ limit: '2mb' }));

  /* ============ عام ============ */
  api.get('/ping', (req, res) => res.json({ ok: true, app: 'حارس البيت', ts: now() }));

  /* ============ المصادقة ============ */
  api.get('/auth/state', (req, res) => {
    const db = getDb();
    const user = currentUser(req);
    res.json({ appName: 'حارس البيت', needsSetup: db.users.length === 0, user: user ? publicUser(user) : null });
  });

  api.post('/auth/setup', (req, res) => {
    const db = getDb();
    if (db.users.length > 0) return res.status(409).json({ error: 'تم إعداد الحساب مسبقًا. سجّل الدخول بدلًا من ذلك.' });
    const name = cleanStr(req.body.name, 80) || 'مالك التطبيق';
    const email = cleanStr(req.body.email, 120).toLowerCase();
    const password = String(req.body.password || '');
    if (!isValidEmail(email)) return res.status(400).json({ error: 'أدخل بريدًا إلكترونيًا صحيحًا' });
    if (!isValidPassword(password)) return res.status(400).json({ error: 'كلمة المرور يجب أن تكون 8 أحرف على الأقل وتحتوي على حرف ورقم' });
    const user = createUser({ name, email, password, role: 'owner' });
    const token = createSession(user.id);
    setSessionCookie(res, req, token);
    save();
    res.json({ user: publicUser(user) });
  });

  api.post('/auth/login', (req, res) => {
    const db = getDb();
    const email = cleanStr(req.body.email, 120).toLowerCase();
    const password = String(req.body.password || '');
    const user = db.users.find((u) => u.email === email);
    if (!user || !verifyPassword(password, user.passwordHash)) {
      return res.status(401).json({ error: 'البريد الإلكتروني أو كلمة المرور غير صحيحة' });
    }
    const token = createSession(user.id);
    setSessionCookie(res, req, token);
    save();
    res.json({ user: publicUser(user) });
  });

  api.post('/auth/logout', (req, res) => {
    const cookies = req.cookies || {};
    const token = cookies.hg_session;
    if (token) destroySession(token);
    clearSessionCookie(res, req);
    save();
    res.json({ ok: true });
  });

  api.get('/me', requireAuth, (req, res) => {
    res.json({ user: publicUser(req.user) });
  });

  api.get('/users', requireAuth, requireOwner, (req, res) => {
    const db = getDb();
    res.json({ users: db.users.map(publicUser) });
  });

  api.post('/users', requireAuth, requireOwner, (req, res) => {
    const db = getDb();
    const email = cleanStr(req.body.email, 120).toLowerCase();
    const name = cleanStr(req.body.name, 80);
    const password = String(req.body.password || '');
    const role = req.body.role === 'member' ? 'member' : 'member';
    if (!name) return res.status(400).json({ error: 'أدخل الاسم' });
    if (!isValidEmail(email)) return res.status(400).json({ error: 'أدخل بريدًا إلكترونيًا صحيحًا' });
    if (!isValidPassword(password)) return res.status(400).json({ error: 'كلمة المرور يجب أن تكون 8 أحرف على الأقل وتحتوي على حرف ورقم' });
    if (db.users.some((u) => u.email === email)) return res.status(409).json({ error: 'هذا البريد مسجّل مسبقًا' });
    const user = createUser({ name, email, password, role });
    save();
    res.status(201).json({ user: publicUser(user) });
  });

  api.delete('/users/:id', requireAuth, requireOwner, (req, res) => {
    const db = getDb();
    if (req.params.id === req.user.id) return res.status(400).json({ error: 'لا يمكن حذف حسابك الحالي' });
    const idx = db.users.findIndex((u) => u.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'المستخدم غير موجود' });
    db.users.splice(idx, 1);
    db.sessions = db.sessions.filter((s) => s.userId !== req.params.id);
    save();
    res.json({ ok: true });
  });

  /* ============ الشبكات ============ */
  api.get('/networks', requireAuth, (req, res) => {
    const db = getDb();
    res.json({
      networks: db.networks.map((n) => ({ ...publicNetwork(n), summary: networkSummary(db, n) })),
      meta: { routerNotes: ROUTER_NOTES, drivers: [{ id: 'none', label: 'بدون تكامل (إدارة يدوية + وكيل منزلي)' }, { id: 'tr064', label: 'TR-064 (معيار إدارة أجهزة المنزل — يدعمه بعض الراوترات)' }] },
    });
  });

  api.post('/networks', requireAuth, requireOwner, (req, res) => {
    const db = getDb();
    const body = req.body || {};
    const name = cleanStr(body.name, 60);
    if (!name) return res.status(400).json({ error: 'أدخل اسمًا للشبكة' });
    const integration = body.integration || {};
    const type = ['none', 'tr064'].includes(integration.type) ? integration.type : 'none';
    const network = {
      id: uid('n_'),
      name,
      ssid: cleanStr(body.ssid, 80),
      isp: cleanStr(body.isp, 80),
      routerBrand: cleanStr(body.routerBrand, 80),
      routerModel: cleanStr(body.routerModel, 80),
      adminUrl: cleanStr(body.adminUrl, 200),
      connectionType: cleanStr(body.connectionType, 40),
      bands: Array.isArray(body.bands) ? body.bands.filter((b) => ['2.4GHz', '5GHz', '6GHz'].includes(b)) : [],
      gateway: cleanStr(body.gateway, 60),
      notes: cleanStr(body.notes, 1000),
      isPrimary: db.networks.length === 0,
      integration: {
        type,
        host: cleanStr(integration.host, 200),
        port: clampNum(integration.port, 49000, 1, 65535),
        username: cleanStr(integration.username, 80),
        encryptedPassword: integration.password ? encryptSecret(String(integration.password)) : '',
      },
      createdAt: now(),
    };
    db.networks.push(network);
    settingsFor(db, network.id);
    addEvent(db, { networkId: network.id, type: 'network_added', title: `تمت إضافة الشبكة: ${name}`, detail: `اسم الواي فاي: ${network.ssid || 'غير محدد'}`, alert: false });
    save();
    res.status(201).json({ network: publicNetwork(network), summary: networkSummary(db, network) });
  });

  api.patch('/networks/:id', requireAuth, requireOwner, (req, res) => {
    const network = findNetwork(req, res);
    if (!network) return;
    const b = req.body || {};
    for (const key of ['name', 'ssid', 'isp', 'routerBrand', 'routerModel', 'adminUrl', 'connectionType', 'gateway', 'notes']) {
      if (b[key] !== undefined) network[key] = cleanStr(b[key], key === 'notes' ? 1000 : 200);
    }
    if (b.bands !== undefined) network.bands = Array.isArray(b.bands) ? b.bands.filter((x) => ['2.4GHz', '5GHz', '6GHz'].includes(x)) : [];
    if (b.integration) {
      const cur = network.integration || { type: 'none' };
      const inc = b.integration;
      if (inc.type !== undefined && ['none', 'tr064'].includes(inc.type)) cur.type = inc.type;
      if (inc.host !== undefined) cur.host = cleanStr(inc.host, 200);
      if (inc.port !== undefined) cur.port = clampNum(inc.port, 49000, 1, 65535);
      if (inc.username !== undefined) cur.username = cleanStr(inc.username, 80);
      if (inc.password !== undefined && inc.password !== '') cur.encryptedPassword = encryptSecret(String(inc.password));
      if (inc.clearPassword) cur.encryptedPassword = '';
      if (cur.type === 'none') {
        cur.host = '';
        cur.username = '';
        cur.encryptedPassword = '';
        cur.port = 49000;
      }
      network.integration = cur;
    }
    if (!network.name) network.name = 'شبكة';
    save();
    res.json({ network: publicNetwork(network) });
  });

  api.post('/networks/:id/primary', requireAuth, requireOwner, (req, res) => {
    const network = findNetwork(req, res);
    if (!network) return;
    const db = getDb();
    db.networks.forEach((n) => { n.isPrimary = n.id === network.id; });
    save();
    res.json({ ok: true });
  });

  api.delete('/networks/:id', requireAuth, requireOwner, (req, res) => {
    const network = findNetwork(req, res);
    if (!network) return;
    const db = getDb();
    db.networks = db.networks.filter((n) => n.id !== network.id);
    db.devices = db.devices.filter((d) => d.networkId !== network.id);
    db.children = db.children.filter((c) => c.networkId !== network.id);
    db.speedTests = db.speedTests.filter((s) => s.networkId !== network.id);
    db.visits = db.visits.filter((v) => v.networkId !== network.id);
    db.agents = db.agents.filter((a) => a.networkId !== network.id);
    db.events = db.events.filter((e) => e.networkId !== network.id);
    db.wifiScans = db.wifiScans.filter((w) => w.networkId !== network.id);
    db.dnsReports = db.dnsReports.filter((d) => d.networkId !== network.id);
    delete db.routerCache[network.id];
    delete db.settings.networks[network.id];
    if (db.networks.length && !db.networks.some((n) => n.isPrimary)) db.networks[0].isPrimary = true;
    save();
    res.json({ ok: true });
  });

  api.get('/networks/:id/summary', requireAuth, (req, res) => {
    const network = findNetwork(req, res);
    if (!network) return;
    const db = getDb();
    const cache = db.routerCache[network.id] || {};
    res.json({
      summary: networkSummary(db, network),
      network: publicNetwork(network),
      routerCache: {
        ts: cache.ts || 0, ok: !!cache.ok, error: cache.error || '', hostCount: cache.hostCount || 0,
        integration: cache.integration || { type: network.integration?.type || 'none', capabilities: {} },
        wifi: cache.wifi || [], wan: cache.wan || null,
      },
      driverInfo: network.integration?.type !== 'none' ? getDriver(network.integration?.type)?.capabilities || {} : {},
    });
  });

  api.post('/networks/:id/scan', requireAuth, requireOwner, async (req, res) => {
    const network = findNetwork(req, res);
    if (!network) return;
    const out = await scanNetwork(network);
    const db = getDb();
    out.devices = networkDevicesList(db, network.id);
    res.json(out);
  });

  api.post('/networks/:id/router/probe', requireAuth, requireOwner, async (req, res) => {
    const network = findNetwork(req, res);
    if (!network) return;
    if (!network.integration || network.integration.type === 'none') {
      return res.json({ ok: false, supported: false, error: 'لم تحدد وحدة تكامل للراوتر. التكامل متاح للأجهزة التي تدعم TR-064 فقط.' });
    }
    const cache = await pollRouter(network);
    res.json({ ok: !!cache?.ok, error: cache?.error || '', cache: cache ? { ts: cache.ts, hostCount: cache.hostCount, wifi: cache.wifi, wan: cache.wan, capabilities: cache.integration?.capabilities } : null });
  });

  api.post('/networks/:id/router/channel', requireAuth, requireOwner, async (req, res) => {
    const network = findNetwork(req, res);
    if (!network) return;
    const driver = getDriver(network.integration?.type);
    if (!driver?.capabilities?.setWifiChannel) {
      return res.status(409).json({ error: 'تغيير القناة تلقائيًا غير مدعوم لهذه الشبكة. نفّذ الخطوات اليدوية من راوترك.' });
    }
    try {
      const result = await driver.setWifiChannel(driverConfig(network), clampNum(req.body.index, 1, 1, 3), clampNum(req.body.channel, 6, 1, 140));
      const db = getDb();
      addEvent(db, { networkId: network.id, type: 'router_channel_set', title: `تم تغيير قناة الواي فاي إلى ${result.channel}`, detail: `الشبكة رقم ${result.index}`, alert: false });
      save();
      return res.json(result);
    } catch (err) {
      res.status(500).json({ error: `تعذر تغيير القناة: ${err.message}` });
    }
  });

  /* ============ الأجهزة ============ */
  api.get('/devices', requireAuth, (req, res) => {
    const db = getDb();
    const networkId = req.query.networkId ? String(req.query.networkId) : null;
    let devices = db.devices.filter((d) => !networkId || d.networkId === networkId);
    if (req.query.includeDemo !== '1') devices = devices.filter((d) => !d.isDemo);
    devices = devices.sort((a, b) => Number(b.online) - Number(a.online) || (b.lastSeen || 0) - (a.lastSeen || 0));
    res.json({
      devices: devices.map((d) => ({ ...d, vendor: d.vendor || vendorFromMac(d.mac) || '' })),
      agents: db.agents.filter((a) => !networkId || a.networkId === networkId).map(publicAgent),
      children: db.children.filter((c) => !networkId || c.networkId === networkId).map((c) => ({ id: c.id, name: c.name })),
    });
  });

  api.post('/devices', requireAuth, requireOwner, (req, res) => {
    const db = getDb();
    const b = req.body || {};
    const network = db.networks.find((n) => n.id === b.networkId) || db.networks.find((n) => n.isPrimary) || db.networks[0];
    if (!network) return res.status(400).json({ error: 'أضف شبكة أولًا' });
    const mac = normalizeMac(b.mac || '');
    const ip = cleanStr(b.ip, 60);
    if (!mac && !ip) return res.status(400).json({ error: 'أدخل عنوان IP أو عنوان MAC على الأقل' });
    if (mac && db.devices.some((d) => d.networkId === network.id && d.mac === mac && !d.isDemo)) return res.status(409).json({ error: 'يوجد جهاز بهذا العنوان المسجّل بالفعل' });
    const device = {
      id: uid('d_'),
      networkId: network.id,
      name: cleanStr(b.name, 80),
      ip,
      mac,
      hostname: cleanStr(b.hostname, 120),
      typeLabel: cleanStr(b.typeLabel, 60) || guessTypeFromHostname(cleanStr(b.name || b.hostname, 80), vendorFromMac(mac), mac),
      vendor: cleanStr(b.vendor, 60) || vendorFromMac(mac),
      ownerName: cleanStr(b.ownerName, 80),
      notes: cleanStr(b.notes, 500),
      category: ['family', 'child', 'guest', 'other'].includes(b.category) ? b.category : 'family',
      known: b.known !== false,
      childId: b.childId || null,
      online: !!b.online,
      source: 'manual',
      isDemo: !!b.isDemo,
      firstSeen: now(),
      lastSeen: now(),
    };
    db.devices.push(device);
    addEvent(db, { networkId: network.id, type: 'new_device', title: `تمت إضافة جهاز: ${device.name || device.ip || device.mac}`, detail: 'أضفته يدويًا من التطبيق', severity: 'info', deviceId: device.id, isDemo: device.isDemo });
    save();
    res.status(201).json({ device });
  });

  api.patch('/devices/:id', requireAuth, requireOwner, (req, res) => {
    const db = getDb();
    const device = db.devices.find((d) => d.id === req.params.id);
    if (!device) return res.status(404).json({ error: 'الجهاز غير موجود' });
    const b = req.body || {};
    if (b.name !== undefined) device.name = cleanStr(b.name, 80);
    if (b.notes !== undefined) device.notes = cleanStr(b.notes, 500);
    if (b.ownerName !== undefined) device.ownerName = cleanStr(b.ownerName, 80);
    if (b.typeLabel !== undefined) device.typeLabel = cleanStr(b.typeLabel, 60);
    if (b.ip !== undefined) device.ip = cleanStr(b.ip, 60);
    if (b.category !== undefined && ['family', 'child', 'guest', 'other'].includes(b.category)) device.category = b.category;
    if (b.known !== undefined) device.known = !!b.known;
    if (b.childId !== undefined) {
      device.childId = b.childId || null;
      if (device.childId) db.children.forEach((c) => { c.deviceIds = (c.deviceIds || []).filter((id) => id !== device.id); });
      const child = db.children.find((c) => c.id === device.childId);
      if (child) {
        child.deviceIds = child.deviceIds || [];
        if (!child.deviceIds.includes(device.id)) child.deviceIds.push(device.id);
        if (device.networkId === child.networkId) device.category = 'child';
      }
    }
    save();
    res.json({ device });
  });

  api.delete('/devices/:id', requireAuth, requireOwner, (req, res) => {
    const db = getDb();
    const idx = db.devices.findIndex((d) => d.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'الجهاز غير موجود' });
    db.devices.splice(idx, 1);
    db.children.forEach((c) => { c.deviceIds = (c.deviceIds || []).filter((id) => id !== req.params.id); });
    save();
    res.json({ ok: true });
  });

  api.get('/devices/:id/visits', requireAuth, (req, res) => {
    const db = getDb();
    const device = db.devices.find((d) => d.id === req.params.id);
    if (!device) return res.status(404).json({ error: 'الجهاز غير موجود' });
    const days = clampNum(req.query.days, 7, 1, 90);
    res.json({ device, visits: deviceVisits(db, device, days).slice(0, 500) });
  });

  api.post('/devices/:id/block', requireAuth, requireOwner, async (req, res) => {
    const db = getDb();
    const device = db.devices.find((d) => d.id === req.params.id);
    if (!device) return res.status(404).json({ error: 'الجهاز غير موجود' });
    const network = db.networks.find((n) => n.id === device.networkId);
    const driver = getDriver(network?.integration?.type);
    if (!driver?.capabilities?.blockDevice) {
      return res.status(409).json({
        error: 'إيقاف اتصال هذه الأجهزة من الراوتر غير مدعوم حاليًا: راوترك الحالي لا يوفر وحدة تكامل موثوقة يمكننا استخدامها. يمكنك إيقافه يدويًا من صفحة إدارة الراوتر أو عبر الوكيل المنزلي إن دعم ميزة الحظر.',
      });
    }
    res.status(409).json({ error: 'وحدة التكامل هذه لا تدعم حظر الأجهزة.' });
  });

  api.get('/devices/:id/timeline', requireAuth, (req, res) => {
    const db = getDb();
    const device = db.devices.find((d) => d.id === req.params.id);
    if (!device) return res.status(404).json({ error: 'الجهاز غير موجود' });
    const events = db.events.filter((e) => e.deviceId === device.id).sort((a, b) => b.ts - a.ts).slice(0, 100);
    res.json({ device, events });
  });

  /* ============ الأطفال ============ */
  function sanitizeList(list) {
    if (!Array.isArray(list)) return [];
    return [...new Set(list.map((d) => normalizeDomain(String(d))).filter(Boolean))].slice(0, 500);
  }

  function normalizeTime(v, def) {
    const m = /^(\d{2}):(\d{2})$/.exec(String(v || ''));
    if (!m) return def;
    const h = Math.min(23, Math.max(0, Number(m[1])));
    const min = Math.min(59, Math.max(0, Number(m[2])));
    return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
  }

  function sanitizeChild(body, existing) {
    const out = existing ? { ...existing } : {};
    if (body.name !== undefined || !existing) out.name = cleanStr(body.name, 80) || 'طفل';
    if (body.age !== undefined || !existing) out.age = clampNum(body.age, 10, 1, 18);
    if (body.level !== undefined || !existing) out.level = LEVELS[body.level] ? body.level : suggestLevel(out.age);
    if (body.networkId !== undefined || !existing) out.networkId = body.networkId || null;
    if (body.deviceIds !== undefined || !existing) out.deviceIds = Array.isArray(body.deviceIds) ? [...new Set(body.deviceIds.map(String))] : [];
    if (body.allowlist !== undefined || !existing) out.allowlist = sanitizeList(body.allowlist || []);
    if (body.blocklist !== undefined || !existing) out.blocklist = sanitizeList(body.blocklist || []);
    if (body.extraBlocked !== undefined || !existing) out.extraBlocked = Array.isArray(body.extraBlocked) ? body.extraBlocked.filter((c) => CATEGORY_LABELS[c]) : [];
    if (body.filteringEnabled !== undefined || !existing) out.filteringEnabled = body.filteringEnabled !== false;
    const sb = body.schedule;
    if (sb !== undefined || !existing) {
      const s = sb || {};
      out.schedule = {
        enabled: !!s.enabled,
        days: { mode: s.days?.mode === 'custom' ? 'custom' : 'weekdays', list: Array.isArray(s.days?.list) ? s.days.list.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6) : [] },
        start: normalizeTime(s.start, '15:00'),
        end: normalizeTime(s.end, '21:00'),
      };
    }
    const bb = body.bedtime;
    if (bb !== undefined || !existing) {
      const b = bb || {};
      out.bedtime = { enabled: !!b.enabled, start: normalizeTime(b.start, '21:30'), end: normalizeTime(b.end, '06:30') };
    }
    if (body.dailyLimitMinutes !== undefined || !existing) out.dailyLimitMinutes = clampNum(body.dailyLimitMinutes, 0, 0, 1440);
    if (body.warnBeforeMinutes !== undefined || !existing) out.warnBeforeMinutes = clampNum(body.warnBeforeMinutes, 0, 0, 60);
    return out;
  }

  function linkChildDevices(db, child) {
    // كل جهاز مرتبط بطفل واحد فقط
    for (const d of db.devices) {
      if (d.networkId !== child.networkId) continue;
      const shouldLink = (child.deviceIds || []).includes(d.id);
      if (shouldLink) {
        d.childId = child.id;
        d.category = 'child';
        d.known = true;
      } else if (d.childId === child.id) {
        d.childId = null;
        if (d.category === 'child') d.category = 'family';
      }
    }
  }

  api.get('/children', requireAuth, (req, res) => {
    const db = getDb();
    const networkId = req.query.networkId ? String(req.query.networkId) : null;
    const children = db.children.filter((c) => !networkId || c.networkId === networkId);
    res.json({
      children: children.map((c) => ({
        ...c,
        levelLabel: LEVELS[c.level]?.label || '',
        levelBlocked: LEVELS[c.level]?.blocked || [],
        devices: db.devices.filter((d) => (c.deviceIds || []).includes(d.id)).map((d) => ({ id: d.id, name: d.name, ip: d.ip, online: d.online })),
        availableDevices: db.devices.filter((d) => d.networkId === c.networkId && !d.isDemo && (!d.childId || d.childId === c.id)).map((d) => ({ id: d.id, name: d.name, ip: d.ip, online: d.online })),
        usageToday: childUsage(db, c, 1),
      })),
      levels: Object.entries(LEVELS).map(([id, l]) => ({ id, ...l })),
      lists: listStatus(),
    });
  });

  api.post('/children', requireAuth, requireOwner, (req, res) => {
    const db = getDb();
    const network = db.networks.find((n) => n.id === req.body?.networkId) || db.networks.find((n) => n.isPrimary) || db.networks[0];
    if (!network) return res.status(400).json({ error: 'أضف شبكة أولًا' });
    const child = { id: uid('c_'), createdAt: now(), ...sanitizeChild({ ...(req.body || {}), networkId: network.id }, null) };
    db.children.push(child);
    linkChildDevices(db, child);
    addEvent(db, { networkId: network.id, type: 'child_added', title: `تمت إضافة ملف حماية: ${child.name}`, detail: `العمر ${child.age} سنة — المستوى: ${LEVELS[child.level].label}`, alert: false });
    save();
    res.status(201).json({ child });
  });

  api.patch('/children/:id', requireAuth, requireOwner, (req, res) => {
    const db = getDb();
    const idx = db.children.findIndex((c) => c.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'ملف الطفل غير موجود' });
    const updated = sanitizeChild(req.body || {}, db.children[idx]);
    if (req.body?.networkId && req.body.networkId !== db.children[idx].networkId) {
      updated.networkId = db.children.some((c) => c.id === req.body.networkId) ? db.children[idx].networkId : req.body.networkId;
    }
    db.children[idx] = updated;
    linkChildDevices(db, updated);
    save();
    res.json({ child: updated });
  });

  api.delete('/children/:id', requireAuth, requireOwner, (req, res) => {
    const db = getDb();
    const idx = db.children.findIndex((c) => c.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'ملف الطفل غير موجود' });
    const [removed] = db.children.splice(idx, 1);
    db.devices.forEach((d) => {
      if (d.childId === removed.id) {
        d.childId = null;
        if (d.category === 'child') d.category = 'family';
      }
    });
    db.visits = db.visits.filter((v) => v.childId !== removed.id);
    save();
    res.json({ ok: true });
  });

  api.get('/children/:id/usage', requireAuth, (req, res) => {
    const db = getDb();
    const child = db.children.find((c) => c.id === req.params.id);
    if (!child) return res.status(404).json({ error: 'ملف الطفل غير موجود' });
    const days = clampNum(req.query.days, 7, 1, 90);
    const from = startOfDay(now(), days - 1);
    const visits = db.visits.filter((v) => v.ts >= from && v.childId === child.id).sort((a, b) => b.ts - a.ts);
    res.json({ child, usage: childUsage(db, child, days), visits: visits.slice(0, 500), limitMinutes: child.dailyLimitMinutes || 0, warnBeforeMinutes: child.warnBeforeMinutes || 0 });
  });

  api.post('/children/:id/test', requireAuth, (req, res) => {
    const db = getDb();
    const child = db.children.find((c) => c.id === req.params.id);
    if (!child) return res.status(404).json({ error: 'ملف الطفل غير موجود' });
    const domain = normalizeDomain(String(req.body?.domain || ''));
    if (!domain) return res.status(400).json({ error: 'أدخل نطاقًا صحيحًا مثل example.com' });
    const verdict = evaluateChildRule(domain, child);
    res.json({ domain, ...verdict, label: categoryLabel(verdict.category), filteringActive: child.filteringEnabled && !!db.agents.find((a) => a.networkId === child.networkId && a.lastSeen && now() - a.lastSeen < 5 * 60 * 1000) });
  });

  /* ============ نشاط التصفح والزيارات ============ */
  api.get('/browsing/summary', requireAuth, (req, res) => {
    const db = getDb();
    const networkId = req.query.networkId ? String(req.query.networkId) : null;
    const days = clampNum(req.query.days, 7, 1, 90);
    const childId = req.query.childId ? String(req.query.childId) : null;
    const from = startOfDay(now(), days - 1);
    const visits = db.visits.filter((v) => v.ts >= from && !v.isDemo && (!networkId || v.networkId === networkId) && (!childId || v.childId === childId));
    const childMap = new Map(db.children.map((c) => [c.id, c.name]));
    const deviceMap = new Map(db.devices.map((d) => [d.id, d.name]));
    const domainMap = new Map();
    const catMap = {};
    const childMapCounts = {};
    for (const v of visits) {
      const cat = v.category || classifyDomain(v.domain);
      catMap[cat] = (catMap[cat] || 0) + 1;
      const entry = domainMap.get(v.domain) || { domain: v.domain, category: cat, count: 0, blocked: 0, lastVisit: 0, devices: new Set(), children: new Set() };
      entry.count += 1;
      if (v.blocked) entry.blocked += 1;
      if (v.ts > entry.lastVisit) entry.lastVisit = v.ts;
      if (v.deviceId && deviceMap.get(v.deviceId)) entry.devices.add(deviceMap.get(v.deviceId));
      if (v.childId && childMap.get(v.childId)) entry.children.add(childMap.get(v.childId));
      domainMap.set(v.domain, entry);
      if (v.childId) {
        childMapCounts[v.childId] = childMapCounts[v.childId] || { childId: v.childId, name: childMap.get(v.childId) || 'طفل', visits: 0, blocked: 0 };
        childMapCounts[v.childId].visits += 1;
        if (v.blocked) childMapCounts[v.childId].blocked += 1;
      }
    }
    const topDomains = [...domainMap.values()].sort((a, b) => b.count - a.count).slice(0, 50).map((d) => ({
      ...d, devices: [...d.devices], children: [...d.children], categoryLabel: categoryLabel(d.category),
    }));
    res.json({
      days,
      visits: visits.sort((a, b) => b.ts - a.ts).slice(0, 500).map((v) => ({ ...v, deviceName: deviceMap.get(v.deviceId) || '', childName: childMap.get(v.childId) || '', categoryLabel: categoryLabel(v.category || classifyDomain(v.domain)) })),
      totals: { visits: visits.length, blocked: visits.filter((v) => v.blocked).length },
      categories: Object.entries(catMap).map(([cat, count]) => ({ cat, label: categoryLabel(cat), count })),
      topDomains,
      byChild: Object.values(childMapCounts),
    });
  });

  api.post('/browsing/visits', requireAuth, requireOwner, (req, res) => {
    // تسجيل زيارة يدويًا من ولي الأمر (اختبار/توثيق)
    const db = getDb();
    const b = req.body || {};
    const network = db.networks.find((n) => n.id === b.networkId) || db.networks.find((n) => n.isPrimary);
    if (!network) return res.status(400).json({ error: 'أضف شبكة أولًا' });
    const domain = normalizeDomain(String(b.domain || ''));
    if (!domain) return res.status(400).json({ error: 'أدخل نطاقًا صحيحًا' });
    const device = db.devices.find((d) => d.id === b.deviceId) || null;
    const child = db.children.find((c) => c.id === (b.childId || device?.childId));
    let blocked = !!b.blocked;
    let category = classifyDomain(domain);
    if (child && !b.blocked) {
      const verdict = evaluateChildRule(domain, child);
      blocked = verdict.blocked;
      category = verdict.category;
    }
    const visit = {
      id: uid('v_'), networkId: network.id, deviceId: device?.id || null, ip: device?.ip || '', childId: child?.id || null,
      domain, category, blocked, ts: now(), source: 'manual',
    };
    db.visits.push(visit);
    if (blocked) addEvent(db, { networkId: network.id, type: 'blocked_site', title: `محاولة وصول لنطاق محظور: ${domain}`, detail: child ? `الطفل: ${child.name}` : '', severity: 'warning' });
    save();
    res.status(201).json({ visit });
  });

  api.get('/browsing/visits', requireAuth, (req, res) => {
    const db = getDb();
    const deviceId = req.query.deviceId ? String(req.query.deviceId) : null;
    const childId = req.query.childId ? String(req.query.childId) : null;
    const limit = clampNum(req.query.limit, 200, 1, 1000);
    const visits = db.visits
      .filter((v) => !v.isDemo && (!deviceId || v.deviceId === deviceId) && (!childId || v.childId === childId))
      .sort((a, b) => b.ts - a.ts).slice(0, limit);
    res.json({ visits: visits.map((v) => ({ ...v, categoryLabel: categoryLabel(v.category) })) });
  });

  api.delete('/browsing/visits', requireAuth, requireOwner, (req, res) => {
    const db = getDb();
    db.visits = [];
    save();
    res.json({ ok: true });
  });

  /* ============ السرعة ============ */
  api.get('/speed/config', (req, res) => {
    res.json({ targets: SPEED_TARGETS, rawDownload: '/api/speed/raw/download', rawUpload: '/api/speed/raw/upload' });
  });

  api.get('/speed/results', requireAuth, (req, res) => {
    const db = getDb();
    const networkId = req.query.networkId ? String(req.query.networkId) : null;
    const days = clampNum(req.query.days, 30, 1, 365);
    const from = startOfDay(now(), days - 1);
    let tests = db.speedTests.filter((t) => !t.isDemo && t.ts >= from && (!networkId || t.networkId === networkId)).sort((a, b) => a.ts - b.ts);
    const all = db.speedTests.filter((t) => !t.isDemo && (!networkId || t.networkId === networkId));
    res.json({
      results: tests,
      summary: {
        count: all.length,
        avgDown: tests.length ? Math.round((tests.reduce((a, t) => a + t.downloadMbps, 0) / tests.length) * 10) / 10 : null,
        avgUp: tests.length ? Math.round((tests.reduce((a, t) => a + t.uploadMbps, 0) / tests.length) * 10) / 10 : null,
        avgPing: tests.length ? Math.round(tests.reduce((a, t) => a + t.pingMs, 0) / tests.length) : null,
        maxDown: tests.length ? Math.max(...tests.map((t) => t.downloadMbps)) : null,
        minDown: tests.length ? Math.min(...tests.map((t) => t.downloadMbps)) : null,
        latest: all.sort((a, b) => b.ts - a.ts)[0] || null,
      },
      config: db.settings.global.schedule,
      threshold: settingsFor(db, networkId || db.networks.find((n) => n.isPrimary)?.id).lowSpeedMbps,
    });
  });

  api.post('/speed/results', requireAuth, (req, res) => {
    const db = getDb();
    const b = req.body || {};
    const network = db.networks.find((n) => n.id === (b.networkId || '')) || db.networks.find((n) => n.isPrimary) || db.networks[0];
    if (!network) return res.status(400).json({ error: 'أضف شبكة أولًا' });
    const downloadMbps = Number(b.downloadMbps);
    const uploadMbps = Number(b.uploadMbps);
    const pingMs = Number(b.pingMs);
    if (![downloadMbps, uploadMbps, pingMs].every((x) => Number.isFinite(x) && x >= 0)) {
      return res.status(400).json({ error: 'بيانات القياس غير صحيحة' });
    }
    const record = recordSpeedTest(network.id, { ...b, downloadMbps, uploadMbps, pingMs, jitterMs: Number(b.jitterMs) || 0 }, b.source === 'scheduled' ? 'scheduled' : 'manual');
    res.status(201).json({ result: record });
  });

  api.post('/speed/test', requireAuth, requireOwner, async (req, res) => {
    // اختبار من جهة الخادم (حقيقي عبر Cloudflare)
    const db = getDb();
    const network = db.networks.find((n) => n.id === (req.body?.networkId || '')) || db.networks.find((n) => n.isPrimary) || db.networks[0];
    if (!network) return res.status(400).json({ error: 'أضف شبكة أولًا' });
    try {
      const record = await runSpeedTestForNetwork(network.id, 'scheduled');
      res.json({ result: record });
    } catch (err) {
      res.status(502).json({ error: `تعذر إجراء اختبار السرعة من الخادم: ${err.message}` });
    }
  });

  api.post('/speed/schedule', requireAuth, requireOwner, (req, res) => {
    const db = getDb();
    const b = req.body || {};
    db.settings.global.schedule = {
      ...db.settings.global.schedule,
      speedEnabled: b.speedEnabled !== undefined ? !!b.speedEnabled : db.settings.global.schedule.speedEnabled,
      speedIntervalMinutes: clampNum(b.speedIntervalMinutes, db.settings.global.schedule.speedIntervalMinutes || 180, 15, 1440),
      routerPollEnabled: b.routerPollEnabled !== undefined ? !!b.routerPollEnabled : db.settings.global.schedule.routerPollEnabled,
      routerPollMinutes: clampNum(b.routerPollMinutes, db.settings.global.schedule.routerPollMinutes || 10, 5, 1440),
    };
    save();
    res.json({ schedule: db.settings.global.schedule });
  });

  api.post('/speed/threshold', requireAuth, requireOwner, (req, res) => {
    const db = getDb();
    const network = db.networks.find((n) => n.id === (req.body?.networkId || '')) || db.networks.find((n) => n.isPrimary) || db.networks[0];
    if (!network) return res.status(400).json({ error: 'أضف شبكة أولًا' });
    const s = settingsFor(db, network.id);
    s.lowSpeedMbps = clampNum(req.body?.lowSpeedMbps, 5, 1, 1000);
    save();
    res.json({ threshold: s.lowSpeedMbps });
  });

  // بديل القياس عبر الخادم (نقاط مجانية داخل نفس النطاق لتجاوز أي حجب للمتصفح)
  api.get('/speed/raw/download', (req, res) => {
    const bytes = clampNum(req.query.bytes, 1000000, 0, 25_000_000);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Content-Length', String(bytes));
    let sent = 0;
    const chunk = crypto.randomBytes(Math.min(65536, bytes || 1));
    const write = () => {
      while (sent < bytes) {
        if (sent + chunk.length > bytes) {
          res.end(chunk.subarray(0, bytes - sent));
          sent = bytes;
          return;
        }
        sent += chunk.length;
        if (!res.write(chunk)) {
          res.once('drain', write);
          return;
        }
      }
      res.end();
    };
    write();
  });

  api.post('/speed/raw/upload', express.raw({ type: '*/*', limit: '30mb' }), (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.json({ bytes: req.body ? req.body.length : 0 });
  });

  /* ============ التحسين ============ */
  api.get('/optimize', requireAuth, (req, res) => {
    const db = getDb();
    const network = db.networks.find((n) => n.id === (req.query.networkId || '')) || db.networks.find((n) => n.isPrimary) || db.networks[0];
    if (!network) return res.json({ recommendations: [], message: 'أضف شبكة أولًا' });
    res.json(buildOptimize(db, network));
  });

  /* ============ الإعدادات ============ */
  api.get('/settings', requireAuth, (req, res) => {
    const db = getDb();
    res.json({ global: db.settings.global, networks: db.settings.networks });
  });

  api.patch('/settings', requireAuth, requireOwner, (req, res) => {
    const db = getDb();
    const b = req.body || {};
    const g = db.settings.global;
    if (b.probeUrl !== undefined && /^https?:\/\//.test(String(b.probeUrl))) g.probeUrl = cleanStr(b.probeUrl, 300);
    if (b.alerts && typeof b.alerts === 'object') {
      for (const key of Object.keys(g.alerts)) {
        if (b.alerts[key] !== undefined) g.alerts[key] = !!b.alerts[key];
      }
    }
    if (b.schedule && typeof b.schedule === 'object') {
      g.schedule = {
        speedEnabled: b.schedule.speedEnabled !== undefined ? !!b.schedule.speedEnabled : g.schedule.speedEnabled,
        speedIntervalMinutes: clampNum(b.schedule.speedIntervalMinutes, g.schedule.speedIntervalMinutes || 180, 15, 1440),
        routerPollEnabled: b.schedule.routerPollEnabled !== undefined ? !!b.schedule.routerPollEnabled : g.schedule.routerPollEnabled,
        routerPollMinutes: clampNum(b.schedule.routerPollMinutes, g.schedule.routerPollMinutes || 10, 5, 1440),
      };
    }
    save();
    res.json({ global: g });
  });

  api.patch('/settings/networks/:networkId', requireAuth, requireOwner, (req, res) => {
    const db = getDb();
    const s = settingsFor(db, req.params.networkId);
    if (req.body?.lowSpeedMbps !== undefined) s.lowSpeedMbps = clampNum(req.body.lowSpeedMbps, 5, 1, 1000);
    save();
    res.json(s);
  });

  /* ============ التنبيهات والأحداث ============ */
  api.get('/alerts', requireAuth, (req, res) => {
    const db = getDb();
    const networkId = req.query.networkId ? String(req.query.networkId) : null;
    const onlyAlerts = req.query.onlyAlerts !== '0';
    const limit = clampNum(req.query.limit, 100, 1, 500);
    let evs = db.events.filter((e) => !e.isDemo && (!networkId || e.networkId === networkId) && (!onlyAlerts || e.alert));
    evs = evs.sort((a, b) => b.ts - a.ts);
    res.json({
      alerts: evs.slice(0, limit),
      events: db.events.filter((e) => !e.isDemo && (!networkId || e.networkId === networkId)).sort((a, b) => b.ts - a.ts).slice(0, limit),
      unread: evs.filter((e) => !e.read).length,
    });
  });

  api.post('/alerts/read', requireAuth, (req, res) => {
    const db = getDb();
    const b = req.body || {};
    const ids = Array.isArray(b.ids) ? new Set(b.ids) : null;
    for (const e of db.events) {
      if (e.isDemo) continue;
      if (b.all || (ids && ids.has(e.id))) e.read = true;
    }
    save();
    res.json({ ok: true });
  });

  api.get('/events', requireAuth, (req, res) => {
    const db = getDb();
    const networkId = req.query.networkId ? String(req.query.networkId) : null;
    const limit = clampNum(req.query.limit, 100, 1, 500);
    const days = req.query.days ? clampNum(req.query.days, 30, 1, 365) : null;
    const from = days ? startOfDay(now(), days - 1) : 0;
    const events = db.events
      .filter((e) => !e.isDemo && (!networkId || e.networkId === networkId) && e.ts >= from)
      .sort((a, b) => b.ts - a.ts).slice(0, limit);
    res.json({ events });
  });

  /* ============ التقارير ============ */
  api.get('/reports', requireAuth, (req, res) => {
    const db = getDb();
    const network = db.networks.find((n) => n.id === (req.query.networkId || '')) || db.networks.find((n) => n.isPrimary) || db.networks[0];
    if (!network) return res.status(400).json({ error: 'أضف شبكة أولًا' });
    const period = ['daily', 'weekly', 'monthly'].includes(req.query.period) ? req.query.period : 'weekly';
    res.json(buildReport(db, network, period));
  });

  api.get('/reports/export', requireAuth, (req, res) => {
    const db = getDb();
    const network = db.networks.find((n) => n.id === (req.query.networkId || '')) || db.networks.find((n) => n.isPrimary) || db.networks[0];
    if (!network) return res.status(400).json({ error: 'أضف شبكة أولًا' });
    const period = ['daily', 'weekly', 'monthly'].includes(req.query.period) ? req.query.period : 'weekly';
    const format = req.query.format === 'csv' ? 'csv' : 'json';
    const report = buildReport(db, network, period);
    if (format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="home-guardian-report-${period}.csv"`);
      return res.send(reportCsv(report));
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="home-guardian-report-${period}.json"`);
    res.send(JSON.stringify(report, null, 2));
  });

  /* ============ استكمال الإعدادات ============ */
  api.get('/setup/checklist', requireAuth, (req, res) => {
    const db = getDb();
    const network = db.networks.find((n) => n.id === (req.query.networkId || '')) || db.networks.find((n) => n.isPrimary) || db.networks[0];
    if (!network) {
      return res.json({ percent: 0, items: [{ id: 'network', title: 'إنشاء الشبكة الأساسية', done: false, optional: false, skipped: false, hint: 'أضف شبكة منزلية أولى' }] });
    }
    const devices = networkDevices(db, network.id).filter((d) => !d.isDemo);
    const children = db.children.filter((c) => c.networkId === network.id);
    const linked = children.filter((c) => (c.deviceIds || []).length > 0);
    const agents = db.agents.filter((a) => a.networkId === network.id);
    const activeAgent = agents.find((a) => a.lastSeen && now() - a.lastSeen < 5 * 60 * 1000);
    const cache = db.routerCache[network.id] || {};
    const skip = settingsFor(db, network.id).skipSetup || {};
    const tests = db.speedTests.filter((s) => s.networkId === network.id && !s.isDemo);
    const items = [
      { id: 'router-data', title: 'إضافة بيانات الراوتر', hint: 'اسم شركة الراوتر وعنوان صفحة الإدارة', done: !!(network.routerBrand && network.adminUrl && network.ssid), optional: false },
      { id: 'integration', title: 'ربط تكامل الراوتر أو الوكيل المنزلي', hint: 'TR-064 أو الوكيل المنزلي (وإلا يعمل التطبيق أدناه جزئيًا)', done: (network.integration?.type && network.integration.type !== 'none') || !!activeAgent, optional: true },
      { id: 'discovery', title: 'التعرف على الأجهزة', hint: 'اضغط «فحص الشبكة الآن» مع وجود الوكيل أو الراوتر', done: devices.length > 0, optional: false },
      { id: 'name-devices', title: 'تسمية الأجهزة وربطها بأصحابها', hint: 'عدّل الأجهزة غير المسمّاة', done: devices.some((d) => d.name && d.category !== 'other') && devices.every((d) => d.known), optional: true },
      { id: 'children', title: 'إضافة ملفات الأطفال', hint: 'حتى الأجهزة الصغيرة في أي سن', done: children.length > 0, optional: false },
      { id: 'link-devices', title: 'ربط أجهزة الأطفال بالملفات', hint: 'كل ملف طفل يحتاج جهازه المرتبط', done: linked.length > 0 && linked.length === children.length, optional: children.length === 0 },
      { id: 'rules', title: 'إعداد قواعد الحماية', hint: 'مستوى العمر + القوائم المخصصة', done: children.some((c) => c.filteringEnabled), optional: children.length === 0 },
      { id: 'schedules', title: 'إعداد أوقات الاستخدام والنوم', hint: 'جدول يومي وساعات النوم', done: children.some((c) => c.schedule?.enabled || c.bedtime?.enabled), optional: children.length === 0 },
      { id: 'alerts', title: 'تفعيل التنبيهات', hint: 'تنبيهات الأجهزة الجديدة والفلترة والسرعة', done: Object.values(db.settings.global.alerts || {}).some(Boolean), optional: false },
      { id: 'reports', title: 'إعداد التقارير', hint: 'إجراء اختبار سرعة واحد على الأقل', done: tests.length > 0, optional: true },
      { id: 'other-networks', title: 'إضافة شبكات أخرى (اختياري)', hint: 'مثل شبكة منزل الوالدة', done: db.networks.length > 1, optional: true },
    ];
    const required = items.filter((i) => !i.optional);
    const effective = items.map((i) => ({ ...i, skipped: !!skip[i.id] && !i.done }));
    const doneCount = required.filter((i) => i.done || skip[i.id]).length;
    const percent = Math.round((doneCount / Math.max(1, required.length)) * 100);
    res.json({ networkId: network.id, percent, items: effective, routerCache: { ok: !!cache.ok, error: cache.error || '' }, activeAgent: !!activeAgent });
  });

  api.post('/setup/:networkId/skip', requireAuth, requireOwner, (req, res) => {
    const db = getDb();
    const network = db.networks.find((n) => n.id === req.params.networkId);
    if (!network) return res.status(404).json({ error: 'الشبكة غير موجودة' });
    const s = settingsFor(db, network.id);
    s.skipSetup = s.skipSetup || {};
    s.skipSetup[cleanStr(req.body?.id, 60)] = req.body?.skip !== false;
    save();
    res.json({ skipSetup: s.skipSetup });
  });

  api.get('/setup/first-run', (req, res) => {
    const db = getDb();
    res.json({
      needsFirstSetup: db.users.length === 0,
      hasNetwork: db.networks.length > 0,
      networkName: db.networks.find((n) => n.isPrimary)?.name || '',
    });
  });

  /* ============ النسخ الاحتياطي والخصوصية ============ */
  api.get('/backup/export', requireAuth, requireOwner, (req, res) => {
    const db = getDb();
    const payload = {
      app: 'حارس البيت',
      exportedAt: new Date().toISOString(),
      version: 1,
      data: { ...db, sessions: [], users: db.users },
    };
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="home-guardian-backup.json"');
    res.send(JSON.stringify(payload, null, 1));
  });

  api.post('/backup/import', requireAuth, requireOwner, (req, res) => {
    const payload = req.body || {};
    if (!payload.data || typeof payload.data !== 'object' || !Array.isArray(payload.data.networks)) {
      return res.status(400).json({ error: 'ملف النسخة الاحتياطية غير صحيح' });
    }
    replaceDb(payload.data);
    res.json({ ok: true, message: 'تم استيراد النسخة الاحتياطية (ستحتاج لتسجيل الدخول مرة أخرى)' });
  });

  api.post('/data/wipe', requireAuth, requireOwner, (req, res) => {
    const db = getDb();
    const what = req.body?.what || 'logs';
    const result = {};
    if (what === 'devices' || what === 'all') {
      result.devices = db.devices.length;
      db.devices = [];
      db.children.forEach((c) => { c.deviceIds = []; });
    }
    if (what === 'logs' || what === 'all') {
      result.events = db.events.length;
      result.visits = db.visits.length;
      result.speedTests = db.speedTests.length;
      result.wifiScans = db.wifiScans.length;
      result.dnsReports = db.dnsReports.length;
      db.events = [];
      db.visits = [];
      db.speedTests = [];
      db.wifiScans = [];
      db.dnsReports = [];
      db.seededDemo = false;
    }
    if (what === 'all') {
      db.children = [];
      db.agents = [];
      db.routerCache = {};
    }
    save();
    res.json({ ok: true, removed: result });
  });

  /* ============ بيانات الاختبار ============ */
  api.post('/demo/seed', requireAuth, requireOwner, (req, res) => {
    const db = getDb();
    const network = db.networks.find((n) => n.id === (req.body?.networkId || '')) || db.networks.find((n) => n.isPrimary) || db.networks[0];
    if (!network) return res.status(400).json({ error: 'أضف شبكة أولًا' });
    if (db.devices.some((d) => d.isDemo && d.networkId === network.id)) return res.status(409).json({ error: 'بيانات الاختبار موجودة بالفعل' });
    seedDemo(db, network);
    save();
    res.json({ ok: true, message: 'تمت إضافة بيانات اختبار (موسومة بوضوح ولا تختلط بالأجهزة الحقيقية)' });
  });

  api.post('/demo/clear', requireAuth, requireOwner, (req, res) => {
    const db = getDb();
    db.devices = db.devices.filter((d) => !d.isDemo);
    db.events = db.events.filter((e) => !e.isDemo);
    db.visits = db.visits.filter((v) => !v.isDemo);
    db.speedTests = db.speedTests.filter((s) => !s.isDemo);
    db.meta.lastSpeedRunAt = db.speedTests.sort((a, b) => b.ts - a.ts)[0]?.ts || 0;
    db.seededDemo = false;
    save();
    res.json({ ok: true });
  });

  /* ============ قوائم الحجب ============ */
  api.get('/blocklists/status', requireAuth, (req, res) => res.json({ lists: listStatus() }));
  api.post('/blocklists/refresh', requireAuth, requireOwner, async (req, res) => {
    try {
      const result = await refreshLists();
      res.json({ ok: true, status: listStatus(), result });
    } catch (err) {
      res.status(502).json({ error: `تعذر تحديث القوائم المجانية: ${err.message}. لا تزال القوائم المدمجة تعمل.` });
    }
  });

  /* ============ الوكيل المنزلي ============ */
  function publicAgent(a, withToken = false) {
    const out = {
      id: a.id, name: a.name, networkId: a.networkId, createdAt: a.createdAt, lastSeen: a.lastSeen || 0,
      online: !!(a.lastSeen && now() - a.lastSeen < 60 * 1000),
      capabilities: a.capabilities || [], system: a.system || {}, hostCount: (a.lastHosts || []).length,
      hostCountAt: a.lastHostsAt || 0, version: a.version || '',
      scanPending: !!(a.requestScanAt && a.requestScanAt > (a.scanAckAt || 0)),
    };
    if (withToken) out.token = a.token;
    return out;
  }

  function agentAuth(req, res, next) {
    const header = String(req.headers.authorization || '');
    const token = header.replace(/^Bearer\s+/i, '').trim();
    const db = getDb();
    const agent = db.agents.find((a) => a.token === token);
    if (!agent) return res.status(401).json({ error: 'رمز الوكيل غير صحيح' });
    agent.lastSeen = now();
    req.agent = agent;
    next();
  }

  api.get('/agents', requireAuth, (req, res) => {
    const db = getDb();
    const networkId = req.query.networkId ? String(req.query.networkId) : null;
    res.json({ agents: db.agents.filter((a) => !networkId || a.networkId === networkId).map(publicAgent) });
  });

  api.post('/agents', requireAuth, requireOwner, (req, res) => {
    const db = getDb();
    const network = db.networks.find((n) => n.id === (req.body?.networkId || '')) || db.networks.find((n) => n.isPrimary) || db.networks[0];
    if (!network) return res.status(400).json({ error: 'أضف شبكة أولًا' });
    const agent = {
      id: uid('a_'), networkId: network.id, name: cleanStr(req.body?.name, 80) || 'وكيل منزلي',
      token: 'hg_' + crypto.randomBytes(24).toString('hex'), createdAt: now(), lastSeen: 0, capabilities: [], system: {}, lastHosts: [], version: '',
    };
    db.agents.push(agent);
    save();
    res.status(201).json({ agent: publicAgent(agent, true) });
  });

  api.delete('/agents/:id', requireAuth, requireOwner, (req, res) => {
    const db = getDb();
    db.agents = db.agents.filter((a) => a.id !== req.params.id);
    save();
    res.json({ ok: true });
  });

  api.post('/agent/heartbeat', agentAuth, (req, res) => {
    const agent = req.agent;
    const b = req.body || {};
    if (b.name) agent.name = cleanStr(b.name, 80);
    if (b.version) agent.version = cleanStr(b.version, 40);
    if (Array.isArray(b.capabilities)) agent.capabilities = b.capabilities.map(String).slice(0, 20);
    if (b.system && typeof b.system === 'object') agent.system = { dnsServers: Array.isArray(b.system.dnsServers) ? b.system.dnsServers.map(String).slice(0, 6) : [], gateway: cleanStr(b.system.gateway, 80), platform: cleanStr(b.system.platform, 80), routerModel: cleanStr(b.system.routerModel, 80), intervalSec: clampNum(b.system.intervalSec, 30, 5, 600) };
    save();
    res.json({
      ok: true,
      networkId: agent.networkId,
      networkName: getDb().networks.find((n) => n.id === agent.networkId)?.name || '',
      pollSec: clampNum(b.system?.intervalSec, 30, 5, 600),
      fastPollSec: 4,
      requestScan: !!(agent.requestScanAt && agent.requestScanAt > (agent.scanAckAt || 0)),
      serverTime: now(),
    });
  });

  api.post('/agent/discover', agentAuth, (req, res) => {
    const db = getDb();
    const agent = req.agent;
    const hosts = Array.isArray(req.body?.hosts) ? req.body.hosts.slice(0, 300) : [];
    agent.lastHosts = hosts.map((h) => ({ ip: cleanStr(h.ip, 60), mac: normalizeMac(h.mac || ''), hostname: cleanStr(h.hostname, 120), active: h.active !== false })).filter((h) => h.ip || h.mac);
    agent.lastHostsAt = now();
    if (agent.requestScanAt) agent.scanAckAt = agent.lastHostsAt;
    const result = mergeDiscovered(db, agent.networkId, agent.lastHosts, 'agent');
    save();
    res.json({ ok: true, added: result.added.length, updated: result.updated.length, total: agent.lastHosts.length });
  });

  api.post('/agent/wifi-scan', agentAuth, (req, res) => {
    const db = getDb();
    const agent = req.agent;
    const aps = Array.isArray(req.body?.aps) ? req.body.aps.slice(0, 200) : [];
    const entry = {
      id: uid('w_'), networkId: agent.networkId, agentId: agent.id, ts: now(),
      aps: aps.map((a) => ({
        ssid: cleanStr(a.ssid, 80) || '(مخفي)', bssid: normalizeMac(a.bssid || ''), band: a.band === '5GHz' ? '5GHz' : '2.4GHz',
        channel: clampNum(a.channel, 1, 1, 165), rssi: clampNum(a.rssi, -70, -110, 0),
      })),
    };
    db.wifiScans.push(entry);
    if (db.wifiScans.length > 50) db.wifiScans.splice(0, db.wifiScans.length - 50);
    agent.system = { ...(agent.system || {}), wifiScannedAt: entry.ts };
    save();
    res.json({ ok: true, ts: entry.ts, count: entry.aps.length });
  });

  api.post('/agent/visits', agentAuth, (req, res) => {
    const db = getDb();
    const agent = req.agent;
    const network = db.networks.find((n) => n.id === agent.networkId);
    if (!network) return res.json({ ok: true, accepted: 0 });
    const incoming = Array.isArray(req.body?.visits) ? req.body.visits.slice(0, 2000) : [];
    let added = 0;
    let blocked = 0;
    const usageAlerts = new Map();
    for (const raw of incoming) {
      const domain = normalizeDomain(String(raw.domain || ''));
      if (!domain) continue;
      const ip = cleanStr(raw.ip, 60);
      const device = db.devices.find((d) => d.networkId === agent.networkId && d.ip === ip) || null;
      const child = db.children.find((c) => c.id === (device?.childId || raw.childId)) || null;
      let verdict = { blocked: !!raw.blocked, category: classifyDomain(domain) };
      if (child && raw.blockedByRule) {
        verdict = evaluateChildRule(domain, child);
      } else if (child && !raw.blocked) {
        verdict = evaluateChildRule(domain, child);
      }
      const blockedVisit = !!raw.blocked || verdict.blocked;
      const ts = Number(raw.ts) || now();
      db.visits.push({
        id: uid('v_'), networkId: agent.networkId, deviceId: device?.id || null, ip, childId: child?.id || null,
        domain, category: verdict.category || classifyDomain(domain), blocked: blockedVisit, ts, source: 'agent',
        reason: raw.reason ? cleanStr(raw.reason, 40) : verdict.reason || '',
      });
      added += 1;
      if (blockedVisit) {
        blocked += 1;
        const lastBlocked = db.events.find((e) => e.networkId === agent.networkId && e.type === 'blocked_site' && e.domain === domain && now() - e.ts < 15 * 60 * 1000);
        if (!lastBlocked) {
          addEvent(db, {
            networkId: agent.networkId, type: 'blocked_site', domain,
            title: `محاولة وصول لنطاق محظور: ${domain}`,
            detail: `${child ? `الطفل: ${child.name} — ` : ''}الجهاز: ${device?.name || ip || 'غير معروف'} — السبب: ${raw.reason === 'bedtime' ? 'ساعات النوم' : raw.reason === 'schedule' ? 'خارج جدول الاستخدام' : 'قاعدة حجب'}`,
            severity: 'warning', deviceId: device?.id || null,
          });
        }
      }
      if (child && child.dailyLimitMinutes > 0) {
        const todayKey = new Date(startOfDay(now(), 0)).toISOString().slice(0, 10);
        if (!usageAlerts.has(todayKey + child.id)) {
          const usage = childUsage(db, child, 1);
          if (usage.todayMinutes > child.dailyLimitMinutes) {
            const already = db.events.find((e) => e.networkId === agent.networkId && e.type === 'usage_limit' && e.childId === child.id && e.ts >= startOfDay(now(), 0));
            if (!already) {
              addEvent(db, {
                networkId: agent.networkId, type: 'usage_limit', childId: child.id,
                title: `تجاوز وقت الاستخدام اليومي: ${child.name}`,
                detail: `المستخدم ${usage.todayMinutes} دقيقة من حد ${child.dailyLimitMinutes} دقيقة`,
                severity: 'warning',
              });
            }
            usageAlerts.set(todayKey + child.id, true);
          }
        }
      }
    }
    if (db.visits.length > 6000) db.visits.splice(0, db.visits.length - 6000);
    save();
    res.json({ ok: true, accepted: added, blocked });
  });

  api.post('/agent/system', agentAuth, (req, res) => {
    const db = getDb();
    const agent = req.agent;
    const b = req.body || {};
    const dnsServers = Array.isArray(b.dnsServers) ? b.dnsServers.map(String).filter((s) => /^(\d{1,3}\.){3}\d{1,3}$|^[0-9a-f:]+$/i.test(s)).slice(0, 6) : [];
    const entry = {
      id: uid('dns_'), networkId: agent.networkId, agentId: agent.id, ts: now(),
      dnsServers, gateway: cleanStr(b.gateway, 60), routerModel: cleanStr(b.routerModel, 80),
    };
    db.dnsReports.push(entry);
    if (db.dnsReports.length > 50) db.dnsReports.splice(0, db.dnsReports.length - 50);
    agent.system = { ...(agent.system || {}), dnsServers: entry.dnsServers, gateway: entry.gateway || agent.system?.gateway || '', routerModel: entry.routerModel || agent.system?.routerModel || '' };
    save();
    res.json({ ok: true });
  });

  api.get('/agent/filter-rules', agentAuth, async (req, res) => {
    const db = getDb();
    const agent = req.agent;
    const children = db.children.filter((c) => c.networkId === agent.networkId);
    const bundle = rulesBundle(children);
    const ipsByChild = {};
    for (const child of children) {
      const devices = db.devices.filter((d) => d.networkId === agent.networkId && (child.deviceIds || []).includes(d.id) && d.ip);
      ipsByChild[child.id] = devices.map((d) => d.ip);
    }
    const childSettings = {};
    for (const c of children) {
      childSettings[c.id] = { dailyLimitMinutes: c.dailyLimitMinutes || 0, schedule: c.schedule || {}, bedtime: c.bedtime || {}, ips: ipsByChild[c.id] || [] };
    }
    const payload = JSON.stringify({ ...bundle, childSettings });
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    if (String(req.headers['accept-encoding'] || '').includes('gzip')) {
      const gz = await new Promise((resolve, reject) => {
        import('node:zlib').then((zlib) => zlib.gzip(payload, (err, buf) => (err ? reject(err) : resolve(buf))));
      });
      res.setHeader('Content-Encoding', 'gzip');
      return res.send(gz);
    }
    res.send(payload);
  });

  api.post('/agent/command-result', agentAuth, (req, res) => {
    const db = getDb();
    const b = req.body || {};
    addEvent(db, {
      networkId: req.agent.networkId, type: 'agent_event',
      title: cleanStr(b.title, 160) || 'حدث من الوكيل المنزلي', detail: cleanStr(b.detail, 400), severity: 'info', alert: false,
    });
    save();
    res.json({ ok: true });
  });

  /* ============ موقوتات/فشل الوكيل ============ */
  api.post('/networks/:id/agent-scan-request', requireAuth, requireOwner, (req, res) => {
    const network = findNetwork(req, res);
    if (!network) return;
    const db = getDb();
    const agent = db.agents.find((a) => a.networkId === network.id);
    if (!agent) return res.json({ ok: false, message: 'لا يوجد وكيل منزلي مرتبط بهذه الشبكة' });
    agent.requestScanAt = now();
    save();
    res.json({ ok: true, message: 'سيطلب الوكيل مسحًا عند اتصاله القادم إن كان يدعم ذلك' });
  });

  app.use('/api', api);
  app.locals.apiRouter = api;
  return api;
}

export { registerApi as default };
export { dataDir };
