import { useCallback, useEffect, useState } from 'react';
import { req, fmtDateTime, fmtAgo, num, fmtDate } from '../api.js';
import { Card, StatBox, StatusPill, Notice, Btn, Loading, Badge, Icon, ProgressBar, Empty } from '../ui.jsx';

const FEATURE_LABELS = {
  ok: 'تعمل', needs_setup: 'تحتاج إعدادًا', unsupported: 'غير مدعومة', error: 'متوقفة',
};

export default function Dashboard({ networkId, network, reloadNetworks, go, refreshBadges, toast }) {
  const [summary, setSummary] = useState(network?.summary || null);
  const [alerts, setAlerts] = useState([]);
  const [events, setEvents] = useState([]);
  const [checklist, setChecklist] = useState(null);
  const [scanning, setScanning] = useState(false);
  const [loading, setLoading] = useState(!network);

  const load = useCallback(async () => {
    if (!networkId) return;
    try {
      const [s, a, e, c] = await Promise.all([
        req(`/networks/${networkId}/summary`),
        req(`/alerts?networkId=${networkId}&onlyAlerts=1&limit=5`),
        req(`/events?networkId=${networkId}&limit=8`),
        req(`/setup/checklist?networkId=${networkId}`),
      ]);
      setSummary(s.summary || s);
      setAlerts(a.alerts || []);
      setEvents(e.events || []);
      setChecklist(c);
    } catch {
      /* تجاهل */
    } finally {
      setLoading(false);
    }
  }, [networkId]);

  useEffect(() => {
    setSummary(network?.summary || null);
    load();
    const t = setInterval(load, 45000);
    return () => clearInterval(t);
  }, [networkId, network, load]);

  if (!networkId) return <Empty icon="wifi" title="أضف شبكة للبدء">اذهب إلى إعدادات الحماية وأضف شبكتك الأولى.</Empty>;
  if (loading && !summary) return <Loading />;
  const s = summary || network?.summary || {};

  const scan = async () => {
    setScanning(true);
    try {
      const out = await req(`/networks/${networkId}/scan`, { method: 'POST' });
      toast(out.message || `تم الفحص: ${out.found || out.devices?.length || 0} جهاز`, out.supported === false ? 'warn' : 'ok');
      await load();
      await reloadNetworks();
    } catch (err) {
      toast(err.message, 'danger');
    } finally {
      setScanning(false);
    }
  };

  const features = s.features || [];
  const latest = s.latestSpeed;
  const pct = checklist?.percent || 0;
  const internetTone = s.internetOnline === true ? 'ok' : s.internetOnline === false ? 'danger' : 'neutral';
  const internetLabel = s.internetOnline === true ? 'متصل بالإنترنت' : s.internetOnline === false ? 'انقطاع في الإنترنت' : 'لم يُفحص بعد';

  return (
    <div className="stack">
      <div className="hero-card">
        <div className="hero-main">
          <div className="hero-icon"><Icon name="shield" size={28} /></div>
          <div>
            <div className="hero-title">{s.name || network?.name} — {s.ssid || network?.ssid || 'بدون اسم واي فاي'}</div>
            <div className="hero-sub">راوتر {s.routerBrand || network?.routerBrand || 'غير محدد'} — موديل {s.routerModel || network?.routerModel || 'غير معروف'}</div>
          </div>
        </div>
        <div className="hero-actions">
          <Btn icon="scan" loading={scanning} onClick={scan}>فحص الشبكة الآن</Btn>
          <Btn variant="secondary" icon="gauge" onClick={() => go('speed')}>قياس السرعة</Btn>
          <Btn variant="secondary" icon="devices" onClick={() => go('devices')}>إدارة الأجهزة</Btn>
        </div>
      </div>

      {alerts.length > 0 && (
        <Card title="آخر التنبيهات" subtitle="أحدث الأحداث التي تحتاج انتباهك" icon="bell" actions={<Btn size="sm" variant="ghost" onClick={() => go('alerts')}>كل التنبيهات</Btn>}>
          <div className="stack-sm">
            {alerts.map((a) => (
              <div className="row-item" key={a.id}>
                <Badge tone={a.type?.includes('new') || a.type?.includes('unknown') ? 'warn' : 'danger'}>{a.alert ? 'تنبيه' : 'حدث'}</Badge>
                <div style={{ flex: 1 }}>
                  <div className="row-title">{a.title}</div>
                  <div className="small muted">{a.detail || ''} — {fmtAgo(a.ts)}</div>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      <div className="grid-2">
        <Card title="حالة الاتصال والحماية" icon="shield">
          <div className="stack-sm">
            <div className="row-between">
              <span>اتصال الإنترنت</span>
              <StatusPill status={s.internetOnline === true ? 'ok' : s.internetOnline === false ? 'error' : 'needs_setup'}>{internetLabel}</StatusPill>
            </div>
            <div className="row-between">
              <span>الوكيل المنزلي</span>
              <StatusPill status={s.agent ? 'ok' : 'needs_setup'}>{s.agent ? `متصل — ${s.agent.name}` : 'غير متصل'}</StatusPill>
            </div>
            <div className="row-between">
              <span>وحدة الراوتر</span>
              <StatusPill status={s.router ? 'ok' : 'unsupported'}>{s.router ? `تعمل — ${s.router.label}` : 'بدون تكامل'}</StatusPill>
            </div>
            {features.map((f) => (
              <div className="row-between" key={f.id}>
                <div style={{ flex: 1 }}>
                  <div className="small" style={{ fontWeight: 600 }}>{f.label}</div>
                  <div className="small muted">{f.detail}</div>
                </div>
                <StatusPill status={f.status}>{FEATURE_LABELS[f.status] || f.status}</StatusPill>
              </div>
            ))}
          </div>
        </Card>

        <Card title="ملخص نشاط الشبكة اليوم" icon="chart">
          <div className="stats-grid">
            <StatBox label="الأحداث اليوم" value={s.today?.events ?? 0} icon="bell" />
            <StatBox label="التنبيهات" value={s.today?.alerts ?? 0} icon="alert" tone="warn" />
            <StatBox label="محاولات محظورة" value={s.today?.blockedAttempts ?? 0} icon="block" tone="warn" />
            <StatBox label="زيارات التصفح" value={s.today?.visits ?? 0} icon="globe" />
          </div>
          <div className="stack-sm" style={{ marginTop: 14 }}>
            <div className="small muted">آخر حدث: {s.lastEvent ? `${s.lastEvent.title} (${fmtAgo(s.lastEvent.ts)})` : 'لا يوجد'}</div>
            <div className="small muted">آخر اختبار سرعة: {latest ? fmtDateTime(latest.ts) : 'لم يُجرَ بعد'}</div>
          </div>
        </Card>
      </div>

      <div className="grid-3">
        <StatBox label="الأجهزة المتصلة الآن" value={s.onlineCount ?? 0} sub={`من أصل ${s.deviceCount ?? 0} جهاز معروف`} icon="devices" />
        <StatBox label="أجهزة معروفة" value={s.knownCount ?? 0} sub="تمت مراجعتها وتسميتها" icon="check" tone="ok" />
        <StatBox label="أجهزة غير معروفة" value={s.unknownCount ?? 0} sub="تحتاج مراجعة — ليست اختراقًا بالضرورة" icon="alert" tone="warn" />
        <StatBox label="أطفال محميون" value={s.childrenCount ?? 0} sub={s.childrenCount ? 'ملفات نشطة' : 'أضف ملف طفل'} icon="kids" />
        <StatBox label="سرعة التنزيل الحالية" value={latest ? `${num(latest.downloadMbps, 1)}` : '—'} sub={latest ? `ميجابت/ث — رفع ${num(latest.uploadMbps, 1)}` : 'ابدأ اختبار سرعة'} icon="gauge" />
        <StatBox label="زمن الاستجابة" value={latest ? `${num(latest.pingMs, 0)}` : '—'} sub={latest ? 'مللي ثانية (Ping)' : '—'} icon="clock" />
      </div>

      <Card title="استكمال إعدادات الحماية" subtitle="يمكنك تخطي أي خطوة والعودة إليها لاحقًا" icon="checklist" actions={<Btn size="sm" variant="secondary" onClick={() => go('setup')}>فتح المعالج</Btn>}>
        <ProgressBar percent={pct} />
        <div className="small muted" style={{ marginTop: 8 }}>
          اكتمل {pct}% من إعداد الحماية — {checklist?.items?.filter((i) => i.done).length || 0} من {checklist?.items?.length || 0} خطوات.
          {checklist?.items?.some((i) => !i.done && !i.skipped) ? ' بقي بعض الإعدادات المهمة.' : ' كل شيء جاهز!'}
        </div>
      </Card>

      {events.length > 0 && (
        <Card title="آخر الأحداث" icon="clock">
          <div className="stack-sm">
            {events.map((ev) => (
              <div className="row-item" key={ev.id}>
                <span className="small muted" style={{ minWidth: 96 }}>{fmtDate(ev.ts)} {new Date(ev.ts).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}</span>
                <div style={{ flex: 1 }}>
                  <div className="row-title">{ev.title}</div>
                  {ev.detail && <div className="small muted">{ev.detail}</div>}
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {!s.agent && !s.router && (
        <Notice tone="info" icon="info">
          لاكتشاف كل الأجهزة على شبكتك وحماية أطفالك فعليًا، شغّل «الوكيل المنزلي» على جهاز داخل البيت (مثل حاسوب أو راسبيري باي) أو اربط راوترًا يدعم بروتوكول TR-064. صفحة الويب وحدها لا تستطيع فحص الشبكة المحلية.
          <div style={{ marginTop: 8 }}><Btn size="sm" variant="secondary" onClick={() => go('settings')}>إعداد الوكيل أو الراوتر</Btn></div>
        </Notice>
      )}
    </div>
  );
}
