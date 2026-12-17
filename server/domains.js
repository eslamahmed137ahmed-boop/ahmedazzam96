import fs from 'node:fs';
import path from 'node:path';
import { dataDir } from './store.js';

/* تصنيفات المواقع وحماية الأطفال — قوائم منسّقة يدويًا + قوائم مجانية مفتوحة المصدر */

export const CATEGORY_LABELS = {
  adult: 'محتوى للبالغين',
  gambling: 'مقامرة ورهان',
  phishing: 'تصيد واحتيال',
  malware: 'برمجيات ضارة',
  social: 'شبكات تواصل اجتماعي',
  video: 'فيديو وبث',
  gaming: 'ألعاب',
  ads: 'إعلانات وتتبع',
  education: 'تعليمي',
  news: 'أخبار',
  shopping: 'تسوق',
  work: 'عمل وأدوات',
  unknown: 'غير معروف',
};

export const LEVELS = {
  strict: {
    label: 'صارم (مناسب حتى 10 سنوات)',
    description: 'يحجب المحتوى غير المناسب والتواصل الاجتماعي والفيديو والألعاب والإعلانات',
    blocked: ['adult', 'gambling', 'phishing', 'malware', 'social', 'video', 'gaming', 'ads'],
  },
  balanced: {
    label: 'متوازن (مناسب 11 إلى 13 سنة)',
    description: 'يحجب المحتوى غير المناسب والتواصل الاجتماعي والإعلانات ويسمح بالفيديو والألعاب التعليمية',
    blocked: ['adult', 'gambling', 'phishing', 'malware', 'social', 'ads'],
  },
  teen: {
    label: 'مرن (14 سنة وأكثر)',
    description: 'يحجب المحتوى الضار والتصيد والمقامرة فقط',
    blocked: ['adult', 'gambling', 'phishing', 'malware'],
  },
};

export function suggestLevel(age) {
  const a = Number(age) || 0;
  if (a <= 10) return 'strict';
  if (a <= 13) return 'balanced';
  return 'teen';
}

const CURATED = {
  adult: [
    'pornhub.com', 'xvideos.com', 'xnxx.com', 'xhamster.com', 'redtube.com', 'youporn.com', 'onlyfans.com',
    'chaturbate.com', 'stripchat.com', 'livejasmin.com', 'brazzers.com', 'spankbang.com', 'eporner.com',
    'beeg.com', 'txxx.com', 'hqporner.com', 'hanime.tv', 'nhentai.net', 'rule34.xxx', 'xvidzz.com',
    'porn.com', 'sex.com', 'cam4.com', 'bongacams.com', 'hentaihaven.xxx', 'javhd.com',
  ],
  gambling: [
    'bet365.com', '1xbet.com', 'betway.com', 'williamhill.com', 'pokerstars.com', '888casino.com',
    'stake.com', 'melbet.com', '22bet.com', 'betfair.com', 'bwin.com', 'unibet.com', 'parimatch.com',
    'marathonbet.com', '1xbet.eg', 'bet9ja.com', 'casino.com', 'jackpotcity.com', 'royalvegas.com',
  ],
  phishing: ['phishing-test.invalid.example', 'paypal-secure-login.com', 'apple-id-verify.net', 'bank-verify-account.com'],
  malware: ['malware-test.invalid.example'],
  social: [
    'facebook.com', 'instagram.com', 'tiktok.com', 'snapchat.com', 'x.com', 'twitter.com', 'threads.net',
    'reddit.com', 'pinterest.com', 'telegram.org', 'discord.com', 'tumblr.com', 'vk.com', 'badoo.com',
    'omegle.com', 'talkwithstranger.com', 'likee.video', 'kwai.com',
  ],
  video: [
    'youtube.com', 'netflix.com', 'shahid.net', 'dailymotion.com', 'twitch.tv', 'primevideo.com',
    'vimeo.com', 'anghami.com', 'osnplus.com', 'yallashoot.com', 'vkontakte.ru', 'iq.com',
  ],
  gaming: [
    'roblox.com', 'fortnite.com', 'epicgames.com', 'steampowered.com', 'store.steampowered.com',
    'miniclip.com', 'poki.com', 'crazygames.com', 'friv.com', 'y8.com', 'agar.io', 'discord.gg',
  ],
  ads: [
    'doubleclick.net', 'googlesyndication.com', 'adservice.google.com', 'taboola.com', 'outbrain.com',
    'adnxs.com', 'criteo.com', 'popads.net', 'propellerads.com', 'adcolony.com', 'applovin.com',
    'unityads.unity3d.com', 'scorecardresearch.com', 'quantserve.com', 'adform.net',
  ],
  education: [
    'khanacademy.org', 'coursera.org', 'edx.org', 'udemy.com', 'duolingo.com', 'wikipedia.org',
    'scratch.mit.edu', 'code.org', 'mathplayground.com', 'starfall.com', 'abcya.com', 'kiddle.co',
    'classroom.google.com', 'teams.microsoft.com', 'nagwa.com', 'edraak.org', 'rwaq.org',
    'almentor.net', 'natgeokids.com', 'britannica.com', 'madrasa.org', 'madrasati.sa',
  ],
  news: [
    'bbc.com', 'cnn.com', 'aljazeera.net', 'skynewsarabia.com', 'youm7.com', 'masrawy.com',
    'almasryalyoum.com', 'arabnews.com', 'reuters.com', 'akhbarak.net',
  ],
  shopping: [
    'amazon.com', 'amazon.eg', 'noon.com', 'jumia.com.eg', 'aliexpress.com', 'ebay.com', 'shein.com',
    'namshi.com', 'olx.com.eg', 'dubizzle.com.eg',
  ],
  work: [
    'google.com', 'gmail.com', 'drive.google.com', 'docs.google.com', 'microsoft.com', 'office.com',
    'outlook.com', 'dropbox.com', 'zoom.us', 'meet.google.com', 'github.com', 'notion.so', 'canva.com',
  ],
};

