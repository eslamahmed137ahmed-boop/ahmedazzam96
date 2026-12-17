import { useCallback, useEffect, useState } from 'react';
import { req, fmtDateTime, fmtAgo } from '../api.js';
import { Card, Btn, Field, Input, Select, Loading, Empty, Notice, Badge, toast, BarChart } from '../ui.jsx';

const CAT_TONE = { education: 'ok', news: 'neutral', work: 'neutral', shopping: 'neutral', social: 'warn', video: 'warn', gaming: 'warn', ads: 'warn', adult: 'danger', gambling: 'danger', phishing: 'danger', malware: 'danger', unknown: 'muted' };

export default function Browsing({ networkId, reloadNetworks }) {
  const [data, setData] = useState(null);
  const [children, setChildren] = useState([]);
  const [days, setDays] = useState(7);
  const [childId, setChildId] = useState('');
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('domains');
  const [showSettings, setShowSettings] = useState(false);

  const load = useCallback(async () => {
    if (!networkId) return;
    try {
      const [b, c] = await Promise.all([
        req(`/browsing/summary?networkId=${networkId}&days=${days}${childId ? `&childId=${childId}` : ''}`),
        req(`/children?networkId=${networkId}`),
      ]);
      setData(b);
      setChildren(c.children || []);
    } catch (err) { toast(err.message, 'danger'); } finally { setLoading(false); }
  }, [networkId, days, childId]);

  useEffect(() => { setLoading(true); load(); }, [load]);

  const clearVisits = async () => {
    if (!window.confirm('حذف كل سجلات الزيارات لهذه الشبكة نهائيًا؟')) return;
    try { await req(`/browsing/visits?networkId=${networkId}`, { method: 'DELETE' }); toast('تم حذف سجل الزيارات', 'ok'); await load(); }
    catch (err) { toast(err.message, 'danger'); }
  };

  if (!networkId) return <Empty icon="wifi" title="أضف شبكة أولًا" />;
  if (loading && !data) return <Loading />;
  const d = data || { visits: [], totals: {}, categories: [], topDomains: [], byChild: [] };
  const hasVisits = (d.totals?.visits || 0) > 0;

  return (
    <div className="stack">
      <Card title="سجل نشاط التصفح" subtitle="نطاقات تم تسجيلها فعليًا عبر الوكيل المنزلي" icon="globe"
        actions={<div className="row-gap"><Btn size="sm" variant="secondary" icon="trash" onClick={clearVisits}>حذف السجل</Btn><Btn size="sm" variant="secondary" onClick={() => setShowSettings((s) => !s)}>إعدادات السجل</Btn></div>}>
        {!hasVisits && (
          <Notice tone="info" icon="info">
            لا توجد زيارات مسجلة بعد. لتتبع نشاط التصفح بشكل مشروع ومعلن، شغّل «الوكيل المنزلي» وفعّل «تقارير التصفح» فيه؛ يسجّل النطاقات التي تمر عبر فلترة DNS المنزلية فقط.
            ولا يقرأ الراوتر محتوى صفحات HTTPS ولا سجل Chrome الكامل ولا الرسائل الخاصة. المتابعة الكاملة على جهاز الطفل تحتاج تطبيقًا مرافقًا بموافقة صريحة.
          </Notice>
        )}
        <div className="form-row" style={{ marginTop: 10 }}>
          <Field label="الفترة">
            <Select value={days} onChange={(e) => setDays(Number(e.target.value))}>
              <option value={1}>آخر 24 ساعة</option><option value={7}>آخر 7 أيام</option><option value={14}>آخر 14 يومًا</option><option value={30}>آخر 30 يومًا</option>
            </Select>
          </Field>
          <Field label="الطفل">
            <Select value={childId} onChange={(e) => setChildId(e.target.value)}>
              <option value="">كل الأطفال والأجهزة</option>
              {children.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
          <Btn variant="secondary" icon="refresh" onClick={load}>تحديث</Btn>
        </div>
        {showSettings && (
          <Notice tone="info" style={{ marginTop: 10 }}>
            ما يُسجَّل: النطاق (مثل example.com)، الوقت، الجهاز/الطفل، وهل مُنع. ما لا يُسجَّل: عناوين الصفحات، محتوى الصفحات، كلمات المرور، الرسائل، أو محتوى HTTPS المشفّر. الوكيل يحجب ويسجّل فقط عند استخدامه كخادم DNS أو بوابة للشبكة.
          </Notice>
        )}
        {hasVisits && (
          <div className="stats-grid" style={{ marginTop: 12 }}>
            <div className="stat-box"><div className="stat-label">إجمالي الزيارات</div><div className="stat-value">{d.totals?.visits ?? 0}</div></div>
            <div className="stat-box"><div className="stat-label">زيارات محجوبة</div><div className="stat-value">{d.totals?.blocked ?? 0}</div></div>
            <div className="stat-box"><div className="stat-label">نطاقات مختلفة</div><div className="stat-value">{d.topDomains?.length ?? 0}</div></div>
          </div>
        )}
      </Card>

      {hasVisits && (d.categories || []).length > 0 && (
        <Card title="الزيارات حسب التصنيف" icon="chart">
          <BarChart data={[...d.categories].sort((a, b) => b.count - a.count).map((c) => ({ label: c.label, value: c.count, color: CAT_TONE[c.cat] === 'danger' ? 'var(--danger)' : CAT_TONE[c.cat] === 'warn' ? 'var(--warn)' : 'var(--primary)' }))} unit="زيارة" />
        </Card>
      )}

      <div className="tabs-row">
        {[['domains', 'أكثر النطاقات'], ['visits', 'سجل الزيارات'], ['children', 'حسب الطفل']].map(([id, label]) => (
          <button type="button" key={id} className={`chip ${tab === id ? 'active' : ''}`} onClick={() => setTab(id)}>{label}</button>
        ))}
      </div>

      {tab === 'domains' && (
        <Card title="النطاقات الأكثر زيارة" icon="globe">
          {(d.topDomains || []).length === 0 ? <Empty icon="globe" title="لا توجد نطاقات مسجلة في هذه الفترة" /> : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>النطاق</th><th>التصنيف</th><th>الزيارات</th><th>محجوبة</th><th>آخر زيارة</th><th>الأجهزة</th></tr></thead>
                <tbody>
                  {d.topDomains.map((x) => (
                    <tr key={x.domain}>
                      <td dir="ltr" style={{ fontWeight: 600 }}>{x.domain}</td>
                      <td><Badge tone={CAT_TONE[x.category] === 'danger' ? 'danger' : CAT_TONE[x.category] === 'warn' ? 'warn' : CAT_TONE[x.category] === 'ok' ? 'ok' : 'neutral'}>{x.categoryLabel || x.category}</Badge></td>
                      <td>{x.count}</td>
                      <td>{x.blocked || 0}</td>
                      <td>{fmtAgo(x.lastVisit)}</td>
                      <td className="small muted">{(x.devices || []).join('، ') || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {tab === 'visits' && (
        <Card title="سجل الزيارات الأحدث" icon="clock">
          {(d.visits || []).length === 0 ? <Empty icon="clock" title="لا توجد زيارات مسجلة" /> : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>النطاق</th><th>الطفل</th><th>الجهاز</th><th>التصنيف</th><th>الحالة</th><th>الوقت</th></tr></thead>
                <tbody>
                  {d.visits.map((v) => (
                    <tr key={v.id}>
                      <td dir="ltr">{v.domain}</td>
                      <td>{v.childName || '—'}</td>
                      <td>{v.deviceName || '—'}</td>
                      <td>{v.categoryLabel || v.category}</td>
                      <td>{v.blocked ? <Badge tone="danger">محجوب</Badge> : <Badge tone="muted">مسموح</Badge>}</td>
                      <td className="small">{fmtDateTime(v.ts)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {tab === 'children' && (
        <Card title="الزيارات حسب الطفل" icon="kids">
          {(d.byChild || []).length === 0 ? <Empty icon="kids" title="لا توجد زيارات مرتبطة بأطفال" /> : (
            <div className="stack-sm">
              {d.byChild.map((c) => (
                <div className="row-item" key={c.childId}>
                  <Badge tone="primary">{c.name}</Badge>
                  <div style={{ flex: 1 }}>{c.visits} زيارة — منها {c.blocked} محجوبة</div>
                  <Btn size="sm" variant="secondary" onClick={() => { setChildId(c.childId); setTab('domains'); }}>عرض النطاقات</Btn>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
