import { useEffect, useState } from 'react';

export function Spinner({ small }) {
  return <span className={`spinner ${small ? 'spinner-sm' : ''}`} aria-hidden="true" />;
}

const ICON_PATHS = {
  home: 'M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z',
  devices: 'M4 4h11a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Zm17 7h-6a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1ZM6 18h5v2H6z',
  shield: 'M12 2 4 5v6c0 5 3.4 9.4 8 11 4.6-1.6 8-6 8-11V5l-8-3Zm0 3.3 5 1.9v3.8c0 3.7-2.3 7-5 8.5-2.7-1.5-5-4.8-5-8.5V7.2l5-1.9Z',
  kids: 'M12 3a4 4 0 1 1 0 8 4 4 0 0 1 0-8Zm-1 9h2l.4 2H19v2h-1.2l-2 5H8.2l-2-5H5v-2h5.6l.4-2Z',
  globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 2c1.3 1.2 2 3.2 2 5h-4c0-1.8.7-3.8 2-5Zm-2 7h4c0 1.8-.7 3.8-2 5-1.3-1.2-2-3.2-2-5Zm-2-7c-1.5 1-2.6 2.6-3 5h3V5Zm0 14v-5H5c.4 2.4 1.5 4 3 5Zm8-5v5c1.5-1 2.6-2.6 3-5h-3Zm0-2h3c-.4-2.4-1.5-4-3-5v5Z',
  gauge: 'M12 4a9 9 0 0 0-9 9h2a7 7 0 1 1 11.7 5.2l1.5 1.4A9 9 0 0 0 12 4Zm4.9 5.2-4.2 4.2-.9-1.9-1.6 1.6 1.9.9 4.2 4.2 1.4-1.4-3.1-3.1 3.7-3.1-1.4-1.4Z',
  rocket: 'M14 4c3.5 0 6 2.5 6 6 0 3.8-3 6.8-6.5 9H10l-1.2-3.2L5.5 14l-.5-1.9C7.2 8 10.2 4 14 4Zm1.5 3.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3ZM6 16c-1.4.6-2.4 2.4-2.5 4.5 2.1-.1 3.9-1.1 4.5-2.5L6 16Z',
  settings: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm0 2a2 2 0 1 1 0 4 2 2 0 0 1 0-4Zm0-7 1.2 2.4 2.6.4 1.8-1.9 1.4 1.4-1.9 1.8.4 2.6L20 11v2l-2.5 1.3-.4 2.6 1.9 1.8-1.4 1.4-1.8-2-2.6.5L12 21l-1.2-2.4-2.6-.4-1.8 1.9-1.4-1.4 1.9-1.8-.4-2.6L4 13v-2l2.5-1.3.4-2.6-1.9-1.8 1.4-1.4 1.8 1.9 2.6-.4L12 3Z',
  bell: 'M12 3a6 6 0 0 0-6 6v3.6L4 16v1h16v-1l-2-3.4V9a6 6 0 0 0-6-6Zm-2.5 16a2.5 2.5 0 0 0 5 0h-5Z',
  report: 'M5 3h10l4 4v14H5V3Zm9 2v3h3l-3-3ZM7 11h10v2H7v-2Zm0 4h10v2H7v-2Zm0-8h4v2H7V7Z',
  checklist: 'M4 4h16v16H4V4Zm2 2v12h12V6H6Zm2 2h2v2H8V8Zm0 4h2v2H8v-2Zm4-4h4v2h-4V8Zm0 4h4v2h-4v-2Z',
  lock: 'M12 2a4 4 0 0 0-4 4v3H6v13h12V9h-2V6a4 4 0 0 0-4-4Zm-2 4a2 2 0 1 1 4 0v3h-4V6Zm2 8a2 2 0 0 1 1 3.7V19h-2v-1.3A2 2 0 0 1 12 14Z',
  router: 'M3 15h18v5H3v-5Zm2 2v1h2v-1H5Zm11-7 1.5-1.5a4 4 0 0 0-5.6 0L10.4 10a6 6 0 0 1 8.5 0L17 11.9a6 6 0 0 0-8.5 0L7 10.4A4 4 0 0 1 12.6 9 4 4 0 0 1 16 10Z',
  plus: 'M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6V5Z',
  download: 'M12 3v10.2l3.6-3.6L17 11l-5 5-5-5 1.4-1.4L12 13.2V3ZM4 19h16v2H4v-2Z',
  upload: 'M12 16V5.8L8.4 9.4 7 8l5-5 5 5-1.4 1.4L12 5.8V16ZM4 19h16v2H4v-2Z',
  copy: 'M8 4h11v14h-2V6H8V4ZM5 7h11v14H5V7Zm2 2v10h7V9H7Z',
  close: 'M6.4 5 12 10.6 17.6 5 19 6.4 13.4 12 19 17.6 17.6 19 12 13.4 6.4 19 5 17.6 10.6 12 5 6.4 6.4 5Z',
  check: 'M9.5 16.2 5.3 12l-1.4 1.4 5.6 5.6L20.1 8.4 18.7 7 9.5 16.2Z',
  trash: 'M9 3h6l1 2h4v2H4V5h4l1-2ZM6 8h12l-1 12H7L6 8Zm4 2v7h1v-7h-1Zm3 0v7h1v-7h-1Z',
  edit: 'M4 17.2 15.4 5.8l2.8 2.8L6.8 20H4v-2.8ZM17 4.2l1.4-1.4a1 1 0 0 1 1.4 0l1.4 1.4a1 1 0 0 1 0 1.4L19.8 7 17 4.2Z',
  play: 'M8 5v14l11-7L8 5Z',
  refresh: 'M12 4a8 8 0 0 1 7.4 5H17V7h4v4h-4v-1.9A6 6 0 1 0 18 14h2a8 8 0 1 1-8-10Z',
  info: 'M11 9h2V7h-2v2Zm0 8h2v-6h-2v6Zm1-15a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm0 2a8 8 0 1 1 0 16 8 8 0 0 1 0-16Z',
  back: 'M14.4 5 8.4 12l6 7 1.4-1.4L11.2 12l4.6-5.6L14.4 5Z',
};

