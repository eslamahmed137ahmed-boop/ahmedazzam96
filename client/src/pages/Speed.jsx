import { useCallback, useEffect, useState, useRef } from 'react';
import { req, runBrowserSpeedTest, fmtDateTime, fmtTime, fmtDate, num } from '../api.js';
import { Card, Btn, Loading, Empty, Notice, Badge, toast, LineChart, StatBox, Field, Input, Toggle, Select } from '../ui.jsx';

export default function Speed({ networkId, reloadNetworks }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(null);
  const [lastResult, setLastResult] = useState(null);
  const [days, setDays] = useState(14);
  const [threshold, setThreshold] = useState(5);
  const [serverRun, setServerRun] = useState(false);
  const [schedule, setSchedule] = useState(null);
  const mounted = useRef(true);

  useEffect(() => () => { mounted.current = false; }, []);

  const load = useCallback(async () => {
    if (!networkId) return;
    try {
      const out = await req(`/speed/results?networkId=${networkId}&days=${days}`);
      setData(out);
      setThreshold(out.threshold || 5);
      setSchedule(out.config || { speedEnabled: false, speedIntervalMinutes: 180, routerPollEnabled: true, routerPollMinutes: 10 });
    } catch (err) { toast(err.message, 'danger'); } finally { setLoading(false); }
  }, [networkId, days]);

  useEffect(() => { setLoading(true); load(); }, [load]);

  const run = async () => {
    if (running) return;
    setRunning(true);
    setProgress({ phase: 'ping', text: 'جارٍ قياس زمن الاستجابة…' });
    try {
      const res = await runBrowserSpeedTest((p) => { if (mounted.current) setProgress(p); });
      setLastResult(res);
      await req('/speed/results', { method: 'POST', body: { networkId, ...res, source: 'manual' } });
      toast('تم حفظ نتيجة اختبار السرعة', 'ok');
      await load();
      await reloadNetworks();
    } catch (err) {
      toast(err.message || 'تعذر إكمال الاختبار', 'danger');
    } finally {
      setRunning(false);
      setProgress(null);
    }
  };

  const runServerSide = async () => {
    setServerRun(true);
    try {
      const out = await req('/speed/test', { method: 'POST', body: { networkId } });
      toast('تم إجراء اختبار من الخادم وحفظ النتيجة', 'ok');
      setLastResult(out.result);
      await load();
      await reloadNetworks();
    } catch (err) { toast(err.message, 'danger'); } finally { setServerRun(false); }
  };

  const saveThreshold = async () => {
    try { await req('/speed/threshold', { method: 'POST', body: { networkId, lowSpeedMbps: Number(threshold) || 5 } }); toast('تم حفظ حد التنبيه', 'ok'); }
    catch (err) { toast(err.message, 'danger'); }
  };

  const saveSchedule = async (patch) => {
    const next = { ...schedule, ...patch };
    setSchedule(next);
    try { await req('/speed/schedule', { method: 'POST', body: next }); toast('تم حفظ جدولة الاختبارات', 'ok'); }
    catch (err) { toast(err.message, 'danger'); }
  };

  if (!networkId) return <Empty icon="wifi" title="أضف شبكة أولًا" />;
  if (loading && !data) return <Loading />;

  const results = data?.results || [];
  const summary = data?.summary || {};
  const latest = lastResult || summary.latest;
  const line = results.map((r) => ({ label: `${fmtDate(r.ts)} ${fmtTime(r.ts)}`, value: r.downloadMbps }));
  const upLine = results.map((r) => ({ label: `${fmtDate(r.ts)}`, value: r.uploadMbps }));
  const pingLine = results.map((r) => ({ label: fmtTime(r.ts), value: r.pingMs }));

  return (
    <div className="stack">
      <Card title="اختبار سرعة الإنترنت" subtitle="قياس حقيقي للتنزيل والرفع وزمن الاستجابة" icon="gauge"
        actions={<Btn variant="secondary" size="sm" icon="refresh" loading={serverRun} onClick={runServerSide}>اختبار من الخادم</Btn>}>
        {running ? (
          <div className="speed-progress">
            <div className="spinner" />
            <div className="speed-phase">{progress?.text || 'جارٍ القياس…'}</div>
            {progress?.value !== undefined && <div className="speed-value">{num(progress.value, 1)} <span className="small muted">{progress.unit || 'Mbps'}</span></div>}
          </div>
        ) : (
          <div className="speed-main">
            <div className="speed-dials">
              <div className="dial"><div className="dial-label">التنزيل</div><div className="dial-value">{latest ? num(latest.downloadMbps, 1) : '—'}</div><div className="dial-unit">ميجابت/ث</div></div>
              <div className="dial"><div className="dial-label">الرفع</div><div className="dial-value">{latest ? num(latest.uploadMbps, 1) : '—'}</div><div className="dial-unit">ميجابت/ث</div></div>
              <div className="dial"><div className="dial-label">زمن الاستجابة</div><div className="dial-value">{latest ? num(latest.pingMs, 0) : '—'}</div><div className="dial-unit">مللي ثانية</div></div>
            </div>
            <div className="row-gap" style={{ marginTop: 14 }}>
              <Btn icon="gauge" loading={running} onClick={run}>ابدأ الاختبار الآن</Btn>
              {latest && <span className="small muted">آخر اختبار: {latest.isDemo ? 'بيانات وهمية — ' : ''}{fmtDateTime(latest.ts)}</span>}
            </div>
          </div>
        )}
        <Notice tone="info" icon="info" style={{ marginTop: 12 }}>
          الاختبار يقيس من متصفحك عبر خوادم Cloudflare العامة المجانية (speed.cloudflare.com): تنزيل حتى نحو 25 ميجابايت ورفع حتى نحو 8 ميجابايت لكل اختبار، أي استهلاك بيانات يصل لنحو 30–35 ميجابايت للاختبار الواحد. «اختبار من الخادم» يقيس سرعة اتصال الخادم بالإنترنت، وهو مؤشر مختلف عن سرعة هاتفك على الواي فاي.
        </Notice>
        {latest && <div className="small muted" style={{ marginTop: 6 }}>الخادم المستخدم: {latest.server || 'Cloudflare Speed Test'}{latest.mode ? ` — الوضع: ${latest.mode === 'browser' ? 'من المتصفح' : 'من الخادم'}` : ''}</div>}
      </Card>

      <div className="grid-3">
        <StatBox label="متوسط التنزيل" value={summary.avgDown !== null && summary.avgDown !== undefined ? num(summary.avgDown, 1) : '—'} sub="ميجابت/ث خلال الفترة" icon="chart" />
        <StatBox label="متوسط الرفع" value={summary.avgUp !== null && summary.avgUp !== undefined ? num(summary.avgUp, 1) : '—'} sub="ميجابت/ث خلال الفترة" icon="chart" />
        <StatBox label="متوسط الاستجابة" value={summary.avgPing !== null && summary.avgPing !== undefined ? num(summary.avgPing, 0) : '—'} sub="مللي ثانية" icon="clock" />
        <StatBox label="أعلى تنزيل" value={summary.maxDown !== null && summary.maxDown !== undefined ? num(summary.maxDown, 1) : '—'} icon="rocket" tone="ok" />
        <StatBox label="أقل تنزيل" value={summary.minDown !== null && summary.minDown !== undefined ? num(summary.minDown, 1) : '—'} icon="alert" tone="warn" />
        <StatBox label="عدد الاختبارات" value={summary.count ?? 0} sub="محفوظة بالتاريخ والوقت" icon="clock" />
      </div>

      <Card title="السرعة خلال الفترة" subtitle={`آخر ${days} يومًا`} icon="chart"
        actions={<Select value={days} onChange={(e) => setDays(Number(e.target.value))} style={{ maxWidth: 140 }}>
          <option value={1}>آخر 24 ساعة</option><option value={7}>آخر 7 أيام</option><option value={14}>آخر 14 يومًا</option><option value={30}>آخر 30 يومًا</option>
        </Select>}>
        <div className="stack">
          <div><div className="section-title">سرعة التنزيل (ميجابت/ث)</div><LineChart points={line} unit="Mbps" /></div>
          <div><div className="section-title">سرعة الرفع (ميجابت/ث)</div><LineChart points={upLine} unit="Mbps" /></div>
          <div><div className="section-title">زمن الاستجابة (مللي ثانية)</div><LineChart points={pingLine} unit="ms" /></div>
        </div>
      </Card>

      {(results.length > 0) && (
        <Card title="نتائج الاختبارات المحفوظة" icon="clock">
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>التاريخ والوقت</th><th>تنزيل</th><th>رفع</th><th>استجابة</th><th>المصدر</th><th>الخادم</th></tr></thead>
              <tbody>
                {[...results].reverse().slice(0, 50).map((r) => (
                  <tr key={r.id}>
                    <td className="small">{fmtDateTime(r.ts)}</td><td>{num(r.downloadMbps, 1)}</td><td>{num(r.uploadMbps, 1)}</td><td>{num(r.pingMs, 0)}</td>
                    <td>{r.source === 'scheduled' ? 'دوري' : r.source === 'manual' ? 'يدوي' : r.source || '—'}</td>
                    <td className="small muted">{r.server || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <div className="grid-2">
        <Card title="التنبيه عند انخفاض السرعة" icon="alert">
          <Field label="الحد الأدنى للتنزيل (ميجابت/ث)" hint="عند هبوط السرعة تحت هذا الحد يصلك تنبيه">
            <Input type="number" min={1} max={1000} value={threshold} onChange={(e) => setThreshold(e.target.value)} />
          </Field>
          <Btn icon="save" onClick={saveThreshold}>حفظ الحد</Btn>
          {schedule && (
            <div className="stack-sm" style={{ marginTop: 14 }}>
              <Toggle checked={!!schedule.speedEnabled} onChange={(v) => saveSchedule({ speedEnabled: v })} label="اختبارات دورية تلقائية" hint="تُنفَّذ من الخادم كل فترة محددة" />
              {schedule.speedEnabled && (
                <Field label="كل (دقيقة)" hint="من 15 إلى 1440 دقيقة">
                  <Input type="number" min={15} max={1440} value={schedule.speedIntervalMinutes || 180} onChange={(e) => setSchedule({ ...schedule, speedIntervalMinutes: Number(e.target.value) })} onBlur={() => saveSchedule({ speedIntervalMinutes: schedule.speedIntervalMinutes })} />
                </Field>
              )}
            </div>
          )}
        </Card>
        <Card title="جدولة استطلاع الراوتر" icon="clock">
          {schedule && (
            <div className="stack-sm">
              <Toggle checked={!!schedule.routerPollEnabled} onChange={(v) => saveSchedule({ routerPollEnabled: v })} label="استطلاع دوري للراوتر" hint="تحديث الأجهزة وإعدادات الواي فاي تلقائيًا" />
              {schedule.routerPollEnabled && (
                <Field label="كل (دقيقة)" hint="من 5 إلى 1440 دقيقة">
                  <Input type="number" min={5} max={1440} value={schedule.routerPollMinutes || 10} onChange={(e) => setSchedule({ ...schedule, routerPollMinutes: Number(e.target.value) })} onBlur={() => saveSchedule({ routerPollMinutes: schedule.routerPollMinutes })} />
                </Field>
              )}
              <div className="small muted">الجدولة تعمل من خادم التطبيق وقت تشغيله. في الاستضافة قد يتوقف الخادم عند عدم الاستخدام، فعدّل الفترات أو شغّل التطبيق محليًا للجدولة المستمرة.</div>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
