import { useCallback, useEffect, useState } from 'react';
import { req, fmtDateTime, fmtAgo } from '../api.js';
import { Card, Btn, Loading, Empty, Notice, Badge, toast, Select } from '../ui.jsx';

const TYPE_ICON = {
  new_device: 'devices', unknown_device: 'alert', device_online: 'wifi', device_offline: 'wifi',
  internet_down: 'alert', internet_up: 'ok', low_speed: 'gauge', blocked_site: 'shield',
  usage_limit: 'clock', filtering_stopped: 'shield', agent_event: 'info', router_channel_set: 'settings',
};

export default function Alerts({ networkId, refreshBadges, onUnreadChange }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [showAll, setShowAll] = useState(false);
  const [limit, setLimit] = useState(100);

  const load = useCallback(async () => {
    if (!networkId) return;
    try {
      const out = await req(`/alerts?networkId=${networkId}&limit=${limit}&onlyAlerts=${showAll ? '0' : '1'}`);
      setData(out);
      if (onUnreadChange) onUnreadChange(out.unread || 0);
    } catch (err) { toast(err.message, 'danger'); } finally { setLoading(false); }
  }, [networkId, limit, showAll]);

  useEffect(() => { setLoading(true); load(); }, [load]);

  const markAllRead = async () => {
    try { await req('/alerts/read', { method: 'POST', body: { all: true } }); toast('تم تعليم الكل كمقروء', 'ok'); await load(); }
    catch (err) { toast(err.message, 'danger'); }
  };

  const markRead = async (id) => {
    try { await req('/alerts/read', { method: 'POST', body: { ids: [id] } }); await load(); }
    catch (err) { toast(err.message, 'danger'); }
  };

  if (!networkId) return <Empty icon="wifi" title="أضف شبكة أولًا" />;
  if (loading && !data) return <Loading />;
  const list = showAll ? (data?.events || data?.alerts || []) : (data?.alerts || []);

  return (
    <div className="stack">
      <Card title="مركز التنبيهات" subtitle= {`${data?.unread || 0} تنبيه غير مقروء`} icon="bell"
        actions={<div className="row-gap">
          <Select value={showAll ? 'all' : 'alerts'} onChange={(e) => setShowAll(e.target.value === 'all')} style={{ maxWidth: 170 }}>
            <option value="alerts">التنبيهات فقط</option>
            <option value="all">كل الأحداث</option>
          </Select>
          <Select value={limit} onChange={(e) => setLimit(Number(e.target.value))} style={{ maxWidth: 110 }}>
            <option value={50}>50</option><option value={100}>100</option><option value={200}>200</option>
          </Select>
          <Btn size="sm" variant="secondary" icon="checklist" onClick={markAllRead}>تعليم الكل كمقروء</Btn>
          <Btn size="sm" variant="secondary" icon="refresh" onClick={load}>تحديث</Btn>
        </div>}>
        {list.length === 0 ? (
          <Empty icon="bell" title="لا توجد تنبيهات بعد" sub="ستظهر هنا أحداث الاتصال والانقطاع والمواقع المحجوبة وتجاوز وقت الاستخدام" />
        ) : (
          <div className="alert-list">
            {list.map((e) => (
              <div className={`alert-item ${e.read ? 'read' : ''} severity-${e.severity || 'info'}`} key={e.id || `${e.ts}-${e.title}`}>
                <span className={`alert-dot ${e.read ? 'read' : ''}`} />
                <div style={{ flex: 1 }}>
                  <div className="alert-title">{e.title}</div>
                  {e.detail && <div className="small muted">{e.detail}</div>}
                  <div className="small muted">{fmtDateTime(e.ts)} — {fmtAgo(e.ts)}</div>
                </div>
                {e.severity === 'warning' && <Badge tone="warn">تحذير</Badge>}
                {e.severity === 'error' && <Badge tone="danger">مهم</Badge>}
                {!e.read && <Btn size="sm" variant="secondary" onClick={() => markRead(e.id)}>مقروء</Btn>}
              </div>
            ))}
          </div>
        )}
      </Card>
      <Notice tone="info" icon="info">
        التنبيهات التي تحتاج راوترًا أو وكيلًا منزليًا (ظهور جهاز جديد، محاولة طفل لموقع محظور) تصل فقط عند توفر وسيلة اكتشاف أو فلترة فعلية متصلة. اضطراب الإنترنت وسرعتها يقيسهما الخادم بشكل دوري مستقل باستخدام خادم Cloudflare العام المجاني.
      </Notice>
    </div>
  );
}