export function Icon({ name, size = 20 }) {
  const d = ICON_PATHS[name] || ICON_PATHS.info;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">
      <path d={d} />
    </svg>
  );
}

export function Btn({ children, onClick, variant = 'primary', type = 'button', disabled, loading, icon, size, full, title }) {
  return (
    <button type={type} className={`btn btn-${variant} ${size ? `btn-${size}` : ''} ${full ? 'btn-full' : ''}`} onClick={onClick} disabled={disabled || loading} title={title}>
      {loading ? <Spinner small /> : icon ? <Icon name={icon} size={size === 'sm' ? 16 : 18} /> : null}
      <span>{children}</span>
    </button>
  );
}

export function Card({ title, subtitle, icon, actions, children, className = '', pad = true }) {
  return (
    <section className={`card ${className}`}>
      {(title || actions) && (
        <header className="card-head">
          <div className="card-title-wrap">
            {icon && <span className="card-icon"><Icon name={icon} size={18} /></span>}
            <div>
              {title && <h3 className="card-title">{title}</h3>}
              {subtitle && <p className="card-sub">{subtitle}</p>}
            </div>
          </div>
          {actions && <div className="card-actions">{actions}</div>}
        </header>
      )}
      <div className={pad ? 'card-body' : ''}>{children}</div>
    </section>
  );
}

