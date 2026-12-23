import { useEffect, type ReactNode } from 'react'
import { Search, X } from 'lucide-react'
import { useS } from './data'
import { CountUp } from '../motion'

const TONES: Record<string, string> = {
  new: 'blue', contacted: 'amber', trial: 'violet', paid: 'green', lost: 'grey',
  requested: 'amber', scheduled: 'blue', completed: 'green', cancelled: 'grey', no_show: 'red', needs_review: 'red',
  pending: 'amber', refunded: 'grey', failed: 'red',
  student: 'grey', tutor: 'violet', admin: 'burgundy',
  assigned: 'blue', in_progress: 'violet', delivered: 'green', held: 'red', redacted: 'amber', blocked: 'red', approved: 'green', clean: 'grey',
}

export function Pill({ value, label }: { value: string; label?: string }) {
  const { status } = useS()
  return <span className={`pill pill-${TONES[value] ?? 'grey'}`}><i />{label ?? status(value)}</span>
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="page-head">
      <div style={{ minWidth: 0 }}>
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  )
}

export function SearchBox({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { s } = useS()
  return (
    <label className="search">
      <Search size={16} aria-hidden />
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={s.search} aria-label={s.search} />
      {value && <button type="button" onClick={() => onChange('')} aria-label={s.close}><X size={14} /></button>}
    </label>
  )
}

/** Segmented filter: "All" + one chip per option, each with a count. */
export function Chips<T extends string>({ value, options, counts, label, onChange }: {
  value: T | 'all'; options: readonly T[]; counts?: Record<string, number>; label: (v: T) => string; onChange: (v: T | 'all') => void
}) {
  const { s } = useS()
  const total = counts ? Object.values(counts).reduce((a, b) => a + b, 0) : undefined
  return (
    <div className="chips" role="tablist">
      <button role="tab" aria-selected={value === 'all'} className={value === 'all' ? 'on' : ''} onClick={() => onChange('all')}>
        {s.all}{total !== undefined && <b>{total}</b>}
      </button>
      {options.map((o) => (
        <button key={o} role="tab" aria-selected={value === o} className={value === o ? 'on' : ''} onClick={() => onChange(o)}>
          {label(o)}{counts && <b>{counts[o] ?? 0}</b>}
        </button>
      ))}
    </div>
  )
}

export function Panel({ title, action, children, flush = false }: { title?: ReactNode; action?: ReactNode; children: ReactNode; flush?: boolean }) {
  return (
    <section className={`panel ${flush ? 'flush' : ''}`}>
      {(title || action) && <header>{title && <h2>{title}</h2>}{action}</header>}
      {children}
    </section>
  )
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>
}

/** Slide-over detail panel. Esc closes; focus stays inside the page (simple, no portal). */
export function Drawer({ open, title, subtitle, onClose, children, footer }: {
  open: boolean; title: ReactNode; subtitle?: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode
}) {
  const { s } = useS()
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])
  if (!open) return null
  return (
    <div className="drawer-wrap" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <aside className="drawer" role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined}>
        <header>
          <div style={{ minWidth: 0 }}>
            <h2 dir="auto">{title}</h2>
            {subtitle && <p dir="auto">{subtitle}</p>}
          </div>
          <button className="icon" onClick={onClose} aria-label={s.close}><X size={18} /></button>
        </header>
        <div className="drawer-body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </aside>
    </div>
  )
}

export function Field({ label, children, full = false }: { label: string; children: ReactNode; full?: boolean }) {
  return <label className={`f ${full ? 'full' : ''}`}><span>{label}</span>{children}</label>
}

export function Kpi({ label, value, hint, trend, onClick, active }: { label: ReactNode; value: ReactNode; hint?: ReactNode; trend?: number | null; onClick?: () => void; active?: boolean }) {
  const Tag = onClick ? 'button' : 'div'
  return (
    <Tag className={`kpi ${onClick ? 'kpi-btn' : ''} ${active ? 'on' : ''}`} {...(onClick ? { type: 'button' as const, onClick, 'aria-pressed': Boolean(active) } : {})}>
      <span className="kpi-label">{label}</span>
      <strong className="kpi-value">{typeof value === 'number' ? <CountUp value={value} /> : value}</strong>
      {(hint || trend != null) && (
        <span className="kpi-hint">
          {trend != null && <em className={trend >= 0 ? 'up' : 'down'}>{trend >= 0 ? '▲' : '▼'} {Math.abs(trend)}%</em>} {hint}
        </span>
      )}
    </Tag>
  )
}

export function Avatar({ name }: { name: string }) {
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?'
  let h = 0
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360
  return <span className="avatar" style={{ background: `hsl(${h} 45% 92%)`, color: `hsl(${h} 45% 32%)` }} aria-hidden>{initials}</span>
}
