import { useCallback, useEffect, useMemo, useState } from 'react';
import { req, fmtDateTime, fmtAgo } from '../api.js';
import { Card, Btn, Field, Input, Select, Textarea, Modal, Badge, Loading, Empty, Notice, Toggle, toast, Icon } from '../ui.jsx';

const CATS = { family: 'أجهزة الأسرة', child: 'أجهزة الأطفال', guest: 'ضيوف', other: 'أجهزة أخرى' };

export default function Devices({ networkId, network, reloadNetworks, toast: t }) {
  const [devices, setDevices] = useState([]);
  const [children, setChildren] = useState([]);
  const [filter, setFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [scanMsg, setScanMsg] = useState('');
  const [editing, setEditing] = useState(null);
  const [saving, setSaving] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [newDev, setNewDev] = useState({ name: '', mac: '', ip: '', category: 'family' });
  const [timeline, setTimeline] = useState(null);

  const load = useCallback(async () => {
    if (!networkId) return;
    try {
      const [d, c] = await Promise.all([req(`/devices?networkId=${networkId}`), req(`/children?networkId=${networkId}`)]);
      setDevices(d.devices || []);
      setChildren(c.children || []);
    } catch (err) {
      t(err.message, 'danger');
    } finally {
      setLoading(false);
    }
  }, [networkId, t]);

  useEffect(() => { setLoading(true); load(); }, [load]);

  const summary = network?.summary || {};
  const canBlock = !!(summary.router?.capabilities?.blockDevice || network?.router?.capabilities?.blockDevice);
  const supportsScan = !!(summary.router || summary.agent || network?.router || network?.agent);

  const filtered = useMemo(() => devices.filter((d) => {
    if (filter === 'online') return d.online;
    if (filter === 'unknown') return !d.known;
    if (filter === 'known') return d.known;
    return true;
  }), [devices, filter]);

  const scan = async () => {
    setScanning(true);
    setScanMsg('');
    try {
      const out = await req(`/networks/${networkId}/scan`, { method: 'POST' });
      setScanMsg(out.message || (out.supported ? `تم الفحص: ${out.found || 0} جهاز` : 'الفحص يحتاج الوكيل المنزلي أو تكامل الراوتر'));
      toast(out.message || 'تم فحص الشبكة', out.supported === false ? 'warn' : 'ok');
      await load();
      await reloadNetworks();
    } catch (err) {
      t(err.message, 'danger');
    } finally {
      setScanning(false);
    }
  };

  const save = async () => {
    setSaving(true);
    try {
      await req(`/devices/${editing.id}`, { method: 'PATCH', body: {
        name: editing.name, ownerName: editing.ownerName, typeLabel: editing.typeLabel, category: editing.category,
        known: editing.known, notes: editing.notes, childId: editing.childId || null,
      } });
      toast('تم حفظ بيانات الجهاز', 'ok');
      setEditing(null);
      await load();
      await reloadNetworks();
    } catch (err) {
      t(err.message, 'danger');
    } finally {
      setSaving(false);
    }
  };

  const addDevice = async () => {
    setSaving(true);
    try {
      await req('/devices', { method: 'POST', body: { ...newDev, networkId } });
      toast('تمت إضافة الجهاز', 'ok');
      setShowAdd(false);
      setNewDev({ name: '', mac: '', ip: '', category: 'family' });
      await load();
    } catch (err) {
      t(err.message, 'danger');
    } finally {
      setSaving(false);
    }
  };

  const remove = async (d) => {
    if (!window.confirm(`حذف الجهاز «${d.name}» من السجلات؟`)) return;
    try {
      await req(`/devices/${d.id}`, { method: 'DELETE' });
      toast('تم حذف الجهاز', 'ok');
      await load();
    } catch (err) { t(err.message, 'danger'); }
  };

  const toggleBlock = async (d) => {
    try {
      const out = await req(`/devices/${d.id}/block`, { method: 'POST', body: { blocked: !d.blocked } });
      toast(out.message || (out.blocked ? 'تم حظر الجهاز من الراوتر' : 'تم إلغاء الحظر'), 'ok');
      await load();
    } catch (err) { t(err.message, 'danger'); }
  };

  const viewTimeline = async (d) => {
    try {
      const out = await req(`/devices/${d.id}/timeline`);
      setTimeline({ device: d, ...out });
    } catch (err) { t(err.message, 'danger'); }
  };

  if (!networkId) return <Empty icon="wifi" title="أضف شبكة أولًا">لا يمكن اكتشاف الأجهزة قبل إضافة شبكة.</Empty>;
  if (loading) return <Loading />;

  return (
    <div className="stack">
      <Card title="فحص الأجهزة المتصلة" subtitle="اكتشاف كل الأجهزة على شبكة الواي فاي — وليس أجهزة الأطفال فقط" icon="devices"
        actions={<div className="row-gap"><Btn icon="plus" variant="secondary" size="sm" onClick={() => setShowAdd(true)}>إضافة يدويًا</Btn><Btn icon="scan" loading={scanning} onClick={scan}>فحص الشبكة الآن</Btn></div>}>
        {!supportsScan && (
          <Notice tone="info" icon="info">اكتشاف الأجهزة يحتاج «الوكيل المنزلي» على جهاز متصل بنفس شبكة الواي فاي أو تكامل راوتر مدعوم. أنشئ وكيلًا وشغّل أمر التشغيل من «إعدادات الحماية ← الوكيل المنزلي» ثم اضغط «فحص الشبكة الآن». يمكنك أيضًا إضافة الأجهزة يدويًا.</Notice>
        )}
        {scanMsg && <Notice tone={supportsScan ? 'info' : 'warn'}>{scanMsg}</Notice>}
        {!supportsScan && !scanMsg && <div className="small muted">بعد تشغيل الوكيل اضغط «فحص الشبكة الآن» ليطلب التطبيق مسحًا فوريًا للشبكة المحلية.</div>}
        {supportsScan && !scanMsg && <div className="small muted">الفحص يستخدم {network?.summary?.agent ? `الوكيل المنزلي (${network.summary.agent.name})` : 'وحدة الراوتر'}.</div>}
      </Card>

      <div className="tabs-row">
        {[['all', `الكل (${devices.length})`], ['online', `متصل (${devices.filter((d) => d.online).length})`], ['unknown', `غير معروف (${devices.filter((d) => !d.known).length})`], ['known', `معروف (${devices.filter((d) => d.known).length})`]].map(([id, label]) => (
          <button type="button" key={id} className={`chip ${filter === id ? 'active' : ''}`} onClick={() => setFilter(id)}>{label}</button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <Empty icon="devices" title="لا توجد أجهزة لعرضها">
          {devices.length === 0 ? 'شغّل «فحص الشبكة الآن» بعد إعداد الوكيل المنزلي أو الراوتر، أو أضف جهازًا يدويًا مؤقتًا.' : 'جرّب تغيير عامل التصفية.'}
        </Empty>
      ) : (
        <div className="grid-2">
          {filtered.map((d) => (
            <div className={`device-card ${d.online ? 'online' : ''}`} key={d.id}>
              <div className="device-head">
                <div className="device-icon"><Icon name={d.category === 'child' ? 'kids' : d.category === 'guest' ? 'user' : d.category === 'family' ? 'home' : 'devices'} size={20} /></div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="device-name">{d.name} {d.known ? <Badge tone="ok">معروف</Badge> : <Badge tone="warn">غير معروف</Badge>}</div>
                  <div className="small muted">{CATS[d.category] || d.category} {d.ownerName ? `— ${d.ownerName}` : ''}</div>
                </div>
                <Badge tone={d.online ? 'ok' : 'muted'}>{d.online ? 'متصل الآن' : 'غير متصل'}</Badge>
              </div>
              <div className="device-meta">
                <div><span className="muted">IP</span> <b dir="ltr">{d.ip || '—'}</b></div>
                <div><span className="muted">MAC</span> <b dir="ltr">{d.mac || '—'}</b></div>
                <div><span className="muted">الشركة</span> {d.vendor || 'غير معروفة'}</div>
                <div><span className="muted">النوع</span> {d.typeLabel || 'غير محدد'}</div>
                <div><span className="muted">أول ظهور</span> {fmtDateTime(d.firstSeen)}</div>
                <div><span className="muted">آخر ظهور</span> {fmtAgo(d.lastSeen)}</div>
                {d.blocked && <div style={{ color: 'var(--danger)' }}><b>محظور من الراوتر</b></div>}
              </div>
              {!d.known && <div className="small muted" style={{ marginTop: 6 }}>الجهاز غير المعروف ليس بالضرورة مخترقًا — راجعه وسمّه إن كان جهازًا تعرفه.</div>}
              <div className="row-gap" style={{ marginTop: 10, flexWrap: 'wrap' }}>
                <Btn size="sm" variant="secondary" icon="edit" onClick={() => setEditing({ ...d, childId: d.childId || '' })}>تعديل</Btn>
                <Btn size="sm" variant="secondary" icon="clock" onClick={() => viewTimeline(d)}>السجل</Btn>
                {canBlock && (
                  <Btn size="sm" variant={d.blocked ? 'secondary' : 'danger'} icon="block" onClick={() => toggleBlock(d)}>{d.blocked ? 'إلغاء الحظر' : 'حظر من الراوتر'}</Btn>
                )}
                <Btn size="sm" variant="ghost" icon="trash" onClick={() => remove(d)}>حذف</Btn>
              </div>
            </div>
          ))}
        </div>
      )}
      {!canBlock && devices.length > 0 && (
        <Notice tone="info" icon="info">حظر جهاز من الراوتر غير مدعوم على هذه الشبكة حاليًا، لذلك لا يظهر زر حظر وهمي. يمكنك حظره عبر صفحة إدارة الراوتر يدويًا أو من قواعد حماية الأطفال.</Notice>
      )}

      <Modal open={!!editing} title={`تعديل الجهاز: ${editing?.name || ''}`} onClose={() => setEditing(null)}
        footer={<><Btn variant="secondary" onClick={() => setEditing(null)}>إلغاء</Btn><Btn loading={saving} onClick={save}>حفظ</Btn></>}>
        {editing && (
          <div className="stack-sm">
            <Field label="اسم الجهاز"><Input value={editing.name || ''} onChange={(e) => setEditing({ ...editing, name: e.target.value })} /></Field>
            <Field label="صاحب الجهاز"><Input value={editing.ownerName || ''} onChange={(e) => setEditing({ ...editing, ownerName: e.target.value })} placeholder="مثال: أحمد، سارة، ضيف" /></Field>
            <Field label="نوع الجهاز (وصف حر)"><Input value={editing.typeLabel || ''} onChange={(e) => setEditing({ ...editing, typeLabel: e.target.value })} placeholder="مثال: هاتف أندرويد، تلفاز ذكي، لابتوب" /></Field>
            <Field label="التصنيف">
              <Select value={editing.category || 'family'} onChange={(e) => setEditing({ ...editing, category: e.target.value })}>
                {Object.entries(CATS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </Select>
            </Field>
            {children.length > 0 && (
              <Field label="ربط بملف طفل" hint="اختر الطفل الذي يستخدم هذا الجهاز">
                <Select value={editing.childId || ''} onChange={(e) => setEditing({ ...editing, childId: e.target.value })}>
                  <option value="">بدون ربط</option>
                  {children.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.age} سنة)</option>)}
                </Select>
              </Field>
            )}
            <Toggle checked={!!editing.known} onChange={(v) => setEditing({ ...editing, known: v })} label="جهاز معروف وموثوق" hint="الأجهزة غير المعروفة تُعرض للمراجعة فقط دون اتهام تلقائي" />
            <Field label="وصف وملاحظات"><Textarea rows={3} value={editing.notes || ''} onChange={(e) => setEditing({ ...editing, notes: e.target.value })} /></Field>
          </div>
        )}
      </Modal>

      <Modal open={showAdd} title="إضافة جهاز يدويًا" onClose={() => setShowAdd(false)}
        footer={<><Btn variant="secondary" onClick={() => setShowAdd(false)}>إلغاء</Btn><Btn loading={saving} onClick={addDevice}>إضافة</Btn></>}>
        <div className="stack-sm">
          <Notice tone="info">أضف جهازًا يدويًا إن لم يتوفر الاكتشاف التلقائي. أدخل MAC إن أردت مطابقته لاحقًا عند تشغيل الوكيل.</Notice>
          <Field label="اسم الجهاز"><Input value={newDev.name} onChange={(e) => setNewDev({ ...newDev, name: e.target.value })} /></Field>
          <Field label="عنوان MAC (اختياري)"><Input dir="ltr" value={newDev.mac} onChange={(e) => setNewDev({ ...newDev, mac: e.target.value })} placeholder="AA:BB:CC:11:22:33" /></Field>
          <Field label="عنوان IP (اختياري)"><Input dir="ltr" value={newDev.ip} onChange={(e) => setNewDev({ ...newDev, ip: e.target.value })} placeholder="192.168.1.10" /></Field>
          <Field label="التصنيف">
            <Select value={newDev.category} onChange={(e) => setNewDev({ ...newDev, category: e.target.value })}>
              {Object.entries(CATS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
          </Field>
        </div>
      </Modal>

      <Modal open={!!timeline} title={`سجل الجهاز: ${timeline?.device?.name || ''}`} onClose={() => setTimeline(null)} wide>
        {timeline && (
          <div className="stack-sm">
            <div className="small muted">أول اتصال: {fmtDateTime(timeline.device.firstSeen)} — آخر ظهور: {fmtDateTime(timeline.device.lastSeen)}</div>
            {(timeline.events || []).length === 0 ? <Empty icon="clock" title="لا توجد أحداث مسجلة لهذا الجهاز بعد" /> : (
              (timeline.events || []).map((ev) => (
                <div className="row-item" key={ev.id}>
                  <Badge tone={ev.alert ? 'warn' : 'neutral'}>{(ev.type || '').replace(/_/g, ' ')}</Badge>
                  <div style={{ flex: 1 }}><div className="row-title">{ev.title}</div><div className="small muted">{ev.detail || ''} — {fmtDateTime(ev.ts)}</div></div>
                </div>
              ))
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