export function Badge({ tone = 'neutral', children }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

export function StatusPill({ status, children }) {
  const map = { ok: ['ok', 'يعمل'], on: ['ok', 'يعمل'], needs_setup: ['warn', 'يحتاج إعدادًا'], unsupported: ['muted', 'غير مدعوم'], error: ['danger', 'متوقف'], off: ['muted', 'متوقف'] };
  const [tone, label] = map[status] || ['neutral', status || ''];
  return (
    <span className={`pill pill-${tone}`}>
      <i />
      {children || label}
    </span>
  );
}

export function Field({ label, hint, children, error }) {
  return (
    <label className="field">
      {label && <span className="field-label">{label}</span>}
      {children}
      {hint && !error && <span className="field-hint">{hint}</span>}
      {error && <span className="field-error">{error}</span>}
    </label>
  );
}

export function Input(props) {
  return <input {...props} className={`input ${props.className || ''}`} />;
}
export function Textarea(props) {
  return <textarea {...props} className={`input textarea ${props.className || ''}`} />;
}
export function Select({ children, ...props }) {
  return <select {...props} className={`input select ${props.className || ''}`}>{children}</select>;
}

export function Toggle({ checked, onChange, label, hint, disabled }) {
  return (
    <label className={`toggle-row ${disabled ? 'disabled' : ''}`}>
      <span className="toggle-text">
        {label && <span className="toggle-label">{label}</span>}
        {hint && <span className="toggle-hint">{hint}</span>}
      </span>
      <button type="button" role="switch" aria-checked={!!checked} aria-label={label || 'Toggle'} className={`switch ${checked ? 'on' : ''}`} onClick={() => !disabled && onChange(!checked)} disabled={disabled}>
        <span className="switch-dot" />
      </button>
    </label>
  );
}

export function Modal({ open, title, onClose, children, footer, wide }) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') onClose?.(); };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
      <div className={`modal ${wide ? 'modal-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <header className="modal-head">
          <h3>{title}</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="إغلاق"><Icon name="close" size={20} /></button>
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-foot">{footer}</footer>}
      </div>
    </div>
  );
}

export function Empty({ icon = 'info', title, children }) {
  return (
    <div className="empty">
      <span className="empty-icon"><Icon name={icon} size={28} /></span>
      <strong>{title}</strong>
      {children && <p>{children}</p>}
    </div>
  );
}

export function Notice({ tone = 'info', icon = 'info', children }) {
  return (
    <div className={`notice notice-${tone}`}>
      <Icon name={icon} size={18} />
      <div>{children}</div>
    </div>
  );
}

export function Loading({ text = 'جارٍ التحميل…' }) {
  return (
    <div className="loading-block">
      <Spinner />
      <span>{text}</span>
    </div>
  );
}

export function ProgressBar({ percent, tone = 'primary' }) {
  const p = Math.max(0, Math.min(100, Number(percent) || 0));
  return (
    <div className="progress" role="progressbar" aria-valuenow={p} aria-valuemin={0} aria-valuemax={100}>
      <span className={`progress-fill tone-${tone}`} style={{ width: `${p}%` }} />
    </div>
  );
}

/* ====== رسوم بيانية بسيطة SVG ====== */
export function BarChart({ data, height = 150, unit = '', color = 'var(--primary)' }) {
  const max = Math.max(1, ...data.map((d) => Number(d.value) || 0));
  return (
    <div className="chart-bars" style={{ height }}>
      {data.map((d, i) => {
        const v = Number(d.value) || 0;
        const h = Math.max(2, (v / max) * (height - 34));
        return (
          <div className="bar-col" key={i} title={`${d.label}: ${v} ${unit}`}>
            <span className="bar-val">{v ? (Number.isInteger(v) ? v : v.toFixed(1)) : ''}</span>
            <span className="bar" style={{ height: h, background: d.color || color, opacity: d.dim ? 0.35 : 1 }} />
            <span className="bar-label">{d.label}</span>
          </div>
        );
      })}
    </div>
  );
}

export function LineChart({ points, height = 160, unit = '' }) {
  const data = points.filter((p) => p.value !== null && p.value !== undefined && Number.isFinite(Number(p.value)));
  if (data.length < 2) {
    return <div className="chart-empty">تحتاج نقطتين على الأقل للرسم البياني</div>;
  }
  const W = 600;
  const H = height;
  const padL = 8;
  const padR = 8;
  const padT = 14;
  const padB = 26;
  const vals = data.map((p) => Number(p.value));
  let min = Math.min(...vals);
  let max = Math.max(...vals);
  if (min === max) { min = Math.max(0, min - 1); max += 1; }
  const span = max - min;
  const x = (i) => padL + (i / (data.length - 1)) * (W - padL - padR);
  const y = (v) => padT + (1 - (v - min) / span) * (H - padT - padB);
  const path = data.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)} ${y(Number(p.value)).toFixed(1)}`).join(' ');
  const area = `${path} L${x(data.length - 1).toFixed(1)} ${H - padB} L${x(0).toFixed(1)} ${H - padB} Z`;
  const gridVals = [min, (min + max) / 2, max];
  return (
    <div className="chart-line">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="رسم بياني" preserveAspectRatio="none">
        {gridVals.map((v, i) => (
          <g key={i}>
            <line x1={padL} x2={W - padR} y1={y(v)} y2={y(v)} stroke="var(--line)" strokeDasharray="4 4" strokeWidth="1" />
            <text x={W - padR} y={y(v) - 3} textAnchor="end" fontSize="10" fill="var(--muted)">{Math.round(v * 10) / 10}</text>
          </g>
        ))}
        <path d={area} fill="var(--primary-soft)" opacity="0.6" />
        <path d={path} fill="none" stroke="var(--primary)" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
        {data.map((p, i) => (
          <circle key={i} cx={x(i)} cy={y(Number(p.value))} r="3.5" fill="var(--primary)">
            <title>{`${p.label}: ${Math.round(Number(p.value) * 10) / 10} ${unit}`}</title>
          </circle>
        ))}
        <text x={padL} y={H - 6} fontSize="10" fill="var(--muted)">{data[0].label}</text>
        <text x={W - padR} y={H - 6} textAnchor="end" fontSize="10" fill="var(--muted)">{data[data.length - 1].label}</text>
      </svg>
    </div>
  );
}

