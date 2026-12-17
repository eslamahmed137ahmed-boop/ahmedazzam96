import { useCallback, useEffect, useMemo, useState } from 'react';
import { req } from './api.js';
import { Icon, Btn, Spinner, ToastHost, toast, Input, Field, Notice, Modal } from './ui.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Devices from './pages/Devices.jsx';
import Children from './pages/Children.jsx';
import Browsing from './pages/Browsing.jsx';
import Speed from './pages/Speed.jsx';
import Optimize from './pages/Optimize.jsx';
import Alerts from './pages/Alerts.jsx';
import Reports from './pages/Reports.jsx';
import Setup from './pages/Setup.jsx';
import Settings from './pages/Settings.jsx';

const NAV = [
  { id: 'dashboard', label: 'لوحة التحكم', icon: 'home', title: 'لوحة التحكم الرئيسية', sub: 'نظرة شاملة على شبكتك وحماية أطفالك' },
  { id: 'devices', label: 'الأجهزة', icon: 'devices', title: 'الأجهزة المتصلة', sub: 'اكتشاف وإدارة كل جهاز على الشبكة' },
  { id: 'children', label: 'حماية الأطفال', icon: 'kids', title: 'حماية الأطفال', sub: 'ملفات الأطفال والقواعد والجداول الزمنية' },
  { id: 'browsing', label: 'نشاط التصفح', icon: 'globe', title: 'نشاط التصفح', sub: 'تقارير النطاقات التي زارها أطفالك' },
  { id: 'speed', label: 'قياس السرعة', icon: 'gauge', title: 'قياس سرعة الإنترنت', sub: 'قياس حقيقي للتنزيل والرفع وزمن الاستجابة' },
  { id: 'optimize', label: 'تحسين السرعة', icon: 'rocket', title: 'تحسين السرعة والواي فاي', sub: 'توصيات مبنية على قياسات فعلية وخطوات تنفيذ' },
  { id: 'alerts', label: 'التنبيهات', icon: 'bell', title: 'مركز التنبيهات', sub: 'كل الأحداث المهمة في مكان واحد' },
  { id: 'reports', label: 'التقارير', icon: 'report', title: 'التقارير', sub: 'تقارير يومية وأسبوعية وشهرية قابلة للتصدير' },
  { id: 'setup', label: 'استكمال الإعدادات', icon: 'checklist', title: 'استكمال إعدادات الحماية', sub: 'ما أُنجز وما بقي — يمكنك تخطي أي خطوة' },
  { id: 'settings', label: 'إعدادات الحماية', icon: 'settings', title: 'إعدادات الحماية والشبكات', sub: 'الشبكات والراوتر والوكيل المنزلي والخصوصية' },
];
const BOTTOM = ['dashboard', 'devices', 'children', 'speed', 'settings'];

