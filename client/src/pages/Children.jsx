import { useCallback, useEffect, useState } from 'react';
import { req, fmtDateTime, fmtMinutes, num } from '../api.js';
import { Card, Btn, Field, Input, Select, Textarea, Modal, Badge, Loading, Empty, Notice, Toggle, toast, ProgressBar, BarChart } from '../ui.jsx';

const DAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

export default function Children({ networkId, reloadNetworks }) {
  const [data, setData] = useState({ children: [], levels: [], lists: [] });
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(null);
  const [saving, setSaving] = useState(false);
  const [test, setTest] = useState({ childId: '', domain: '', result: null, busy: false });
  const [usage, setUsage] = useState(null);

  const load = useCallback(async () => {
    if (!networkId) return;
    try {
      const out = await req(`/children?networkId=${networkId}`);
      setData({ children: out.children || [], levels: out.levels || [], lists: out.lists || [] });
    } catch (err) { toast(err.message, 'danger'); } finally { setLoading(false); }
  }, [networkId]);

  useEffect(() => { setLoading(true); load(); }, [load]);

  const blank = () => ({
    name: '', age: 10, level: 'strict', deviceIds: [], allowlistText: '', blocklistText: '',
    extraBlocked: [], filteringEnabled: true,
    schedule: { enabled: false, days: { mode: 'weekdays', list: [1, 2, 3, 4, 5] }, start: '15:00', end: '21:00' },
    bedtime: { enabled: false, start: '21:30', end: '06:30' },
    dailyLimitMinutes: 0, warnBeforeMinutes: 0,
  });

  const openEdit = (c) => {
    if (!c) return setEditing(blank());
    setEditing({
      ...c,
      allowlistText: (c.allowlist || []).join('\n'),
      blocklistText: (c.blocklist || []).join('\n'),
      extraBlocked: c.extraBlocked || [],
    });
  };

  const save = async () => {
    if (!editing.name.trim()) return toast('أدخل اسم الطفل', 'warn');
    setSaving(true);
    const body = {
      name: editing.name, age: Number(editing.age), level: editing.level, networkId, deviceIds: editing.deviceIds || [],
      allowlist: editing.allowlistText.split(/[\n,،\s]+/).map((x) => x.trim()).filter(Boolean),
      blocklist: editing.blocklistText.split(/[\n,،\s]+/).map((x) => x.trim()).filter(Boolean),
      extraBlocked: editing.extraBlocked || [], filteringEnabled: !!editing.filteringEnabled,
      schedule: editing.schedule, bedtime: editing.bedtime,
      dailyLimitMinutes: Number(editing.dailyLimitMinutes) || 0, warnBeforeMinutes: Number(editing.warnBeforeMinutes) || 0,
    };
    try {
      if (editing.id) await req(`/children/${editing.id}`, { method: 'PATCH', body });
      else await req('/children', { method: 'POST', body });
      toast(editing.id ? 'تم تحديث ملف الطفل وقواعده' : 'تمت إضافة ملف الطفل', 'ok');
      setEditing(null);
      await load();
      await reloadNetworks();
    } catch (err) { toast(err.message, 'danger'); } finally { setSaving(false); }
  };

  const remove = async (c) => {
    if (!window.confirm(`حذف ملف الطفل «${c.name}»؟ سيتم فك ربط أجهزته وحذف سجل زياراته.`)) return;
    try { await req(`/children/${c.id}`, { method: 'DELETE' }); toast('تم حذف الملف', 'ok'); await load(); await reloadNetworks(); }
    catch (err) { toast(err.message, 'danger'); }
  };

  const runTest = async (childId) => {
    if (!test.domain.trim()) return toast('أدخل نطاقًا للاختبار', 'warn');
    setTest((t) => ({ ...t, childId, busy: true, result: null }));
    try {
      const out = await req(`/children/${childId}/test`, { method: 'POST', body: { domain: test.domain } });
      setTest((t) => ({ ...t, childId, busy: false, result: out }));
    } catch (err) { setTest((t) => ({ ...t, childId, busy: false })); toast(err.message, 'danger'); }
  };

  const loadUsage = async (c) => {
    try {
      const out = await req(`/children/${c.id}/usage?days=7`);
      setUsage(out);
    } catch (err) { toast(err.message, 'danger'); }
  };

  if (!networkId) return <Empty icon="wifi" title="أضف شبكة أولًا" />;
  if (loading) return <Loading />;
  const level = data.levels.find((l) => l.id === editing?.level);

  return (
    <div className="stack">
      <Card title="ملفات الأطفال" subtitle="أضف طفلًا لكل ابن أو ابنة واربط جهازه — القواعد تُطبَّق عبر الوكيل المنزلي أو وحدة الراوتر" icon="kids"
        actions={<Btn icon="plus" onClick={() => openEdit(null)}>إضافة طفل</Btn>}>
        {data.children.length === 0 ? (
          <Empty icon="kids" title="لم تُضف أي ملفات أطفال بعد">
            بعد إضافة الطفل وربط جهازه، فعّل «الوكيل المنزلي» من إعدادات الحماية لتطبيق الحجب وتنبيهات المحاولات فعليًا.
          </Empty>
        ) : (
          <div className="grid-2">
            {data.children.map((c) => (
              <div className="device-card" key={c.id}>
                <div className="device-head">
                  <div className="device-icon"><Badge tone="primary">{c.age} سنة</Badge></div>
                  <div style={{ flex: 1 }}>
                    <div className="device-name">{c.name}</div>
                    <div className="small muted">{c.levelLabel}</div>
                  </div>
                  <Badge tone={c.filteringEnabled ? 'ok' : 'muted'}>{c.filteringEnabled ? 'الفلترة مفعّلة' : 'الفلترة متوقفة'}</Badge>
                </div>
                <div className="device-meta">
                  <div><span className="muted">الأجهزة المرتبطة</span> {c.devices?.length ? c.devices.map((d) => `${d.name}${d.online ? ' (متصل)' : ''}`).join('، ') : 'لا يوجد — اربط جهازًا'}</div>
                  <div><span className="muted">جدول الاستخدام</span> {c.schedule?.enabled ? `${c.schedule.start} إلى ${c.schedule.end}` : 'غير مفعّل'}</div>
                  <div><span className="muted">وقت النوم</span> {c.bedtime?.enabled ? `${c.bedtime.start} إلى ${c.bedtime.end}` : 'غير مفعّل'}</div>
                  <div><span className="muted">الحد اليومي</span> {c.dailyLimitMinutes ? fmtMinutes(c.dailyLimitMinutes) : 'بدون حد'}</div>
                  <div><span className="muted">استخدام اليوم</span> {fmtMinutes(c.usageToday?.minutes ?? c.usageToday?.usedMinutes ?? 0)}</div>
                </div>
                <div className="row-gap" style={{ marginTop: 10, flexWrap: 'wrap' }}>
                  <Btn size="sm" icon="edit" onClick={() => openEdit(c)}>تعديل القواعد</Btn>
                  <Btn size="sm" variant="secondary" icon="clock" onClick={() => loadUsage(c)}>الاستخدام الأسبوعي</Btn>
                  {c.devices?.[0] && <Btn size="sm" variant="secondary" icon="globe" onClick={() => { setTest({ childId: c.id, domain: '', result: null, busy: false }); }}>اختبار نطاق</Btn>}
                  <Btn size="sm" variant="ghost" icon="trash" onClick={() => remove(c)}>حذف</Btn>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card title="قواعد الفلترة والمحتوى" icon="block">
        <div className="small muted">القواعد المفعّلة حسب المستوى:</div>
        <div className="stack-sm" style={{ marginTop: 8 }}>
          {data.levels.map((l) => (
            <div className="row-item" key={l.id}>
              <Badge tone="primary">{l.label}</Badge>
              <div style={{ flex: 1 }}>
                <div className="row-title">{l.description}</div>
                <div className="small muted">يحجب: {(l.blocked || []).join('، ')}</div>
              </div>
            </div>
          ))}
        </div>
        <Notice tone="info" icon="info" style={{ marginTop: 10 }}>
          الفلترة تعتمد على حجب النطاقات (DNS) عبر الوكيل المنزلي. لا يستطيع الراوتر ولا التطبيق قراءة محتوى صفحات HTTPS أو رسائل الأطفال؛ متابعة سجل Chrome الكامل تحتاج تطبيقًا مرافقًا على جهاز الطفل بموافقة صريحة (غير مضمن حاليًا).
        </Notice>
      </Card>

      {data.children.length > 0 && (
        <Card title="اختبار قاعدة طفل" subtitle="تحقق هل سيُحجب نطاق معيّن لهذا الطفل ولماذا" icon="search">
          <div className="form-row">
            <Field label="الطفل">
              <Select value={test.childId || data.children[0].id} onChange={(e) => setTest({ ...test, childId: e.target.value, result: null })}>
                {data.children.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </Field>
            <Field label="النطاق"><Input dir="ltr" value={test.domain} onChange={(e) => setTest({ ...test, domain: e.target.value })} placeholder="example.com" /></Field>
            <Btn loading={test.busy} icon="search" onClick={() => runTest(test.childId || data.children[0].id)}>اختبار</Btn>
          </div>
          {test.result && (
            <Notice tone={test.result.blocked ? 'warn' : 'ok'} icon={test.result.blocked ? 'block' : 'check'} style={{ marginTop: 10 }}>
              <b dir="ltr">{test.result.domain}</b> — {test.result.blocked ? `محجوب (${test.result.label || ''})` : 'مسموح'}
              {test.result.reason ? ` — السبب: ${test.result.reason}` : ''}
              {test.result.allowlisted ? ' (موجود في قائمة السماح اليدوية)' : ''}
              {!test.result.filteringActive ? ' — ملاحظة: التطبيق الفعلي للفلترة على الأجهزة غير نشط حاليًا.' : ''}
            </Notice>
          )}
        </Card>
      )}

      <Modal open={!!editing} title={editing?.id ? `تعديل قواعد ${editing.name}` : 'إضافة ملف طفل'} onClose={() => setEditing(null)} wide
        footer={<><Btn variant="secondary" onClick={() => setEditing(null)}>إلغاء</Btn><Btn loading={saving} onClick={save}>حفظ</Btn></>}>
        {editing && (
          <div className="stack">
            <div className="form-row">
              <Field label="اسم الطفل"><Input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} placeholder="مثال: يوسف" /></Field>
              <Field label="العمر (سنة)"><Input type="number" min={1} max={18} value={editing.age} onChange={(e) => setEditing({ ...editing, age: Number(e.target.value), level: editing.id ? editing.level : (Number(e.target.value) <= 10 ? 'strict' : Number(e.target.value) <= 13 ? 'balanced' : 'teen') })} /></Field>
              <Field label="مستوى الحماية">
                <Select value={editing.level} onChange={(e) => setEditing({ ...editing, level: e.target.value })}>
                  {data.levels.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
                </Select>
              </Field>
            </div>
            {level && <div className="small muted">{level.description}</div>}
            <Field label="الأجهزة المرتبطة" hint="اختر جهاز الطفل من الأجهزة المكتشفة أو المضافة">
              <div className="check-list">
                {(editing.availableDevices || []).length === 0 && <div className="small muted">لا توجد أجهزة متاحة — أضف/اكتشف أجهزة أولًا من صفحة الأجهزة.</div>}
                {(editing.availableDevices || []).map((d) => (
                  <label key={d.id} className="check-item">
                    <input type="checkbox" checked={(editing.deviceIds || []).includes(d.id)}
                      onChange={(e) => setEditing({ ...editing, deviceIds: e.target.checked ? [...new Set([...(editing.deviceIds || []), d.id])] : (editing.deviceIds || []).filter((x) => x !== d.id) })} />
                    <span>{d.name} {d.ip ? `(${d.ip})` : ''} {d.online ? '— متصل' : ''}</span>
                  </label>
                ))}
              </div>
            </Field>
            <Toggle checked={!!editing.filteringEnabled} onChange={(v) => setEditing({ ...editing, filteringEnabled: v })} label="تفعيل الفلترة لهذا الطفل" hint="يتطلب وكيلًا منزليًا نشطًا لتطبيق الحجب على شبكة البيت" />

            <div className="grid-2">
              <div className="stack-sm">
                <div className="section-title">جدول ساعات الاستخدام</div>
                <Toggle checked={!!editing.schedule?.enabled} onChange={(v) => setEditing({ ...editing, schedule: { ...editing.schedule, enabled: v } })} label="السماح بالاتصال خلال الجدول فقط" />
                {editing.schedule?.enabled && (
                  <>
                    <div className="form-row">
                      <Field label="من"><Input type="time" value={editing.schedule.start} onChange={(e) => setEditing({ ...editing, schedule: { ...editing.schedule, start: e.target.value } })} /></Field>
                      <Field label="إلى"><Input type="time" value={editing.schedule.end} onChange={(e) => setEditing({ ...editing, schedule: { ...editing.schedule, end: e.target.value } })} /></Field>
                    </div>
                    <Field label="الأيام">
                      <div className="check-list">
                        {DAYS.map((d, i) => (
                          <label key={d} className="check-item">
                            <input type="checkbox" checked={(editing.schedule.days?.list || []).includes(i)}
                              onChange={(e) => setEditing({ ...editing, schedule: { ...editing.schedule, days: { mode: 'custom', list: e.target.checked ? [...new Set([...(editing.schedule.days?.list || []), i])] : (editing.schedule.days?.list || []).filter((x) => x !== i) } } })} />
                            <span>{d}</span>
                          </label>
                        ))}
                      </div>
                    </Field>
                  </>
                )}
              </div>
              <div className="stack-sm">
                <div className="section-title">وقت النوم والحد اليومي</div>
                <Toggle checked={!!editing.bedtime?.enabled} onChange={(v) => setEditing({ ...editing, bedtime: { ...editing.bedtime, enabled: v } })} label="منع الاتصال وقت النوم" />
                {editing.bedtime?.enabled && (
                  <div className="form-row">
                    <Field label="يبدأ"><Input type="time" value={editing.bedtime.start} onChange={(e) => setEditing({ ...editing, bedtime: { ...editing.bedtime, start: e.target.value } })} /></Field>
                    <Field label="ينتهي"><Input type="time" value={editing.bedtime.end} onChange={(e) => setEditing({ ...editing, bedtime: { ...editing.bedtime, end: e.target.value } })} /></Field>
                  </div>
                )}
                <div className="form-row">
                  <Field label="حد يومي (دقيقة)" hint="0 = بدون حد"><Input type="number" min={0} max={1440} value={editing.dailyLimitMinutes} onChange={(e) => setEditing({ ...editing, dailyLimitMinutes: Number(e.target.value) })} /></Field>
                  <Field label="تنبيه قبل (دقيقة)"><Input type="number" min={0} max={60} value={editing.warnBeforeMinutes} onChange={(e) => setEditing({ ...editing, warnBeforeMinutes: Number(e.target.value) })} /></Field>
                </div>
              </div>
            </div>

            <div className="grid-2">
              <Field label="قائمة السماح اليدوية" hint="نطاق في كل سطر أو مفصولة بفاصلة — تتجاوز الحجب">
                <Textarea rows={3} dir="ltr" value={editing.allowlistText} onChange={(e) => setEditing({ ...editing, allowlistText: e.target.value })} placeholder="school.edu" />
              </Field>
              <Field label="قائمة الحظر اليدوية" hint="نطاق في كل سطر — تُحجب دائمًا لهذا الطفل">
                <Textarea rows={3} dir="ltr" value={editing.blocklistText} onChange={(e) => setEditing({ ...editing, blocklistText: e.target.value })} placeholder="tiktok.com" />
              </Field>
            </div>
            <Field label="فئات إضافية ممنوعة فوق المستوى">
              <div className="check-list">
                {[['social', 'شبكات تواصل اجتماعي'], ['video', 'فيديو وبث'], ['gaming', 'ألعاب'], ['ads', 'إعلانات وتتبع'], ['shopping', 'تسوق'], ['news', 'أخبار']].map(([id, label]) => (
                  <label key={id} className="check-item">
                    <input type="checkbox" checked={(editing.extraBlocked || []).includes(id)}
                      onChange={(e) => setEditing({ ...editing, extraBlocked: e.target.checked ? [...new Set([...(editing.extraBlocked || []), id])] : (editing.extraBlocked || []).filter((x) => x !== id) })} />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
            </Field>
          </div>
        )}
      </Modal>

      <Modal open={!!usage} title={`استخدام ${usage?.child?.name || ''} — آخر 7 أيام`} onClose={() => setUsage(null)} wide>
        {usage && (
          <div className="stack">
            <div className="stats-grid">
              <div className="stat-box"><div className="stat-label">إجمالي الزيارات اليومية</div><div className="stat-value">{usage.usage?.today?.visits ?? 0}</div></div>
              <div className="stat-box"><div className="stat-label">محاولات محظورة</div><div className="stat-value">{usage.usage?.today?.blocked ?? 0}</div></div>
              <div className="stat-box"><div className="stat-label">الحد اليومي</div><div className="stat-value">{usage.limitMinutes ? fmtMinutes(usage.limitMinutes) : 'بدون'}</div></div>
            </div>
            {(usage.usage?.days || []).length > 0 && (
              <BarChart data={(usage.usage.days || []).map((d) => ({ label: DAYS[new Date(d.date).getDay()], value: d.visits ?? 0, color: 'var(--primary)' }))} unit="زيارة" />
            )}
            {(usage.visits || []).length === 0 ? <Empty icon="globe" title="لا توجد زيارات مسجلة بعد">
              تُسجَّل الزيارات من الوكيل المنزلي عند تفعيل تقارير التصفح.
            </Empty> : (
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>النطاق</th><th>التصنيف</th><th>الحالة</th><th>الوقت</th></tr></thead>
                  <tbody>
                    {usage.visits.slice(0, 50).map((v) => (
                      <tr key={v.id}><td dir="ltr">{v.domain}</td><td>{v.categoryLabel || v.category}</td><td>{v.blocked ? 'محجوب' : 'مسموح'}</td><td>{fmtDateTime(v.ts)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