const CURATED_SETS = {};
for (const [cat, list] of Object.entries(CURATED)) CURATED_SETS[cat] = new Set(list);

/* ---------------- القوائم المجانية القابلة للتحديث ---------------- */

const LIST_SOURCES = [
  {
    id: 'adult',
    label: 'محتوى للبالغين والمقامرة (StevenBlack hosts)',
    url: 'https://raw.githubusercontent.com/StevenBlack/hosts/master/alternates/gambling-porn/hosts',
    category: 'adult',
  },
  {
    id: 'phishing',
    label: 'مواقع التصيد (Phishing Army)',
    url: 'https://phishing.army/download/phishing_army_blocklist_extended.txt',
    category: 'phishing',
  },
  {
    id: 'malware',
    label: 'برمجيات ضارة (URLhaus Malware Filter)',
    url: 'https://malware-filter.gitlab.io/malware-filter/urlhaus-filter-hosts.txt',
    category: 'malware',
  },
];

const LIST_FILE = () => path.join(dataDir(), 'blocklists.json');

let fetched = null;

export function loadFetched() {
  if (fetched) return fetched;
  fetched = { updatedAt: null, sets: { adult: new Set(), phishing: new Set(), malware: new Set() }, counts: {}, sources: LIST_SOURCES.map((s) => ({ id: s.id, label: s.label, url: s.url, count: 0 })) };
  try {
    const raw = fs.readFileSync(LIST_FILE(), 'utf8');
    const data = JSON.parse(raw);
    fetched.updatedAt = data.updatedAt || null;
    fetched.counts = data.counts || {};
    for (const key of Object.keys(fetched.sets)) {
      fetched.sets[key] = new Set(data.lists?.[key] || []);
    }
    if (Array.isArray(data.sources)) fetched.sources = data.sources;
  } catch {
    /* لا توجد قوائم محفوظة بعد */
  }
  return fetched;
}

export function listStatus() {
  const f = loadFetched();
  return {
    updatedAt: f.updatedAt,
    counts: { adult: f.sets.adult.size, phishing: f.sets.phishing.size, malware: f.sets.malware.size },
    sources: f.sources,
  };
}

export function normalizeDomain(input) {
  let d = String(input || '').trim().toLowerCase();
  if (!d) return '';
  if (d.startsWith('http://') || d.startsWith('https://')) {
    try {
      d = new URL(d).hostname;
    } catch {
      /* اتركه كما هو */
    }
  }
  d = d.replace(/\.$/, '').replace(/^www\./, '');
  if (d.split('.').length < 2) return '';
  if (/^\d+\.\d+\.\d+\.\d+$/.test(d)) return d;
  if (!/^[a-z0-9.-]+$/.test(d)) return '';
  return d;
}

function parseHostsList(text) {
  const out = new Set();
  for (let line of String(text).split(/\r?\n/)) {
    line = line.trim();
    if (!line || line.startsWith('#') || line.startsWith('!') || line.startsWith('//')) continue;
    const parts = line.split(/\s+/);
    let candidate = null;
    if (/^(0\.0\.0\.0|127\.0\.0\.1|::|::1)$/.test(parts[0])) {
      candidate = parts[1];
    } else if (parts.length === 1) {
      candidate = parts[0];
    }
    if (!candidate) continue;
    const d = normalizeDomain(candidate);
    if (!d) continue;
    if (/(^|\.)(localhost|local|invalid|example\.com|example\.org)$/.test(d)) continue;
    out.add(d);
  }
  return out;
}

