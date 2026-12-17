import { useCallback, useEffect, useState } from 'react';
import { req, fmtDateTime, fmtAgo } from '../api.js';
import { Card, Btn, Field, Input, Select, Textarea, Modal, Badge, Loading, Empty, Notice, Toggle, toast } from '../ui.jsx';

const CONN_TYPES = { fiber: 'ألياف بصرية', dsl: 'خط هاتفي DSL', cable: 'كابل', mobile: 'إنترنت متنقل', other: 'أخرى' };

function AgentSection({ networkId, isOwner, apiBase }) {
  const [agents, setAgents] = useState([]);
  const [name, setName] = useState('');
  const [created, setCreated] = useState(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!networkId) return;
    try { const out = await req(`/agents?networkId=${networkId}`); setAgents(out.agents || []); }
    catch (err) { toast(err.message, 'danger'); } finally { setLoading(false); }
  }, [networkId]);

  useEffect(() => { setLoading(true); load(); }, [load]);

  const create = async () => {
    setBusy(true);
    try {
      const out = await req('/agents', { method: 'POST', body: { networkId, name: name || 'وكيل منزلي' } });
      setCreated(out.agent);
      setName('');
      toast('تم إنشاء رمز الوكيل المنزلي', 'ok');
      await load();
    } catch (err) { toast(err.message, 'danger'); } finally { setBusy(false); }
  };

  const remove = async (id) => {
    if (!window.confirm('حذف هذا الوكيل؟ سيتوقف عن العمل حتى تعيد إضافته.')) return;
    try { await req(`/agents/${id}`, { method: 'DELETE' }); toast('تم حذف الوكيل', 'ok'); await load(); }
    catch (err) { toast(err.message, 'danger'); }
  };

  const copy = async (text) => {
    try { await navigator.clipboard.writeText(text); toast('تم النسخ', 'ok'); } catch { toast('انسخ النص يدويًا', 'warn'); }
  };

  const cmd = created ? `curl -fsSL ${apiBase}/agent.mjs -o home-agent.mjs && node home-agent.mjs --server ${apiBase} --token ${created.token}` : '';
  const cmdWin = created ? `irm ${apiBase}/agent.mjs -OutFile home-agent.mjs; node home-agent.mjs --server ${apiBase} --token ${created.token}` : '';

  return (
    <Card title="الوكيل المنزلي" subtitle="أداة تعمل على جهاز داخل منزلك لاكتشاف الأجهزة وفلترة DNS" icon="devices"
      actions={isOwner ? (
        <div className="row-gap">
          <Input placeholder="اسم الوكيل (مثال: هاتف الأب)" value={name} onChange={(e) => setName(e.target.value)} style={{ minWidth: 160 }} />
          <Btn size="sm" icon="plus" loading={busy} onClick={create}>إنشاء وكيل</Btn>
        </div>
      ) : null}>
      <Notice tone="info" icon="info">
        الوكيل المنزلي برنامج Node.js صغير (بدون تثبيت مكتبات) تشغّله على أي جهاز في شبكة البيت (حاسوب أو رزبيري باي أو تلفون بأداة Termux).
        يفحص الشبكة المحلية بمسح نشط (فحص عناوين الشبكة + جدول ARP) كل 30 ثانية وعند ضغط «فحص الشبكة الآن» في قسم الأجهزة، ويستقبل قواعد حجب الأطفال من التطبيق. الفلترة الفعلية تحتاج توجيه DNS في الراوتر إلى عنوان الوكيل إذا رغبت بها.
        التطبيق وحده (بدون الوكيل أو راوتر متوافق) لا يستطيع رؤية الأجهزة المتصلة بشبكة المنزل لأن ذلك مستحيل تقنيًا من صفحة ويب.
      </Notice>
      {created && (
        <Notice tone="warn" style={{ marginTop: 10 }}>
          <div><strong>انسخ الرمز الآن — لن يُظهر مرة أخرى:</strong></div>
          <div dir="ltr" className="mono" style={{ wordBreak: 'break-all', margin: '6px 0' }}>{created.token}</div>
          <div>أمر التشغيل (Linux / macOS / Android Termux) — ينزّل الوكيل ويشغّله مباشرة:</div>
          <pre dir="ltr" style={{ whiteSpace: 'pre-wrap', background: 'var(--surface-2)', padding: 8, borderRadius: 8 }}>{cmd}</pre>
          <Btn size="sm" variant="secondary" onClick={() => copy(cmd)}>نسخ أمر Linux / Mac</Btn>
          <div style={{ marginTop: 8 }}>أمر التشغيل على Windows (PowerShell):</div>
          <pre dir="ltr" style={{ whiteSpace: 'pre-wrap', background: 'var(--surface-2)', padding: 8, borderRadius: 8 }}>{cmdWin}</pre>
          <Btn size="sm" variant="secondary" onClick={() => copy(cmdWin)}>نسخ أمر Windows</Btn>
          <div style={{ marginTop: 8 }} className="small">شغّل الوكيل على جهاز متصل بنفس شبكة الواي فاي واتركه يعمل، ثم اضغط «فحص الشبكة الآن» من قسم «الأجهزة» — سينفذ الوكيل مسحًا فوريًا ويعرض النتائج خلال ثوانٍ.</div>
        </Notice>
      )}
      {loading ? <Loading /> : agents.length === 0 ? (
        <div style={{ marginTop: 10 }} className="small muted">لا يوجد وكيل منزلي مرتبط بهذه الشبكة بعد.</div>
      ) : (
        <div className="stack-sm" style={{ marginTop: 10 }}>
          {agents.map((a) => {
            const online = a.online !== undefined ? a.online : (a.lastSeen && Date.now() - a.lastSeen < 60 * 1000);
            return (
              <div className="row-item" key={a.id}>
                <Badge tone={online ? 'ok' : 'muted'}>{online ? 'متصل' : 'غير متصل'}</Badge>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 600 }}>{a.name}</div>
                  <div className="small muted">آخر ظهور: {a.lastSeen ? fmtAgo(a.lastSeen) : 'لم يتصل بعد'} — أجهزة مرصودة: {a.hostCount}{a.hostCountAt ? ` (آخر مسح: ${fmtAgo(a.hostCountAt)})` : ' (لم يمسح بعد)'} — القدرات: {(a.capabilities || []).join('، ') || '—'}</div>
                  {online && <div className="small muted">شغّل «فحص الشبكة الآن» من قسم الأجهزة لطلب مسح فوري من هذا الوكيل.</div>}
                </div>
                {isOwner && <Btn size="sm" variant="danger" icon="trash" onClick={() => remove(a.id)}>حذف</Btn>}
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}

export default function Settings({ networkId, networks, network, user, reloadNetworks }) {
  const isOwner = user?.role === 'owner';
  const isOwnerOrAdmin = user?.role === 'owner' || user?.role === 'admin';
  const apiBase = window.location.origin;
  const meta = null;
  const [settings, setSettings] = useState(null);
  const [loading, setLoading] = useState(true);
  const [editNetwork, setEditNetwork] = useState(null);
  const [newNetwork, setNewNetwork] = useState(null);
  const [lists, setLists] = useState(null);
  const [refreshingLists, setRefreshingLists] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState(null);

  const load = useCallback(async () => {
    try {
      const [s, l] = await Promise.all([req('/settings'), req('/blocklists/status').catch(() => null)]);
      setSettings(s);
      if (l) setLists(l.lists || l);
    } catch (err) { toast(err.message, 'danger'); } finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);

  const startEdit = (n) => {
    setEditNetwork(n);
    setForm({
      name: n.name || '', ssid: n.ssid || '', isp: n.isp || '', routerBrand: n.routerBrand || '', routerModel: n.routerModel || '',
      adminUrl: n.adminUrl || '', connectionType: n.connectionType || 'fiber', bands: n.bands || [], gateway: n.gateway || '', notes: n.notes || '',
      integration: { type: n.integration?.type || 'none', host: n.integration?.host || '', port: n.integration?.port || 49000, username: n.integration?.username || '', password: '' },
    });
  };

  const saveEdit = async () => {
    setBusy(true);
    try {
      await req(`/networks/${editNetwork.id}`, { method: 'PATCH', body: form });
      toast('تم حفظ بيانات الشبكة', 'ok');
      setEditNetwork(null);
      setForm(null);
      await reloadNetworks();
    } catch (err) { toast(err.message, 'danger'); } finally { setBusy(false); }
  };

  const createNetwork = async () => {
    if (!newNetwork.name?.trim()) return toast('اسم الشبكة مطلوب', 'warn');
    setBusy(true);
    try {
      await req('/networks', { method: 'POST', body: newNetwork });
      toast('تمت إضافة الشبكة', 'ok');
      setNewNetwork(null);
      setNewNetwork(null);
      await reloadNetworks();
    } catch (err) { toast(err.message, 'danger'); } finally { setBusy(false); }
  };

  const saveSettings = async (patch) => {
    try {
      const out = await req('/settings', { method: 'PATCH', body: patch });
      setSettings((s) => ({ ...s, global: out.global }));
      toast('تم حفظ الإعدادات', 'ok');
    } catch (err) { toast(err.message, 'danger'); }
  };

  const toggleAlert = (key) => {
    const alerts = { ...(settings?.global?.alerts || {}), [key]: !settings?.global?.alerts?.[key] };
    setSettings((s) => ({ ...s, global: { ...s.global, alerts } }));
    saveSettings({ alerts });
  };

  const deleteNetwork = async (n) => {
    if (!window.confirm(`حذف الشبكة «${n.name}» وكل أجهزتها وبياناتها؟`)) return;
    setBusy(true);
    try { await req(`/networks/${n.id}`, { method: 'DELETE' }); toast('تم حذف الشبكة', 'ok'); await reloadNetworks(); }
    catch (err) { toast(err.message, 'danger'); } finally { setBusy(false); }
  };

  const makePrimary = async (n) => {
    try { await req(`/networks/${n.id}/primary`, { method: 'POST' }); toast('تم تعيين الشبكة الأساسية', 'ok'); await reloadNetworks(); }
    catch (err) { toast(err.message, 'danger'); }
  };

  const refreshListsNow = async () => {
    setRefreshingLists(true);
    try {
      const out = await req('/blocklists/refresh', { method: 'POST' });
      setLists(out.status || null);
      toast('تم تحديث قوائم الحجب المجانية من المصادر', 'ok');
    } catch (err) { toast(err.message, 'danger'); } finally { setRefreshingLists(false); }
  };

  const alertLabels = {
    newDevice: 'اتصال جهاز جديد', unknownDevice: 'ظهور جهاز غير معروف', lowSpeed: 'انخفاض سرعة الإنترنت',
    blockedSite: 'محاولة وصول لنطاق محظور', internetOutage: 'انقطاع الإنترنت', usageLimit: 'تجاوز وقت الاستخدام', filteringStopped: 'تعطل الفلترة أو انتهاء فترة الحماية',
  };

  return (
    <div className="stack">
      <Card title="الشبكات" subtitle="لكل شبكة لوحة مستقلة بأجهزتها وإعداداتها وتقاريرها" icon="wifi"
        actions={isOwner ? <Btn size="sm" icon="plus" onClick={() => setNewNetwork({ name: '', ssid: '', isp: '', routerBrand: 'Orange', routerModel: '', adminUrl: '', connectionType: 'fiber', bands: ['2.4GHz', '5GHz'], notes: '' })}>إضافة شبكة</Btn> : null}>
        <div className="stack-sm">
          {(networks || []).map((n) => (
            <div className="row-item" key={n.id}>
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 700 }}>{n.name} {n.isPrimary && <Badge tone="primary">أساسية</Badge>} {n.id === networkId && <Badge tone="ok">مفتوحة الآن</Badge>}</div>
                <div className="small muted">اسم الواي فاي: {n.ssid || '—'} — المزود: {n.isp || '—'} — الراوتر: {n.routerBrand || '—'} {n.routerModel || ''} — عنوان الإدارة: {n.adminUrl || '—'}</div>
              </div>
              {isOwner && (
                <div className="row-gap">
                  <Btn size="sm" variant="secondary" icon="edit" onClick={() => startEdit(n)}>تعديل</Btn>
                  {!n.isPrimary && <Btn size="sm" variant="secondary" onClick={() => makePrimary(n)}>تعيين كأساسية</Btn>}
                  <Btn size="sm" variant="danger" icon="trash" loading={busy} onClick={() => deleteNetwork(n)}>حذف</Btn>
                </div>
              )}
            </div>
          ))}
        </div>
      </Card>

      {networkId && <AgentSection networkId={networkId} isOwner={isOwnerOrAdmin} apiBase={apiBase || window.location.origin} />}

      <Card title="مركز التنبيهات" icon="bell">
        {loading && !settings ? <Loading /> : (
          <div className="stack-sm">
            {Object.entries(alertLabels).map(([key, label]) => (
              <Toggle key={key} checked={!!settings?.global?.alerts?.[key]} onChange={() => toggleAlert(key)} label={label} disabled={!isOwner} />
            ))}
          </div>
        )}
      </Card>

      <Card title="قوائم الحجب المجانية" icon="shield">
        {lists?.items || lists?.lists || Array.isArray(lists) ? (
          <div className="stack-sm">
            {(lists.items || lists.lists || lists).map((l, i) => (
              <div className="row-item" key={linkKey(l, i)}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 600 }}>{l.name || l.label || 'قائمة'}</div>
                  <div className="small muted">{l.description || ''} {l.rules ? `— عدد القواعد: ${l.rules}` : ''} {l.updatedAt ? `— آخر تحديث: ${fmtDateTime(l.updatedAt)}` : ''}</div>
                </div>
                <Badge tone={l.ok === false || l.status === 'error' ? 'danger' : l.status === 'bundled' ? 'neutral' : 'ok'}>{l.ok === false || l.status === 'error' ? 'تعذر التحديث — النسخة المدمجة تعمل' : l.status === 'bundled' ? 'مدمجة' : 'محدّثة'}</Badge>
              </div>
            ))}
            {isOwner && <div><Btn size="sm" variant="secondary" icon="refresh" loading={refreshingLists} onClick={refreshListsNow}>تحديث القوائم من الإنترنت</Btn></div>}
          </div>
        ) : (
          <div className="small muted">قوائم الحجب المدمجة المجانية تعمل دائمًا. {isOwner && <Btn size="sm" variant="secondary" loading={refreshingLists} onClick={refreshListsNow}>تحديث القوائم</Btn>}</div>
        )}
      </Card>

      <Card title="الخصوصية والبيانات" icon="settings">
        <div className="stack-sm">
          {isOwner && (
            <div className="row-gap" style={{ flexWrap: 'wrap' }}>
              <a className="btn btn-secondary" href="/api/backup/export" download>تصدير نسخة احتياطية</a>
              <Btn variant="secondary" onClick={() => window.location.href = '/api/reports/export?period=monthly&format=json'}>تنزيل التقرير الشهري</Btn>
              <Btn variant="danger" onClick={async () => { if (window.confirm('حذف كل البيانات نهائيًا؟ سيرجع التطبيق لحالة التهيئة الأولى.')) { await req('/data/wipe', { method: 'POST' }); toast('تم حذف بيانات التطبيق', 'ok'); window.location.reload(); } }}>حذف كل البيانات</Btn>
            </div>
          )}
          <div className="small muted">تُخزَّن البيانات محليًا في مجلد data داخل مساحة التطبيق. كلمات المرور وكلمات مرور الراوتر مشفّرة، ولا تُرسل بيانات الأسرة لأي طرف خارجي.</div>
          <div className="small muted">حدود الخطة المجانية: خادم التطبيق قد يتوقف عند عدم الاستخدام، والتخزين على القرص مؤقت في الاستضافة المجانية. للاستخدام الدائم محليًا شغّل التطبيق على جهاز في البيت (التفاصيل في README).</div>
        </div>
      </Card>

      {editNetwork && form && (
        <Modal title={`تعديل الشبكة: ${editNetwork.name}`} onClose={() => { setEditNetwork(null); setForm(null); }} size="lg"
          footer={<><Btn variant="secondary" onClick={() => { setEditNetwork(null); setForm(null); }}>إلغاء</Btn><Btn icon="save" loading={busy} onClick={saveEdit}>حفظ</Btn></>}>
          <div className="form-grid">
            <Field label="اسم الشبكة"><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
            <Field label="اسم شبكة الواي فاي (SSID)"><Input value={form.ssid} onChange={(e) => setForm({ ...form, ssid: e.target.value })} /></Field>
            <Field label="مزود الخدمة"><Input value={form.isp} onChange={(e) => setForm({ ...form, isp: e.target.value })} /></Field>
            <Field label="شركة الراوتر"><Input value={form.routerBrand} onChange={(e) => setForm({ ...form, routerBrand: e.target.value })} /></Field>
            <Field label="موديل الراوتر" hint="اتركه فارغًا إن لم يكن معروفًا"><Input value={form.routerModel} onChange={(e) => setForm({ ...form, routerModel: e.target.value })} /></Field>
            <Field label="عنوان صفحة إدارة الراوتر"><Input dir="ltr" value={form.adminUrl} onChange={(e) => setForm({ ...form, adminUrl: e.target.value })} placeholder="http://192.168.1.1" /></Field>
            <Field label="نوع الاتصال">
              <Select value={form.connectionType} onChange={(e) => setForm({ ...form, connectionType: e.target.value })}>
                {Object.entries(CONN_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </Select>
            </Field>
            <Field label="عنوان البوابة (Gateway)"><Input dir="ltr" value={form.gateway} onChange={(e) => setForm({ ...form, gateway: e.target.value })} placeholder="192.168.1.1" /></Field>
          </div>
          <Field label="النطاقات المدعومة">
            <div className="row-gap" style={{ flexWrap: 'wrap' }}>
              {['2.4GHz', '5GHz', '6GHz'].map((b) => (
                <label key={b} className="check-label">
                  <input type="checkbox" checked={(form.bands || []).includes(b)} onChange={(e) => setForm({ ...form, bands: e.target.checked ? [...(form.bands || []), b] : (form.bands || []).filter((x) => x !== b) })} />
                  <span dir="ltr">{b}</span>
                </label>
              ))}
            </div>
          </Field>
          <Field label="ملاحظات"><Textarea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
          <div className="section-title" style={{ marginTop: 10 }}>تكامل الراوتر</div>
          <Field label="نوع التكامل" hint="TR-064 معيار إدارة رسمي تدعمه بعض الراوترات. إن لم يدعمه راوترك فاتركه «بدون تكامل» واستخدم الوكيل المنزلي.">
            <Select value={form.integration.type} onChange={(e) => setForm({ ...form, integration: { ...form.integration, type: e.target.value } })}>
              {(meta?.drivers || [{ id: 'none', label: 'بدون تكامل' }, { id: 'tr064', label: 'TR-064' }]).map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
            </Select>
          </Field>
          {form.integration.type !== 'none' && (
            <div className="form-grid">
              <Field label="عنوان الراوتر (المضيف)"><Input dir="ltr" value={form.integration.host} onChange={(e) => setForm({ ...form, integration: { ...form.integration, host: e.target.value } })} placeholder="192.168.1.1" /></Field>
              <Field label="المنفذ"><Input type="number" value={form.integration.port} onChange={(e) => setForm({ ...form, integration: { ...form.integration, port: Number(e.target.value) } })} /></Field>
              <Field label="اسم المستخدم"><Input value={form.integration.username} onChange={(e) => setForm({ ...form, integration: { ...form.integration, username: e.target.value } })} /></Field>
              <Field label="كلمة مرور الراوتر" hint="تُحفظ مشفّرة ولا تُعرض مرة أخرى"><Input type="password" value={form.integration.password} onChange={(e) => setForm({ ...form, integration: { ...form.integration, password: e.target.value } })} placeholder="اتركها فارغة للإبقاء على المحفوظة" /></Field>
            </div>
          )}
        </Modal>
      )}

      {newNetwork && (
        <Modal title="إضافة شبكة جديدة" onClose={() => setNewNetwork(null)} size="lg"
          footer={<><Btn variant="secondary" onClick={() => setNewNetwork(null)}>إلغاء</Btn><Btn icon="save" loading={busy} onClick={createNetwork}>إضافة</Btn></>}>
          <div className="form-grid">
            <Field label="اسم الشبكة"><Input value={newNetwork.name} onChange={(e) => setNewNetwork({ ...newNetwork, name: e.target.value })} placeholder="مثال: شبكة المنزل" /></Field>
            <Field label="اسم شبكة الواي فاي (SSID)"><Input value={newNetwork.ssid} onChange={(e) => setNewNetwork({ ...newNetwork, ssid: e.target.value })} placeholder="مثال: عزام" /></Field>
            <Field label="مزود الخدمة"><Input value={newNetwork.isp} onChange={(e) => setNewNetwork({ ...newNetwork, isp: e.target.value })} /></Field>
            <Field label="شركة الراوتر"><Input value={newNetwork.routerBrand} onChange={(e) => setNewNetwork({ ...newNetwork, routerBrand: e.target.value })} /></Field>
            <Field label="موديل الراوتر"><Input value={newNetwork.routerModel} onChange={(e) => setNewNetwork({ ...newNetwork, routerModel: e.target.value })} /></Field>
            <Field label="عنوان صفحة إدارة الراوتر"><Input dir="ltr" value={newNetwork.adminUrl} onChange={(e) => setNewNetwork({ ...newNetwork, adminUrl: e.target.value })} placeholder="http://192.168.1.1" /></Field>
            <Field label="نوع الاتصال">
              <Select value={newNetwork.connectionType} onChange={(e) => setNewNetwork({ ...newNetwork, connectionType: e.target.value })}>
                {Object.entries(CONN_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </Select>
            </Field>
          </div>
          <Field label="ملاحظات"><Textarea rows={2} value={newNetwork.notes} onChange={(e) => setNewNetwork({ ...newNetwork, notes: e.target.value })} /></Field>
        </Modal>
      )}
    </div>
  );
}

function linkKey(l, i) {
  return `${i}-${l.id || l.key || l.name || l.label || 'list'}`;
}
