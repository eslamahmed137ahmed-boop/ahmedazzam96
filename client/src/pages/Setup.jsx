import { useCallback, useEffect, useState } from 'react';
import { req } from '../api.js';
import { Card, Btn, Loading, Empty, Notice, Badge, ProgressBar, StatusPill, toast } from '../ui.jsx';

const TARGET = {
  'router-data': 'settings', integration: 'settings', discovery: 'devices', 'name-devices': 'devices',
  children: 'children', 'link-devices': 'children', rules: 'children', schedules: 'children',
  alerts: 'settings', reports: 'reports', speed: 'speed', blocklists: 'settings',
};
const ACTION_LABEL = {
  settings: 'إعدادات الحماية', devices: 'إدارة الأجهزة', children: 'حماية الأطفال', reports: 'التقارير', speed: 'قياس السرعة',
};

export default function Setup({ networkId, network, user, go, reloadNetworks }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');

  const load = useCallback(async () => {
    if (!networkId) return;
    try { setData(await req(`/setup/checklist?networkId=${networkId}`)); }
    catch (err) { toast(err.message, 'danger'); } finally { setLoading(false); }
  }, [networkId]);

  useEffect(() => { setLoading(true); load(); }, [load]);

  const toggleSkip = async (item) => {
    setBusyId(item.id);
    try {
      await req(`/setup/${networkId}/skip`, { method: 'POST', body: { id: item.id, skip: !item.skipped } });
      toast(item.skipped ? 'أُلغي تخطي الخطوة' : 'تم تخطي الخطوة مؤقتًا ويمكنك العودة إليها لاحقًا', 'ok');
      await load();
    } catch (err) { toast(err.message, 'danger'); } finally { setBusyId(''); }
  };

  if (!networkId) return <Empty icon="wifi" title="أضف شبكة أولًا" sub="ابدأ من «إعدادات الحماية» ثم عد إلى هنا" />;
  if (loading && !data) return <Loading />;
  const items = data?.items || [];
  const percent = data?.percent ?? 0;
  const isOwner = user?.role === 'owner';

  return (
    <div className="stack">
      <Card title="نسبة اكتمال الإعداد" icon="checklist">
        <div className="row-gap" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
          <div style={{ fontWeight: 700 }}>{network?.name || 'الشبكة'}</div>
          <Badge tone={percent >= 100 ? 'ok' : percent >= 60 ? 'primary' : 'warn'}>{percent}% مكتمل</Badge>
        </div>
        <ProgressBar value={percent} />
        <div className="small muted" style={{ marginTop: 8 }}>
          يمكنك تخطي أي خطوة غير متاحة الآن والعودة إليها لاحقًا. عدم معرفة موديل الراوتر أو نقص البيانات لا يمنع استخدام التطبيق.
        </div>
      </Card>

      {data?.routerCache && !data.routerCache.ok && data.routerCache.error && (
        <Notice tone="warn">آخر محاولة اتصال بالراوتر لم تنجح: {data.routerCache.error}. التطبيق يعمل بالبيانات المتاحة.</Notice>
      )}

      <Card title="خطوات استكمال إعدادات الحماية" icon="shield">
        <div className="stack-sm">
          {items.map((item) => {
            const target = TARGET[item.id] || 'settings';
            return (
              <div className={`row-item setup-item ${item.done ? 'done' : item.skipped ? 'skipped' : ''}`} key={item.id}>
                <span className={`setup-check ${item.done ? 'done' : item.skipped ? 'skipped' : ''}`}>{item.done ? '✓' : item.skipped ? '–' : ''}</span>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 600 }}>
                    {item.title}
                    {item.optional && <span className="small muted"> (اختياري)</span>}
                  </div>
                  {item.hint && <div className="small muted">{item.hint}</div>}
                </div>
                {item.done ? <Badge tone="ok">مكتمل</Badge> : item.skipped ? <Badge tone="muted">متخطّى</Badge> : <Badge tone="warn">ينقص</Badge>}
                <Btn size="sm" variant="secondary" onClick={() => go && go(target)}>{ACTION_LABEL[target] || 'اذهب'}</Btn>
                {isOwner && !item.done && (
                  <Btn size="sm" variant={item.skipped ? 'secondary' : 'ghost'} loading={busyId === item.id} onClick={() => toggleSkip(item)}>
                    {item.skipped ? 'إلغاء التخطي' : 'تخطي الآن'}
                  </Btn>
                )}
              </div>
            );
          })}
        </div>
      </Card>

      <Card title="ما يعمل تلقائيًا وما يحتاج إعدادًا" icon="info">
        <div className="stack-sm small">
          <div className="row-gap"><StatusPill status="ok" /><span style={{ flex: 1 }}>حسابات آمنة، شبكات متعددة، لوحة تحكم، أجهزة، ملفات أطفال، قواعد وقوائم حجب، جداول زمنية، قياس سرعة حقيقي، تقارير، تنبيهات، نسخ احتياطي — تعمل داخل التطبيق مباشرة.</span></div>
          <div className="row-gap"><StatusPill status="needs_setup" /><span style={{ flex: 1 }}>اكتشاف أجهزة الشبكة الفعلي وفلترة مواقع الأطفال والتوصيات المبنية على قنوات الواي فاي الحية — تحتاج راوترًا يدعم TR-064 أو الوكيل المنزلي (تفاصيله في إعدادات الحماية).</span></div>
          <div className="row-gap"><StatusPill status="unsupported" /><span style={{ flex: 1 }}>قراءة محتوى صفحات HTTPS أو الرسائل الخاصة أو سجل Chrome الكامل من الراوتر — غير ممكنة تقنيًا ولا ندّعيها أبدًا؛ تتطلب تطبيقًا مرافقًا موافقًا عليه على جهاز الطفل.</span></div>
        </div>
      </Card>
    </div>
  );
}