function AuthScreen({ state, onDone }) {
  const [mode, setMode] = useState(state.needsSetup ? 'setup' : 'login');
  const [form, setForm] = useState({ name: '', email: '', password: '', password2: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (mode === 'setup' && form.password !== form.password2) return setError('كلمتا المرور غير متطابقتين');
    setBusy(true);
    try {
      const path = mode === 'setup' ? '/auth/setup' : '/auth/login';
      const body = mode === 'setup' ? { name: form.name, email: form.email, password: form.password } : { email: form.email, password: form.password };
      const out = await req(path, { method: 'POST', body });
      toast(mode === 'setup' ? 'تم إنشاء الحساب، مرحبًا بك في حارس البيت' : 'تم تسجيل الدخول', 'ok');
      onDone(out.user);
    } catch (err) {
      setError(err.message || 'حدث خطأ');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-wrap">
      <form className="auth-card" onSubmit={submit}>
        <div className="auth-logo"><Icon name="shield" size={30} /></div>
        <h1 className="auth-title">حارس البيت</h1>
        <p className="auth-sub">{mode === 'setup' ? 'أنشئ حساب مالك التطبيق الأول للبدء' : 'سجّل الدخول للوصول إلى لوحة التحكم'}</p>
        {error && <Notice tone="danger">{error}</Notice>}
        {mode === 'setup' && (
          <Field label="اسمك">
            <Input value={form.name} onChange={set('name')} placeholder="مثال: أحمد" autoComplete="name" />
          </Field>
        )}
        <Field label="البريد الإلكتروني">
          <Input type="email" value={form.email} onChange={set('email')} placeholder="name@example.com" required autoComplete="email" />
        </Field>
        <Field label="كلمة المرور" hint={mode === 'setup' ? '8 أحرف على الأقل وتحتوي حرفًا ورقمًا' : undefined}>
          <Input type="password" value={form.password} onChange={set('password')} required autoComplete={mode === 'setup' ? 'new-password' : 'current-password'} />
        </Field>
        {mode === 'setup' && (
          <Field label="تأكيد كلمة المرور">
            <Input type="password" value={form.password2} onChange={set('password2')} required autoComplete="new-password" />
          </Field>
        )}
        <Btn type="submit" loading={busy} full>{mode === 'setup' ? 'إنشاء الحساب والدخول' : 'دخول'}</Btn>
        {!state.needsSetup && (
          <p className="small muted" style={{ textAlign: 'center' }}>
            نسيت كلمة المرور؟ يمكن للمالك إعادة تعيين بيانات الدخول من ملف بيانات التطبيق على الخادم.
          </p>
        )}
      </form>
    </div>
  );
}

export default function App() {
  const [auth, setAuth] = useState({ loading: true, user: null, needsSetup: false });
  const [page, setPage] = useState('dashboard');
  const [networks, setNetworks] = useState([]);
  const [networkId, setNetworkId] = useState('');
  const [unread, setUnread] = useState(0);
  const [scrolled, setScrolled] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  useEffect(() => {
    req('/auth/state').then((s) => setAuth({ loading: false, user: s.user, needsSetup: s.needsSetup })).catch(() => setAuth({ loading: false, user: null, needsSetup: false }));
  }, []);

  const loadNetworks = useCallback(async () => {
    try {
      const out = await req('/networks');
      setNetworks(out.networks || []);
      setNetworkId((cur) => (cur && out.networks.some((n) => n.id === cur) ? cur : (out.networks.find((n) => n.isPrimary) || out.networks[0])?.id || ''));
    } catch {
      /* تجاهل */
    }
  }, []);

  const loadBadges = useCallback(async () => {
    try {
      const out = await req('/alerts?onlyAlerts=1&limit=50');
      setUnread(out.unread || 0);
    } catch { /* تجاهل */ }
  }, []);

  useEffect(() => {
    if (!auth.user) return undefined;
    loadNetworks();
    loadBadges();
    const t = setInterval(loadBadges, 60000);
    return () => clearInterval(t);
  }, [auth.user, loadNetworks, loadBadges]);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 4);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const network = useMemo(() => networks.find((n) => n.id === networkId) || null, [networks, networkId]);

  const logout = async () => {
    await req('/auth/logout', { method: 'POST' }).catch(() => {});
    setAuth({ loading: false, user: null, needsSetup: false });
    setNetworks([]);
    setPage('dashboard');
  };

  const go = (id) => {
    setPage(id);
    setMoreOpen(false);
    window.scrollTo({ top: 0 });
  };

  if (auth.loading) {
    return <div className="auth-wrap"><Spinner /></div>;
  }
  if (!auth.user) {
    return (
      <>
        <AuthScreen state={auth} onDone={(user) => setAuth({ loading: false, user, needsSetup: false })} />
        <ToastHost />
      </>
    );
  }

  const current = NAV.find((n) => n.id === page) || NAV[0];
  const shared = { networkId, network, networks, reloadNetworks: loadNetworks, go, user: auth.user, refreshBadges: loadBadges, toast };

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-logo"><Icon name="shield" size={22} /></span>
          <div>
            <div className="brand-name">حارس البيت</div>
            <div className="brand-sub">Home Guardian</div>
          </div>
        </div>
        <nav className="nav">
          {NAV.map((n) => (
            <button key={n.id} type="button" className={`nav-item ${page === n.id ? 'active' : ''}`} onClick={() => go(n.id)}>
              <Icon name={n.icon} size={19} />
              <span>{n.label}</span>
              {n.id === 'alerts' && unread > 0 && <span className="nav-badge">{unread}</span>}
            </button>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div className="small muted" style={{ padding: '4px 8px' }}>{auth.user.name} — {auth.user.role === 'owner' ? 'المالك' : 'فرد من الأسرة'}</div>
          <Btn variant="secondary" size="sm" icon="lock" full onClick={logout}>تسجيل الخروج</Btn>
        </div>
      </aside>

      <div className="main-wrap">
        <header className={`topbar ${scrolled ? 'scrolled' : ''}`}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="topbar-title">{current.title}</div>
            <div className="topbar-sub">{current.sub}</div>
          </div>
          {networks.length > 0 && (
            <select className="input select network-select" value={networkId} onChange={(e) => setNetworkId(e.target.value)} aria-label="اختيار الشبكة">
              {networks.map((n) => <option key={n.id} value={n.id}>{n.name}{n.ssid ? ` — ${n.ssid}` : ''}</option>)}
            </select>
          )}
          <Btn variant="secondary" size="sm" icon="refresh" onClick={() => { loadNetworks(); loadBadges(); toast('تم تحديث البيانات', 'ok'); }}>تحديث</Btn>
        </header>

        <main className="content">
          {networks.length === 0 && page !== 'settings' && page !== 'setup' ? (
            <div className="page">
              <Notice tone="warn" icon="info">لم تُضف أي شبكة بعد. ابدأ بإضافة شبكة منزل «عزام» أو شبكة أخرى من إعدادات الحماية، ثم استكمل إعدادات الحماية.</Notice>
              <Btn icon="plus" onClick={() => go('settings')}>إضافة شبكة الآن</Btn>
            </div>
          ) : (
            <div className="page">
              {page === 'dashboard' && <Dashboard {...shared} />}
              {page === 'devices' && <Devices {...shared} />}
              {page === 'children' && <Children {...shared} />}
              {page === 'browsing' && <Browsing {...shared} />}
              {page === 'speed' && <Speed {...shared} />}
              {page === 'optimize' && <Optimize {...shared} />}
              {page === 'alerts' && <Alerts {...shared} />}
              {page === 'reports' && <Reports {...shared} />}
              {page === 'setup' && <Setup {...shared} />}
              {page === 'settings' && <Settings {...shared} />}
            </div>
          )}
        </main>
      </div>

      <nav className="bottom-nav" aria-label="التنقل الرئيسي">
        {BOTTOM.map((id) => {
          const n = NAV.find((x) => x.id === id);
          return (
            <button key={id} type="button" className={`bottom-item ${page === id ? 'active' : ''}`} onClick={() => go(id)}>
              <Icon name={n.icon} size={22} />
              <span>{n.label === 'إعدادات الحماية' ? 'الإعدادات' : n.label === 'حماية الأطفال' ? 'الأطفال' : n.label === 'قياس السرعة' ? 'السرعة' : n.label}</span>
            </button>
          );
        })}
      </nav>
      <button type="button" className="btn btn-primary" style={{ position: 'fixed', bottom: 78, insetInlineStart: 14, zIndex: 60, display: moreOpen ? 'none' : 'inline-flex' }} onClick={() => go('alerts')}>
        <Icon name="bell" size={18} />{unread > 0 ? `${unread} تنبيه` : 'التنبيهات'}
      </button>
      <ToastHost />
    </div>
  );
}
