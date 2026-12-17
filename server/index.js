import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { registerApi } from './api.js';
import { startMonitor } from './monitor.js';
import { getDb } from './store.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const dist = path.join(root, 'dist');
const publicDir = path.join(root, 'public');
const PORT = Number(process.env.PORT) || 3000;

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});

registerApi(app);

app.get('/healthz', (req, res) => {
  try {
    getDb();
    res.json({ ok: true, app: 'حارس البيت', ts: Date.now() });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// وكيل حارس البيت المنزلي: ملف قابل للتنزيل مباشرة من التطبيق (لا يحتاج نسخًا يدويًا)
app.get('/agent.mjs', (req, res) => {
  const file = path.join(root, 'agent', 'home-agent.mjs');
  if (!fs.existsSync(file)) return res.status(404).type('text/plain; charset=utf-8').send('ملف الوكيل غير موجود');
  res.setHeader('Cache-Control', 'no-store');
  return res.type('text/javascript; charset=utf-8').send(fs.readFileSync(file, 'utf8'));
});

// الملفات العامة (manifest، الأيقونات، سكربت التثبيت)
if (fs.existsSync(publicDir)) app.use(express.static(publicDir));

// واجهة React المبنية
if (fs.existsSync(dist)) {
  app.use(express.static(dist, { index: false, maxAge: '1h' }));
  app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/api/')) return next();
    return res.sendFile(path.join(dist, 'index.html'));
  });
} else {
  app.get('/', (req, res) => res.type('text/plain; charset=utf-8').send('حارس البيت يعمل. واجهة العميل لم تُبنَ بعد (npm run build).'));
}

app.use((req, res) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'المسار غير موجود' });
  return res.status(404).type('text/plain; charset=utf-8').send('غير موجود');
});

// معالج أخطاء عام: لا نكشف تفاصيل داخلية للمستخدم
app.use((err, req, res, _next) => {
  console.error('خطأ غير متوقع:', err?.message || err);
  if (res.headersSent) return res.end();
  if (req.path.startsWith('/api/')) return res.status(500).json({ error: 'حدث خطأ داخلي في الخادم' });
  return res.status(500).type('text/plain; charset=utf-8').send('حدث خطأ داخلي');
});

const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`حارس البيت يعمل على المنفذ ${PORT}`);
  try {
    getDb();
    startMonitor();
  } catch (err) {
    console.error('تعذر بدء المراقبة الدورية:', err.message);
  }
});

function shutdown() {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