/* ====== توست ====== */
let toastListeners = [];
export function toast(message, tone = 'info') {
  const item = { id: Math.random().toString(36).slice(2), message, tone };
  toastListeners.forEach((fn) => fn(item));
}
export function ToastHost() {
  const [items, setItems] = useState([]);
  useEffect(() => {
    const fn = (item) => {
      setItems((prev) => [...prev, item]);
      setTimeout(() => setItems((prev) => prev.filter((x) => x.id !== item.id)), 4200);
    };
    toastListeners.push(fn);
    return () => { toastListeners = toastListeners.filter((f) => f !== fn); };
  }, []);
  return (
    <div className="toast-host" aria-live="polite">
      {items.map((it) => (
        <div key={it.id} className={`toast toast-${it.tone}`}>{it.message}</div>
      ))}
    </div>
  );
}

export function useAsync(fn, deps = [], { immediate = true } = {}) {
  const [state, setState] = useState({ loading: immediate, data: null, error: '' });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    if (!immediate && tick === 0) return undefined;
    setState((s) => ({ ...s, loading: true, error: '' }));
    Promise.resolve(fn())
      .then((data) => { if (alive) setState({ loading: false, data, error: '' }); })
      .catch((err) => { if (alive) setState({ loading: false, data: null, error: err.message || 'خطأ' }); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { ...state, reload: () => setTick((t) => t + 1) };
}

export function Tabs({ items, value, onChange }) {
  return (
    <div className="tabs" role="tablist">
      {items.map((it) => (
        <button key={it.id} type="button" role="tab" aria-selected={value === it.id} className={`tab ${value === it.id ? 'active' : ''}`} onClick={() => onChange(it.id)}>
          {it.label}
          {it.count !== undefined && <span className="tab-count">{it.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function StatBox({ label, value, sub, icon, tone = 'primary' }) {
  return (
    <div className={`stat tone-box-${tone}`}>
      <div className="stat-top">
        {icon && <span className="stat-icon"><Icon name={icon} size={18} /></span>}
        <span className="stat-label">{label}</span>
      </div>
      <div className="stat-value">{value}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  );
}
