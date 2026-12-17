import { useCallback, useEffect, useState } from 'react';
import { req } from '../api.js';
import { Card, Btn, Field, Input, Loading, Empty, Notice, Badge, toast, Icon } from '../ui.jsx';

const CONF_TONE = { ok: 'ok', warn: 'warn', danger: 'danger', muted: 'neutral' };
const CONF_LABEL = { ok: 'ممتاز', warn: 'تحت المراقبة', danger: 'مشكلة محتملة', muted: 'غير مدعوم' };

export default function Optimize({ networkId, network }) {
  const [data, setData] = useState(null);
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState({});
  const [busyId, setBusyId] = useState('');

  const load = useCallback(async () => {
    if (!networkId) return;
    try {
      const [o, s] = await Promise.all([req(`/optimize?networkId=${networkId}`), req(`/networks/${networkId}/summary`)]);
      setData(o);
      setSummary(s);
    } catch (err) { toast(err.message, 'danger'); } finally { setLoading(false); }
  }, [networkId]);

  useEffect(() => { setLoading(true); load(); }, [load]);

  const probeRouter = async () => {
    setBusyId('probe');
    try {
      const out = await req(`/networks/${networkId}/router/probe`, { method: 'POST' });
      if (out.ok) toast('تم الاتصال بالراوتر وقراءة بياناته', 'ok');
      else toast(out.error || 'تعذر الاتصال بالراوتر', 'warn');
      await load();
    } catch (err) { toast(err.message, 'danger'); } finally { setBusyId(''); }
  };

  const applyChannel = async (rec) => {
    const index = rec.index || 1;
    const channel = rec.channel;
    if (!channel) return;
    setBusyId(rec.id);
    try {
      await req(`/networks/${networkId}/router/channel`, { method: 'POST', body: { index, channel } });
      toast(`تم تعيين القناة إلى ${channel} عبر الراوتر`, 'ok');
      await load();
    } catch (err) { toast(err.message, 'danger'); } finally { setBusyId(''); }
  };

  if (!networkId) return <Empty icon="wifi" title="أضف شبكة أولًا" />;
  if (loading && !data) return <Loading />;
  const recs = data?.recommendations || [];
  const rc = summary?.routerCache || {};
  const wifi = rc.wifi || [];

  return (
    <div className="stack">
      <Card title="حالة الاتصال والراوتر" subtitle="أساس التوصيات: قياسات فعلية من الراوتر وشبكة الواي فاي" icon="wifi"
        actions={<Btn size="sm" variant="secondary" icon="refresh" loading={busyId === 'probe'} onClick={probeRouter}>استطلاع الراوتر الآن</Btn>}>
        {(network?.integration?.type || 'none') === 'none' ? (
          <Notice tone="info" icon="info">لم تُضبط وحدة تكامل مع الراوتر. التطبيق يعمل، لكن تحليل إعدادات الراوتر وقنوات الواي فاي يحتاج راوترًا يدعم المعيار TR-064 أو شغّل الوكيل المنزلي لقياس التداخل. يمكنك تعديل البيانات من «إعدادات الحماية».</Notice>
        ) : rc.ok ? (
          <div className="small">تم الاتصال بالراوتر ({rc.integration?.label || 'تكامل'}) — عدد الأجهزة المقروءة من الراوتر: {rc.hostCount || 0} — آخر قراءة: {rc.ts ? new Date(rc.ts).toLocaleString('ar-EG') : '—'}</div>
        ) : (
          <Notice tone="warn" icon="alert">تعذر استطلاع الراوتر:{rc.error || 'لا توجد بيانات بعد'} — تأكد من المضيف وبيانات الدخول أو استخدم الوكيل المنزلي.</Notice>
        )}
        {wifi.length > 0 && (
          <div className="table-wrap" style={{ marginTop: 10 }}>
            <table className="table">
              <thead><tr><th>شبكة الواي فاي</th><th>القناة الحالية</th><th>2.4GHz</th><th>5GHz</th></tr></thead>
              <tbody>{wifi.map((w, i) => (
                <tr key={i}><td>{w.name || w.ssid || `شبكة ${i + 1}`}</td><td>{w.channel || '—'}</td><td>{w.enable24 ? 'مفعّل' : '—'}</td><td>{w.enable5 ? 'مفعّل' : '—'}</td></tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="توصيات تحسين السرعة" subtitle="لكل توصية سببها وأثرها وزر «طريقة التنفيذ»" icon="rocket"
        actions={<Btn size="sm" variant="secondary" icon="refresh" onClick={load}>تحديث التوصيات</Btn>}>
        {recs.length === 0 ? <Empty icon="rocket" title="لا توجد توصيات الآن" sub="شغّل فحص الشبكة أو قياس السرعة للحصول على توصيات أدق" /> : (
          <div className="rec-list">
            {recs.map((r) => {
              const tone = CONF_TONE[r.level] || 'muted';
              const expanded = !!open[r.id];
              return (
                <div className="rec-item" key={r.id}>
                  <div className="rec-head">
                    <div className="rec-title"><span className={`dot dot-${tone}`} />{r.title}</div>
                    <div className="row-gap">
                      {r.level && <Badge tone={tone}>{CONF_LABEL[r.level] || r.level}</Badge>}
                      {r.channel && r.capabilities?.setWifiChannel && (
                        <Btn size="sm" loading={busyId === r.id} onClick={() => applyChannel(r)}>تطبيق تلقائي</Btn>
                      )}
                      <Btn size="sm" variant="secondary" icon={expanded ? 'chevron-up' : 'todo'} onClick={() => setOpen((o) => ({ ...o, [r.id]: !o[r.id] }))}>طريقة التنفيذ</Btn>
                    </div>
                  </div>
                  <div className="rec-meta">
                    {r.reason && <div><strong>السبب:</strong> {r.reason}</div>}
                    {r.impact && <div><strong>الأثر:</strong> {r.impact}</div>}
                    {r.expected && <div><strong>النتيجة المتوقعة:</strong> {r.expected}</div>}
                  </div>
                  {expanded && (
                    <div className="rec-steps">
                      <div className="section-title">خطوات التنفيذ</div>
                      <ol className="steps-list">
                        {(r.steps || []).map((s, i) => <li key={i}>{s}</li>)}
                      </ol>
                      {r.note && <Notice tone="info">{r.note}</Notice>}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Card>

      <Notice tone="info" icon="info">
        التوصيات مبنية على قياسات فعلية (قنوات الواي فاي المجاورة، DNS الحالي من الوكيل، نتائج اختبار السرعة، أجهزة الشبكة). لا يتم تغيير أي إعداد في الراوتر أو الهاتف تلقائيًا إلا عند وجود إمكانية تقنية مؤكدة (مثل تغيير القناة عبر TR-064)؛ غير ذلك توضح «طريقة التنفيذ» الخطوات اليدوية.
      </Notice>
    </div>
  );
}