export async function refreshLists() {
  const f = loadFetched();
  const results = [];
  for (const source of LIST_SOURCES) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 25000);
      const res = await fetch(source.url, { signal: controller.signal, headers: { 'user-agent': 'HomeGuardian/1.0 (+self-hosted family filter)' } });
      clearTimeout(timer);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      const set = parseHostsList(text);
      f.sets[source.category] = set;
      results.push({ id: source.id, ok: true, count: set.size });
    } catch (err) {
      results.push({ id: source.id, ok: false, error: err.message });
    }
  }
  f.updatedAt = Date.now();
  f.counts = { adult: f.sets.adult.size, phishing: f.sets.phishing.size, malware: f.sets.malware.size };
  f.sources = LIST_SOURCES.map((s) => ({ id: s.id, label: s.label, url: s.url, count: f.sets[s.category].size }));
  try {
    fs.mkdirSync(dataDir(), { recursive: true });
    fs.writeFileSync(LIST_FILE(), JSON.stringify({ updatedAt: f.updatedAt, counts: f.counts, lists: { adult: [...f.sets.adult], phishing: [...f.sets.phishing], malware: [...f.sets.malware] }, sources: f.sources }));
  } catch (err) {
    console.error('تعذر حفظ قوائم الحجب:', err.message);
  }
  return { results, status: listStatus() };
}

/* ---------------- التصنيف ---------------- */

function suffixes(domain) {
  const parts = domain.split('.');
  const out = [];
  for (let i = 0; i < parts.length - 1; i++) out.push(parts.slice(i).join('.'));
  return out;
}

export function classifyDomain(domain) {
  const d = normalizeDomain(domain);
  if (!d) return 'unknown';
  if (/^\d+\.\d+\.\d+\.\d+$/.test(d)) return 'unknown';
  // الأولوية: التصنيفات التعليمية والعمل والأخبار قبل الإعلانات لأن نطاقات فرعية مثل mail.google.com قد تطابق الأصل
  const order = ['education', 'work', 'news', 'shopping', 'gaming', 'video', 'social', 'adult', 'gambling', 'phishing', 'malware', 'ads'];
  // نطاقات فرعية خاصة تُعامل كتصنيفها الدقيق
  if (/(^|\.)mail\.google\.com$/.test(d) || /(^|\.)docs\.google\.com$/.test(d)) return 'work';
  if (/(^|\.)m\.youtube\.com$/.test(d) || /(^|\.)youtu\.be$/.test(d)) return 'video';
  if (/(^|\.)l\.facebook\.com$/.test(d) || /(^|\.)m\.facebook\.com$/.test(d)) return 'social';
  for (const suffix of suffixes(d)) {
    for (const cat of order) {
      if (CURATED_SETS[cat]?.has(suffix)) return cat;
    }
  }
  const f = loadFetched();
  for (const suffix of suffixes(d)) {
    if (f.sets.phishing.has(suffix)) return 'phishing';
    if (f.sets.malware.has(suffix)) return 'malware';
    if (f.sets.adult.has(suffix)) return 'adult';
  }
  // نطاقات تحمل كلمات دالة (احتياطي حذر)
  if (/(porn|xxx|sexcam|hentai|nude)/.test(d)) return 'adult';
  if (/(casino|betting|gambl)/.test(d)) return 'gambling';
  return 'unknown';
}

/** هل النطاق محظور على هذا الطفل؟ */
export function evaluateChildRule(domain, child) {
  const d = normalizeDomain(domain);
  if (!d) return { blocked: false, category: 'unknown', reason: '' };
  const category = classifyDomain(d);
  const allow = (child.allowlist || []).map(normalizeDomain).filter(Boolean);
  const block = (child.blocklist || []).map(normalizeDomain).filter(Boolean);
  const match = (list) => suffixes(d).some((s) => list.includes(s));
  if (match(allow)) return { blocked: false, category, reason: 'allowlist' };
  if (match(block)) return { blocked: true, category, reason: 'custom-block' };
  if (!child.filteringEnabled) return { blocked: false, category, reason: 'filter-disabled' };
  const level = LEVELS[child.level] || LEVELS.balanced;
  const blockedCategories = new Set([...(level.blocked || []), ...(child.extraBlocked || [])]);
  if (blockedCategories.has(category)) {
    return { blocked: true, category, reason: `category:${category}` };
  }
  return { blocked: false, category, reason: '' };
}

export function categoryLabel(cat) {
  return CATEGORY_LABELS[cat] || CATEGORY_LABELS.unknown;
}

/** النسخة المرسلة للوكيل المنزلي (فلترة DNS محلية) */
export function rulesBundle(children) {
  const f = loadFetched();
  const childrenMap = {};
  for (const child of children) {
    childrenMap[child.id] = {
      level: child.level || 'balanced',
      filteringEnabled: !!child.filteringEnabled,
      blockedCategories: (LEVELS[child.level] || LEVELS.balanced).blocked.concat(child.extraBlocked || []),
      allowlist: (child.allowlist || []).map(normalizeDomain).filter(Boolean),
      blocklist: (child.blocklist || []).map(normalizeDomain).filter(Boolean),
    };
  }
  const domains = {};
  for (const [cat, set] of Object.entries(CURATED_SETS)) {
    domains[cat] = [...set];
  }
  return {
    generatedAt: Date.now(),
    curated: domains,
    fetched: {
      adult: [...f.sets.adult],
      phishing: [...f.sets.phishing],
      malware: [...f.sets.malware],
    },
    children: childrenMap,
  };
}
