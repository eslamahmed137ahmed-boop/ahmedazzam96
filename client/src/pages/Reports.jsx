import { useCallback, useEffect, useState } from 'react';
import { req, fmtDateTime, fmtDate, num } from '../api.js';
import { Card, Btn, Loading, Empty, Notice, Badge, toast, BarChart, LineChart, StatBox, StatusPill } from '../ui.jsx';

const PERIODS = [['daily', 'يومي'], ['weekly', 'أسبوعي'], ['monthly', 'شهري']];

export default function Reports({ networkId }) {
  const [period, setPeriod] = useState('weekly');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!networkId) return;
    try { setData(await req(`/reports?networkId=${networkId}&period=${period}`)); }
    catch (err) { toast(err.message, 'danger'); } finally { setLoading(false); }
  }, [networkId, period]);

  useEffect(() => { setLoading(true); load(); }, [load]);

  const copySummary = async () => {
    if (!data) return;
    const text = [
      `تقرير شبكة ${data.network?.name || ''} (${PERIODS.find((p) => p[0] === period)?.[1] || period})`,
      `من ${fmtDateTime(data.range?.start)} إلى ${fmtDateTime(data.range?.end)}`,
      `الأجهزة: ${data.devices?.total ?? 0} (متصل الآن ${data.devices?.online ?? 0}، معروف ${data.devices?.known ?? 0}، غير معروف ${data.devices?.unknown ?? 0})`,
      `السرعة: ${data.speed?.tests ?? 0} اختبار — المتوسط ${data.speed?.avgDown ?? '—'} ميجابت/ث`,
      `الزيارات المسجلة: ${data.visits?.total ?? 0} (المحجوبة ${data.visits?.blocked ?? 0})`,
      `الأحداث المهمة: ${(data.events || []).length}`,
    ].join('\n');
    try { await navigator.clipboard.writeText(text); toast('تم نسخ ملخص التقرير', 'ok'); }
    catch { toast('تعذر النسخ — استخدم زر التصدير', 'warn'); }
  };

  if (!networkId) return <Empty icon="wifi" title="أضف شبكة أولًا" />;
  if (loading && !data) return <Loading />;
  if (!data || data.error) return <Notice tone="warn">{data?.error || 'تعذر تحميل التقرير'}</Notice>;

  const dailyDevices = (data.daily || []).map((d) => ({ label: d.label || fmtDate(d.date), value: d.devices || 0 }));
  const dailySpeed = (data.daily || []).filter((d) => d.down !== null && d.down !== undefined).map((d) => ({ label: d.label || fmtDate(d.date), value: d.down }));
  const cats = (data.visits?.categories || []).map((c) => ({ label: c.label, value: c.count }));

  return (
    <div className="stack">
      <Card title={`تقرير ${PERIODS.find((p) => p[0] === period)?.[1]}`} subtitle={`${data.network?.name || ''}${data.network?.ssid ? ` — ${data.network.ssid}` : ''}`} icon="report"
        actions={<div className="row-gap">
          {PERIODS.map(([id, label]) => <button type="button" key={id} className={`chip ${period === id ? 'active' : ''}`} onClick={() => setPeriod(id)}>{label}</button>)}
        </div>}>
        <div className="row-gap" style={{ flexWrap: 'wrap', marginBottom: 10 }}>
          <a className="btn btn-secondary btn-sm" href={`/api/reports/export?networkId=${networkId}&period=${period}&format=csv`} download>تصدير CSV</a>
          <a className="btn btn-secondary btn-sm" href={`/api/reports/export?networkId=${networkId}&period=${period}&format=json`} download>تصدير JSON</a>
          <Btn size="sm" variant="secondary" icon="report" onClick={copySummary}>نسخ الملخص</Btn>
          <Btn size="sm" variant="secondary" icon="refresh" onClick={load}>تحديث</Btn>
        </div>
        <div className="small muted">من {fmtDateTime(data.range?.start)} إلى {fmtDateTime(data.range?.end)} — أُنشئ في {fmtDateTime(data.generatedAt)}</div>
      </Card>

      <div className="grid-4">
        <StatBox label="الأجهزة المعروفة" value={data.devices?.total ?? 0} sub={`متصل الآن: ${data.devices?.online ?? 0}`} icon="devices" />
        <StatBox label="أجهزة غير معروفة" value={data.devices?.unknown ?? 0} sub="تحتاج مراجعة" icon="alert" tone={data.devices?.unknown ? 'warn' : undefined} />
        <StatBox label="متوسط سرعة التنزيل" value={data.speed?.avgDown !== null && data.speed?.avgDown !== undefined ? num(data.speed.avgDown, 1) : '—'} sub={`${data.speed?.tests ?? 0} اختبار — ميجابت/ث`} icon="gauge" tone="ok" />
        <StatBox label="زيارات محجوبة" value={data.visits?.blocked ?? 0} sub={`من إجمالي ${data.visits?.total ?? 0} زيارة`} icon="shield" tone={(data.visits?.blocked ?? 0) > 0 ? 'warn' : undefined} />
      </div>

      <div className="grid-2">
        <Card title="الأجهزة المتصلة يوميًا" icon="chart">
          {dailyDevices.length ? <BarChart data={dailyDevices} unit="جهاز" /> : <Empty icon="chart" title="لا توجد بيانات" />}
        </Card>
        <Card title="متوسط سرعة التنزيل يوميًا" icon="gauge">
          {dailySpeed.length ? <LineChart points={dailySpeed} unit="Mbps" /> : <Empty icon="gauge" title="لا توجد اختبارات في هذه الفترة" sub="شغّل اختبار سرعة لإضافة نقاط" />}
        </Card>
      </div>

      <div className="grid-2">
        <Card title="حالة الإنترنت" icon="wifi">
          <div className="row-item">
            <StatusPill status={data.internet?.online === false ? 'error' : data.internet?.online ? 'ok' : 'off'} />
            <div style={{ flex: 1 }}>
              <div>انقطاعات مسجلة: {data.internet?.outages ?? 0}</div>
              <div className="small muted">آخر زمن استجابة: {data.internet?.latencyMs ? `${num(data.internet.latencyMs, 0)} مللي ثانية` : '—'}</div>
            </div>
          </div>
        </Card>
        <Card title="تصنيفات المواقع" icon="globe">
          {cats.length ? <BarChart data={cats} unit="زيارة" /> : <Empty icon="globe" title="لا توجد زيارات مسجلة" />}
        </Card>
      </div>

      <Card title="ملخص حماية الأطفال" icon="kids">
        {(data.children || []).length === 0 ? <Empty icon="kids" title="لا توجد ملفات أطفال بعد" /> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>الطفل</th><th>العمر</th><th>الزيارات</th><th>المحجوبة</th><th>دقائق الاستخدام</th></tr></thead>
              <tbody>
                {(data.children || []).map((c) => (
                  <tr key={c.id}><td>{c.name}</td><td>{c.age ?? '—'}</td><td>{c.usage?.totals?.visits ?? 0}</td><td>{c.usage?.totals?.blocked ?? 0}</td><td>{c.usage?.totals?.minutes ?? 0}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="الأجهزة" icon="devices">
        {(data.devices?.perDevice || []).length === 0 ? <Empty icon="devices" title="لا توجد أجهزة مسجلة" /> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>الجهاز</th><th>متصل الآن</th><th>زيارات</th><th>محجوبة</th></tr></thead>
              <tbody>
                {(data.devices.perDevice || []).map((d, i) => (
                  <tr key={i}><td>{d.name || 'بدون اسم'}</td><td>{d.online ? <Badge tone="ok">متصل</Badge> : <Badge tone="muted">غير متصل</Badge>}</td><td>{d.visits ?? 0}</td><td>{d.blocked ?? 0}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="أهم الأحداث" icon="bell">
        {(data.events || []).length === 0 ? <Empty icon="bell" title="لا توجد أحداث في هذه الفترة" /> : (
          <div className="stack-sm">
            {data.events.map((e) => (
              <div className="row-item" key={e.id || `${e.ts}-${e.title}`}>
                <Badge tone={e.severity === 'error' ? 'danger' : e.severity === 'warning' ? 'warn' : 'neutral'}>{e.type}</Badge>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 600 }}>{e.title}</div>
                  {e.detail && <div className="small muted">{e.detail}</div>}
                </div>
                <div className="small muted">{fmtDateTime(e.ts)}</div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
