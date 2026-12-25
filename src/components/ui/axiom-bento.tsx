import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { ArrowUpRight, Banknote, CalendarClock, CalendarDays, CalendarPlus, Eye, EyeOff, MessageSquare, UserPlus } from 'lucide-react'
import type { AxiomBentoProps, BentoEvent, BentoPass, BentoSlot } from './axiom-bento.types'
import './axiom-bento.css'

/* ------------------------------------------------------------------ */
/*  Shared helpers                                                     */
/* ------------------------------------------------------------------ */

function cx(...parts: Array<string | false | null | undefined>) {
  return parts.filter(Boolean).join(' ')
}

function useReducedMotionPref(): boolean {
  const [reduced, setReduced] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false,
  )
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = () => setReduced(mq.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  return reduced
}

function useMounted(reduced: boolean): boolean {
  const [mounted, setMounted] = useState(reduced)
  useEffect(() => {
    if (reduced) return
    const id = requestAnimationFrame(() => setMounted(true))
    return () => cancelAnimationFrame(id)
  }, [reduced])
  return reduced || mounted
}

function makeFormatter(locale: string) {
  const safeLocale = locale || 'en-GB'
  const create = (opts: Intl.NumberFormatOptions) => {
    try {
      return new Intl.NumberFormat(safeLocale, opts)
    } catch {
      return new Intl.NumberFormat('en-GB', opts)
    }
  }
  const intFmt = create({ maximumFractionDigits: 0 })
  const decFmt = create({ maximumFractionDigits: 1 })
  return {
    int: (n: number) => (Number.isFinite(n) ? intFmt.format(Math.round(n)) : '0'),
    dec: (n: number) => (Number.isFinite(n) ? decFmt.format(n) : '0'),
  }
}

type Formatter = ReturnType<typeof makeFormatter>

/** Finite ease-out count-up for hero numbers; stops cleanly at target and skips under reduced motion. */
function CountValue({ value, fmt, reduced }: { value: number; fmt: Formatter; reduced: boolean }) {
  const safe = Number.isFinite(value) ? value : 0
  const [shown, setShown] = useState(() => (reduced ? safe : 0))
  const fromRef = useRef(reduced ? safe : 0)

  useEffect(() => {
    if (reduced) {
      fromRef.current = safe
      return
    }
    const start = fromRef.current
    let raf = 0
    if (start === safe) {
      raf = requestAnimationFrame(() => setShown(safe))
      return () => cancelAnimationFrame(raf)
    }
    const duration = 850
    const t0 = performance.now()
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / duration)
      const eased = 1 - Math.pow(1 - p, 4)
      const next = start + (safe - start) * eased
      fromRef.current = next
      setShown(next)
      if (p < 1) {
        raf = requestAnimationFrame(tick)
      } else {
        fromRef.current = safe
      }
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [safe, reduced])

  return (
    <bdi dir="ltr" className="axb-num">
      {fmt.int(reduced ? safe : shown)}
    </bdi>
  )
}

function Num({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <bdi dir="ltr" className={cx('axb-num', className)}>
      {children}
    </bdi>
  )
}

function formatMinutes(minutes: number): string {
  const clamped = Math.max(0, Math.min(1440, Math.round(Number.isFinite(minutes) ? minutes : 0)))
  const h = Math.floor(clamped / 60)
  const m = clamped % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

function smoothPath(pts: ReadonlyArray<readonly [number, number]>): string {
  if (pts.length === 0) return ''
  return pts
    .map(([x, y], i) => {
      if (i === 0) return `M ${x.toFixed(1)} ${y.toFixed(1)}`
      const [px, py] = pts[i - 1]
      const mx = (px + x) / 2
      return `C ${mx.toFixed(1)} ${py.toFixed(1)}, ${mx.toFixed(1)} ${y.toFixed(1)}, ${x.toFixed(1)} ${y.toFixed(1)}`
    })
    .join(' ')
}

function hasArabicChars(text: string): boolean {
  return /[\u0600-\u06FF]/.test(text)
}

function RadioPills<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T
  options: ReadonlyArray<{ id: T; label: string }>
  onChange: (id: T) => void
  label: string
}) {
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (options.length < 2) return
    const idx = options.findIndex((o) => o.id === value)
    if (idx < 0) return
    let next = -1
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (idx + 1) % options.length
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (idx - 1 + options.length) % options.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = options.length - 1
    if (next >= 0) {
      e.preventDefault()
      onChange(options[next].id)
      const btns = e.currentTarget.querySelectorAll<HTMLButtonElement>('button[role="radio"]')
      btns[next]?.focus()
    }
  }

  return (
    <div role="radiogroup" aria-label={label} className="axb-pills" onKeyDown={onKeyDown}>
      {options.map((o) => {
        const active = o.id === value
        return (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(o.id)}
            className={cx('axb-pill', active && 'axb-pill-on')}
          >
            {o.label}
          </button>
        )
      })}
    </div>
  )
}

function Tile({
  title,
  count,
  action,
  className,
  busy,
  children,
}: {
  title?: ReactNode
  count?: number
  action?: ReactNode
  className?: string
  busy?: boolean
  children: ReactNode
}) {
  return (
    <section className={cx('axb-tile', className)} aria-busy={busy || undefined}>
      {(title !== undefined || action !== undefined) && (
        <header className="axb-tile-head">
          {title !== undefined && (
            <h3 className="axb-tile-title">
              <span className="axb-tile-title-text">{title}</span>
              {count !== undefined && (
                <Num className="axb-tile-count">{count}</Num>
              )}
            </h3>
          )}
          {action}
        </header>
      )}
      {children}
    </section>
  )
}

/* ------------------------------------------------------------------ */
/*  1. Hero Tile                                                       */
/* ------------------------------------------------------------------ */

function HeroTile({
  hero,
  dir,
  fmt,
  mounted,
  reduced,
}: {
  hero: AxiomBentoProps['hero']
  dir: 'ltr' | 'rtl'
  fmt: Formatter
  mounted: boolean
  reduced: boolean
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)
  const daily = hero.daily
  const activeIdx = hoverIdx !== null && hoverIdx < daily.length ? hoverIdx : null
  const maxAbs = useMemo(() => {
    let m = 0
    for (const d of daily) {
      const a = Math.abs(Number.isFinite(d.value) ? d.value : 0)
      if (a > m) m = a
    }
    return m
  }, [daily])

  const greetingSep = useMemo(() => {
    const g = hero.greeting.trim()
    if (!g || !hero.name.trim()) return ''
    if (/[,،:!؟?]$/.test(g)) return ' '
    return dir === 'rtl' ? '، ' : ', '
  }, [hero.greeting, hero.name, dir])

  const moneyDisplay = hero.moneyHidden ? '••••••' : hero.money || '—'
  const moneyLong = !hero.moneyHidden && moneyDisplay.length > 14

  const scrubDaily = (e: PointerEvent<HTMLDivElement>) => {
    if (daily.length === 0) return
    const r = e.currentTarget.getBoundingClientRect()
    if (r.width <= 0) return
    const ratio = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width))
    const idx = Math.min(daily.length - 1, Math.floor(ratio * daily.length))
    setHoverIdx(idx)
  }

  const onDailyKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (daily.length === 0) return
    if (e.key === 'ArrowRight') {
      e.preventDefault()
      setHoverIdx((i) => (i === null ? 0 : Math.min(daily.length - 1, i + 1)))
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault()
      setHoverIdx((i) => (i === null ? daily.length - 1 : Math.max(0, i - 1)))
    } else if (e.key === 'Home') {
      e.preventDefault()
      setHoverIdx(0)
    } else if (e.key === 'End') {
      e.preventDefault()
      setHoverIdx(daily.length - 1)
    } else if (e.key === 'Escape') {
      setHoverIdx(null)
    }
  }

  return (
    <Tile className="axb-tile-hero">
      <div className="axb-hero-top">
        <div className="axb-hero-intro">
          <p className="axb-hero-greet">
            {hero.greeting}
            {hero.name ? (
              <>
                {greetingSep}
                <span className="axb-accent">{hero.name}</span>
              </>
            ) : null}
          </p>
          {hero.subtitle && <p className="axb-hero-sub">{hero.subtitle}</p>}
        </div>

        <div className="axb-hero-money-wrap">
          <div className="axb-hero-money-head">
            <span>{hero.moneyLabel}</span>
            <button
              type="button"
              className="axb-eye-btn"
              onClick={hero.onToggleMoney}
              aria-label={hero.toggleLabel}
              aria-pressed={hero.moneyHidden}
              title={hero.toggleLabel}
            >
              {hero.moneyHidden ? <Eye size={15} aria-hidden /> : <EyeOff size={15} aria-hidden />}
            </button>
          </div>
          <p className={cx('axb-hero-money', moneyLong && 'axb-hero-money-long')}>
            <Num>{moneyDisplay}</Num>
          </p>
        </div>
      </div>

      {hero.metrics.length > 0 && (
        <div className="axb-metrics">
          {hero.metrics.map((m) => {
            const trend = m.trend !== null && Number.isFinite(m.trend) ? m.trend : null
            const trendClass =
              trend === null
                ? ''
                : trend > 0
                  ? 'axb-metric-trend-up'
                  : trend < 0
                    ? 'axb-metric-trend-down'
                    : 'axb-metric-trend-flat'
            return (
              <button
                key={m.id}
                type="button"
                onClick={m.onClick}
                aria-pressed={m.active}
                title={m.hint || m.label}
                className={cx('axb-metric', m.active && 'axb-metric-on')}
              >
                <span className="axb-metric-label">{m.label}</span>
                <span className="axb-metric-val-row">
                  <span className="axb-metric-val">
                    <CountValue value={m.value} fmt={fmt} reduced={reduced} />
                  </span>
                  {trend !== null && (
                    <span className={cx('axb-metric-trend', trendClass)}>
                      <Num>
                        {trend > 0 ? '+' : trend < 0 ? '−' : ''}
                        {fmt.int(Math.abs(trend))}%
                      </Num>
                    </span>
                  )}
                </span>
                {m.hint && <span className="axb-metric-hint">{m.hint}</span>}
              </button>
            )
          })}
        </div>
      )}

      <div className="axb-daily">
        {daily.length === 0 ? (
          <div className="axb-daily-strip" dir="ltr" aria-hidden>
            <div className="axb-daily-empty-line">
              {Array.from({ length: 14 }, (_, i) => (
                <span key={i} />
              ))}
            </div>
          </div>
        ) : (
          <div
            className="axb-daily-strip"
            dir="ltr"
            tabIndex={0}
            role="group"
            aria-label={hero.dailyLabel}
            onPointerMove={scrubDaily}
            onPointerDown={scrubDaily}
            onPointerLeave={() => setHoverIdx(null)}
            onBlur={() => setHoverIdx(null)}
            onKeyDown={onDailyKeyDown}
          >
            {daily.map((d, i) => {
              const val = Number.isFinite(d.value) ? d.value : 0
              const ratio = maxAbs === 0 ? 0.12 : val === 0 ? 0.1 : 0.18 + (Math.abs(val) / maxAbs) * 0.82
              const color =
                val > 0
                  ? 'var(--axb-lime)'
                  : val < 0
                    ? 'var(--axb-warn)'
                    : 'var(--axb-track)'
              const baseOpacity =
                val === 0
                  ? 0.9
                  : maxAbs === 0
                    ? 0.5
                    : 0.38 + (Math.abs(val) / maxAbs) * 0.62
              const opacity = activeIdx === null ? baseOpacity : activeIdx === i ? 1 : 0.24
              return (
                <span key={`${d.label}-${i}`} className="axb-daily-bar-slot" aria-hidden>
                  <span
                    className="axb-daily-bar"
                    style={{
                      transform: `scaleY(${mounted ? ratio : 0.08})`,
                      background: color,
                      opacity,
                      transitionDelay: reduced ? '0ms' : `${Math.min(i * 14, 340)}ms, 0ms`,
                    }}
                  />
                </span>
              )
            })}
          </div>
        )}

        <div className="axb-daily-foot" dir="ltr">
          <span className="axb-daily-foot-edge">
            {daily.length > 0 ? daily[0].label : '—'}
          </span>
          <span className="axb-daily-foot-mid" dir={dir} aria-live="polite">
            {activeIdx !== null ? (
              <>
                {daily[activeIdx].label} · <Num>{fmt.int(daily[activeIdx].value)}</Num>
              </>
            ) : (
              hero.dailyLabel
            )}
          </span>
          <span className="axb-daily-foot-edge">
            {daily.length > 1 ? daily[daily.length - 1].label : daily.length === 1 ? <Num>{fmt.int(daily[0].value)}</Num> : '—'}
          </span>
        </div>
      </div>
    </Tile>
  )
}

/* ------------------------------------------------------------------ */
/*  2. Class Passes Tile (fanned tickets + frosted dock)               */
/* ------------------------------------------------------------------ */

function PassesTile({
  passes,
  mounted,
  reduced,
}: {
  passes: AxiomBentoProps['passes']
  mounted: boolean
  reduced: boolean
}) {
  const visible = useMemo(() => passes.items.slice(0, 4), [passes.items])
  const [customOrder, setCustomOrder] = useState<string[]>([])

  // Reconcile order safely during render so changing item ids never crashes or leaves stale ids.
  // Contract: items arrive soonest-first, and soonest starts at the front (last element of back→front stack).
  const orderedIds = useMemo(() => {
    const validSet = new Set(visible.map((p) => p.id))
    const defaultBackToFront = [...visible].reverse().map((p) => p.id)
    const kept = customOrder.filter((id) => validSet.has(id))
    if (kept.length === 0) return defaultBackToFront
    const keptSet = new Set(kept)
    const added = defaultBackToFront.filter((id) => !keptSet.has(id))
    return [...added, ...kept]
  }, [visible, customOrder])

  const byId = useMemo(() => {
    const map = new Map<string, { item: BentoPass; tone: number }>()
    visible.forEach((item, index) => map.set(item.id, { item, tone: index % 4 }))
    return map
  }, [visible])

  const bringToFront = (id: string) => {
    setCustomOrder([...orderedIds.filter((x) => x !== id), id])
  }

  const frontId = orderedIds[orderedIds.length - 1]
  const frontEntry = frontId ? byId.get(frontId) : undefined
  const front = frontEntry?.item

  const depth = Math.max(0, orderedIds.length - 1)
  const peek = orderedIds.length >= 4 ? 38 : 44

  return (
    <Tile
      title={passes.title}
      count={passes.items.length}
      className="axb-tile-passes"
    >
      {visible.length === 0 || !front ? (
        <div className="axb-passes-empty-wrap">
          <div className="axb-empty">
            <span className="axb-empty-icon" aria-hidden>
              <CalendarDays size={17} />
            </span>
            <span>{passes.empty}</span>
          </div>
        </div>
      ) : (
        <div className="axb-passes-stage">
          <div className="axb-passes-deck">
            {orderedIds.map((id, pos) => {
              const entry = byId.get(id)
              if (!entry) return null
              const { item, tone } = entry
              const fromFront = orderedIds.length - 1 - pos
              const isFront = fromFront === 0
              const offsetY = (depth - fromFront) * peek
              const scale = 1 - fromFront * 0.052
              const enterY = mounted ? 0 : 18

              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => (isFront ? item.onOpen() : bringToFront(id))}
                  aria-pressed={isFront}
                  aria-label={`${isFront ? passes.openLabel : passes.bringForward}: ${item.subject} (${item.ref})`}
                  className="axb-pass-btn"
                  style={{
                    zIndex: pos + 1,
                    transform: `translateX(-50%) translateY(${offsetY + enterY}px) scale(${scale})`,
                    opacity: mounted ? 1 : 0,
                    transitionDelay: reduced ? '0ms' : `0ms, ${pos * 70}ms`,
                  }}
                >
                  <span className={cx('axb-pass-face', `axb-pass-tone-${tone}`)}>
                    <span className="axb-pass-glare" aria-hidden />
                    <span className="axb-pass-top">
                      <span className="axb-pass-subject">{item.subject}</span>
                      {item.ref && (
                        <span className="axb-pass-ref">
                          <Num>{item.ref}</Num>
                        </span>
                      )}
                    </span>

                    <span className="axb-pass-perf" aria-hidden />

                    <span className="axb-pass-when">
                      <span className="axb-pass-when-text">
                        <CalendarClock size={13} aria-hidden />
                        {item.day && <span>{item.day}</span>}
                        {item.day && item.time && <span aria-hidden>·</span>}
                        {item.time && <Num>{item.time}</Num>}
                      </span>
                      {item.status && <span className="axb-pass-status">{item.status}</span>}
                    </span>
                  </span>
                </button>
              )
            })}

            <div
              aria-hidden
              className="axb-passes-spacer"
              style={{ marginTop: depth * peek }}
            />
          </div>

          <div className="axb-pass-dock" aria-live="polite">
            <div className="axb-pass-dock-info">
              <p className="axb-pass-dock-student">{front.student || front.subject}</p>
              <p className="axb-pass-dock-meta">
                {front.tutor && <span className="axb-pass-dock-tutor">{front.tutor}</span>}
                {front.tutor && front.ref && <span aria-hidden>·</span>}
                {front.ref && <Num>{front.ref}</Num>}
              </p>
            </div>
            <button
              type="button"
              className="axb-pass-dock-open"
              onClick={front.onOpen}
              aria-label={`${passes.openLabel}: ${front.subject}`}
              title={passes.openLabel}
            >
              <ArrowUpRight size={17} className="axb-flip" aria-hidden />
            </button>
          </div>
        </div>
      )}
    </Tile>
  )
}

/* ------------------------------------------------------------------ */
/*  3. Zoom Capacity Semicircle Gauge Tile                             */
/* ------------------------------------------------------------------ */

function ZoomTile({
  zoom,
  fmt,
  mounted,
}: {
  zoom: AxiomBentoProps['zoom']
  fmt: Formatter
  mounted: boolean
}) {
  const [selectedId, setSelectedId] = useState<string>('')

  const radius = 62
  const arcLen = Math.PI * radius

  if (!zoom) {
    return (
      <Tile className="axb-tile-zoom" busy>
        <div className="axb-tile-head">
          <span className="axb-skel axb-skel-bar-sm" aria-hidden />
          <span className="axb-skel axb-skel-pill" aria-hidden />
        </div>
        <div className="axb-zoom-body">
          <div className="axb-gauge-wrap">
            <svg viewBox="0 0 156 92" className="axb-gauge-svg" aria-hidden>
              <path
                d="M 16 80 A 62 62 0 0 1 140 80"
                fill="none"
                strokeWidth="10"
                strokeLinecap="round"
                className="axb-gauge-track"
              />
              <circle cx="78" cy="80" r="5" fill="var(--axb-dim)" />
            </svg>
          </div>
          <p className="axb-zoom-figure">
            <Num>—</Num>
          </p>
          <div className="axb-skel-row" aria-hidden>
            <span className="axb-skel axb-skel-pill" />
            <span className="axb-skel axb-skel-pill" />
            <span className="axb-skel axb-skel-pill" />
          </div>
        </div>
      </Tile>
    )
  }

  const options = zoom.options
  const activeOption = options.find((o) => o.id === selectedId) ?? options[0]
  const peak = activeOption && Number.isFinite(activeOption.peak) ? Math.max(0, activeOption.peak) : 0
  const classes = activeOption && Number.isFinite(activeOption.classes) ? Math.max(0, activeOption.classes) : 0
  const capacity = Number.isFinite(zoom.capacity) ? Math.max(0, zoom.capacity) : 0

  const isClash = capacity === 0 ? peak > 0 : peak > capacity
  // Capacity sits at 80% along the semicircle; anything above capacity pushes into the 80%..100% amber zone.
  const ratio =
    capacity === 0
      ? peak > 0
        ? 1
        : 0
      : peak <= capacity
        ? (peak / capacity) * 0.8
        : Math.min(1, 0.8 + ((peak - capacity) / capacity) * 0.2)
  const shownRatio = mounted ? ratio : 0
  const needleAngle = -90 + shownRatio * 180
  const strokeColor = isClash ? 'var(--axb-warn)' : 'var(--axb-lime)'

  // Tick mark at the 80% capacity threshold (angle = -90 + 144 = +54deg from top = 36deg above horizontal right)
  const capRad = (36 * Math.PI) / 180
  const capX1 = 78 + Math.cos(capRad) * (radius - 8)
  const capY1 = 80 - Math.sin(capRad) * (radius - 8)
  const capX2 = 78 + Math.cos(capRad) * (radius + 8)
  const capY2 = 80 - Math.sin(capRad) * (radius + 8)

  return (
    <Tile
      title={zoom.title}
      className="axb-tile-zoom"
      action={
        <span className={cx('axb-badge', isClash ? 'axb-badge-warn' : peak > 0 && 'axb-badge-lime')}>
          <span className="axb-dot" aria-hidden />
          {isClash ? zoom.clash : zoom.fits}
        </span>
      }
    >
      <div className="axb-zoom-body">
        <div
          className="axb-gauge-wrap"
          role="img"
          aria-label={`${zoom.title}: ${fmt.int(peak)} / ${fmt.int(capacity)} ${zoom.unit}, ${fmt.int(classes)} ${zoom.classesLabel}, ${isClash ? zoom.clash : zoom.fits}`}
        >
          <svg viewBox="0 0 156 92" className="axb-gauge-svg" aria-hidden>
            <path
              d="M 16 80 A 62 62 0 0 1 140 80"
              fill="none"
              strokeWidth="10"
              strokeLinecap="round"
              className="axb-gauge-track"
            />
            <path
              d="M 16 80 A 62 62 0 0 1 140 80"
              fill="none"
              strokeWidth="10"
              strokeLinecap="round"
              strokeDasharray={arcLen}
              className="axb-gauge-fill"
              style={{
                stroke: strokeColor,
                strokeDashoffset: arcLen * (1 - shownRatio),
              }}
            />
            {capacity > 0 && (
              <line
                x1={capX1.toFixed(1)}
                y1={capY1.toFixed(1)}
                x2={capX2.toFixed(1)}
                y2={capY2.toFixed(1)}
                stroke="var(--axb-muted)"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            )}
            <g
              className="axb-gauge-needle"
              style={{ transform: `rotate(${needleAngle}deg)` }}
            >
              <line
                x1="78"
                y1="80"
                x2="78"
                y2="30"
                stroke="var(--axb-ink)"
                strokeWidth="2.5"
                strokeLinecap="round"
              />
            </g>
            <circle cx="78" cy="80" r="5" fill="var(--axb-ink)" />
          </svg>
        </div>

        <p className="axb-zoom-figure">
          <Num className={isClash ? 'axb-warn' : undefined}>
            {fmt.int(peak)} / {fmt.int(capacity)}
          </Num>
          <span className="axb-zoom-unit">{zoom.unit}</span>
        </p>
        <p className="axb-zoom-sub">
          <Num>{fmt.int(classes)}</Num> {zoom.classesLabel}
        </p>
      </div>

      {options.length > 0 && activeOption && (
        <div className="axb-zoom-pills">
          <RadioPills
            label={zoom.title}
            value={activeOption.id}
            options={options.map((o) => ({ id: o.id, label: o.label }))}
            onChange={setSelectedId}
          />
        </div>
      )}
    </Tile>
  )
}

/* ------------------------------------------------------------------ */
/*  4. Contacts vs Paid Line Chart Tile                                */
/* ------------------------------------------------------------------ */

function ChartTile({
  chart,
  fmt,
  mounted,
}: {
  chart: AxiomBentoProps['chart']
  fmt: Formatter
  mounted: boolean
}) {
  const uid = useId().replace(/:/g, '')
  const [rangeId, setRangeId] = useState<string>('')
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)

  const ranges = chart.ranges
  const activeRange = ranges.find((r) => r.id === rangeId) ?? ranges[0]
  const points = useMemo(() => activeRange?.points ?? [], [activeRange])
  const idx = hoverIdx !== null && hoverIdx < points.length ? hoverIdx : null

  const { totalContacts, totalPaid } = useMemo(() => {
    let c = 0
    let p = 0
    for (const pt of points) {
      c += Number.isFinite(pt.contacts) ? pt.contacts : 0
      p += Number.isFinite(pt.paid) ? pt.paid : 0
    }
    return { totalContacts: c, totalPaid: p }
  }, [points])

  const shownContacts = idx !== null ? (Number.isFinite(points[idx].contacts) ? points[idx].contacts : 0) : totalContacts
  const shownPaid = idx !== null ? (Number.isFinite(points[idx].paid) ? points[idx].paid : 0) : totalPaid
  const convPct = shownContacts > 0 ? Math.round((shownPaid / shownContacts) * 100) : null

  const W = 640
  const H = 220
  const padTop = 18
  const padBottom = 18

  const { coordsC, coordsP, pathC, pathP, areaC, axisLabels } = useMemo(() => {
    if (points.length === 0) {
      return { coordsC: [], coordsP: [], pathC: '', pathP: '', areaC: '', axisLabels: [] as { label: string; left: number }[] }
    }
    const valsC = points.map((pt) => (Number.isFinite(pt.contacts) ? pt.contacts : 0))
    const valsP = points.map((pt) => (Number.isFinite(pt.paid) ? pt.paid : 0))
    const minVal = Math.min(0, ...valsC, ...valsP)
    const maxVal = Math.max(...valsC, ...valsP)
    const allZero = maxVal === 0 && minVal === 0
    const span = allZero ? 1 : (maxVal - minVal) * 1.12 || 1

    const mapY = (v: number) => {
      if (allZero) return H - padBottom
      return H - padBottom - ((v - minVal) / span) * (H - padTop - padBottom)
    }

    const mapX = (i: number) => {
      if (points.length === 1) return W / 2
      return (i / (points.length - 1)) * W
    }

    const cPts = valsC.map((v, i) => [mapX(i), mapY(v)] as const)
    const pPts = valsP.map((v, i) => [mapX(i), mapY(v)] as const)

    const lC =
      points.length === 1
        ? `M 0 ${cPts[0][1].toFixed(1)} L ${W} ${cPts[0][1].toFixed(1)}`
        : smoothPath(cPts)
    const lP =
      points.length === 1
        ? `M 0 ${pPts[0][1].toFixed(1)} L ${W} ${pPts[0][1].toFixed(1)}`
        : smoothPath(pPts)
    const aC = `${lC} L ${W} ${H} L 0 ${H} Z`

    // Each label sits exactly under its own point: every point up to a week, evenly stepped beyond that.
    const last = points.length - 1
    const step = last <= 7 ? 1 : Math.ceil(last / 6)
    const labels = points
      .map((point, i) => ({ label: point.label, left: last === 0 ? 50 : (i / last) * 100 }))
      .filter((_, i) => (last - i) % step === 0)

    return { coordsC: cPts, coordsP: pPts, pathC: lC, pathP: lP, areaC: aC, axisLabels: labels }
  }, [points])

  const onPlotMove = (e: PointerEvent<HTMLDivElement>) => {
    if (points.length === 0) return
    if (points.length === 1) {
      setHoverIdx(0)
      return
    }
    const r = e.currentTarget.getBoundingClientRect()
    if (r.width <= 0) return
    const ratio = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width))
    setHoverIdx(Math.round(ratio * (points.length - 1)))
  }

  const onPlotKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (points.length === 0) return
    if (e.key === 'ArrowRight') {
      e.preventDefault()
      setHoverIdx((i) => (i === null ? 0 : Math.min(points.length - 1, i + 1)))
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault()
      setHoverIdx((i) => (i === null ? points.length - 1 : Math.max(0, i - 1)))
    } else if (e.key === 'Home') {
      e.preventDefault()
      setHoverIdx(0)
    } else if (e.key === 'End') {
      e.preventDefault()
      setHoverIdx(points.length - 1)
    } else if (e.key === 'Escape') {
      setHoverIdx(null)
    }
  }

  const markerIdx = idx ?? Math.max(0, points.length - 1)
  const markerC = coordsC[markerIdx]
  const markerP = coordsP[markerIdx]
  const markerLeftPct = markerC ? `${(markerC[0] / W) * 100}%` : '0%'

  const summaryText = activeRange
    ? `${chart.title} (${activeRange.label}): ${chart.contactsLabel} ${fmt.int(totalContacts)}, ${chart.paidLabel} ${fmt.int(totalPaid)}`
    : `${chart.title}: ${chart.empty}`

  return (
    <Tile
      title={chart.title}
      className="axb-tile-chart"
      action={
        ranges.length > 0 && activeRange ? (
          <RadioPills
            label={chart.title}
            value={activeRange.id}
            options={ranges.map((r) => ({ id: r.id, label: r.label }))}
            onChange={(nextId) => {
              setRangeId(nextId)
              setHoverIdx(null)
            }}
          />
        ) : undefined
      }
    >
      <p className="axb-sr-only">{summaryText}</p>

      <div className="axb-chart-legend">
        <div className="axb-chart-stat">
          <p className="axb-chart-key">
            <span className="axb-swatch-solid" aria-hidden />
            <span>{chart.contactsLabel}</span>
          </p>
          <p className="axb-chart-val">
            <Num>{fmt.int(shownContacts)}</Num>
          </p>
        </div>

        <div className="axb-chart-stat">
          <p className="axb-chart-key">
            <span className="axb-swatch-dashed" aria-hidden />
            <span>{chart.paidLabel}</span>
          </p>
          <p className="axb-chart-val axb-chart-val-muted">
            <Num>{fmt.int(shownPaid)}</Num>
          </p>
        </div>

        <span className="axb-badge axb-badge-lime axb-chart-pill-end" aria-live="polite">
          {idx !== null ? (
            <span>{points[idx].label}</span>
          ) : convPct !== null ? (
            <Num>{fmt.int(convPct)}%</Num>
          ) : (
            <span>{activeRange?.label ?? '—'}</span>
          )}
        </span>
      </div>

      {points.length === 0 ? (
        <div className="axb-chart-empty">
          <span>{chart.empty}</span>
        </div>
      ) : (
        <>
          <div
            className="axb-chart-plot"
            dir="ltr"
            tabIndex={0}
            role="group"
            aria-label={summaryText}
            onPointerMove={onPlotMove}
            onPointerDown={onPlotMove}
            onPointerLeave={() => setHoverIdx(null)}
            onBlur={() => setHoverIdx(null)}
            onKeyDown={onPlotKeyDown}
          >
            <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="axb-chart-svg" aria-hidden>
              <defs>
                <linearGradient id={`${uid}-grad`} x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0" stopColor="#C6F432" stopOpacity="0.24" />
                  <stop offset="1" stopColor="#C6F432" stopOpacity="0" />
                </linearGradient>
              </defs>

              {[0.25, 0.5, 0.75].map((f) => (
                <line
                  key={f}
                  x1={0}
                  x2={W}
                  y1={H * f}
                  y2={H * f}
                  vectorEffect="non-scaling-stroke"
                  className="axb-chart-gridline"
                />
              ))}

              <path
                d={areaC}
                fill={`url(#${uid}-grad)`}
                className="axb-chart-area"
                style={{ opacity: mounted ? 1 : 0 }}
              />
              <path
                d={pathP}
                fill="none"
                strokeWidth={1.6}
                vectorEffect="non-scaling-stroke"
                className="axb-chart-line-paid"
              />
              <path
                key={activeRange?.id ?? 'default'}
                d={pathC}
                fill="none"
                strokeWidth={2.5}
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
                className="axb-chart-line-contacts"
                /* Revealed with a clip, not dashes: a non-scaling stroke measures dashes in screen pixels and cut the line short. */
                style={{ clipPath: mounted ? 'inset(-10% -2% -10% -2%)' : 'inset(-10% 102% -10% -2%)' }}
              />
            </svg>

            <span
              aria-hidden
              className="axb-chart-cursor"
              style={{ left: markerLeftPct, opacity: idx !== null ? 1 : 0 }}
            />
            {markerC && (
              <span
                aria-hidden
                className="axb-chart-dot"
                style={{ left: markerLeftPct, top: `${(markerC[1] / H) * 100}%` }}
              />
            )}
            {markerP && (
              <span
                aria-hidden
                className="axb-chart-dot axb-chart-dot-paid"
                style={{
                  left: markerLeftPct,
                  top: `${(markerP[1] / H) * 100}%`,
                  opacity: idx !== null || points.length === 1 ? 1 : 0,
                }}
              />
            )}
          </div>

          <div className="axb-chart-axis" dir="ltr" aria-hidden>
            {axisLabels.map(({ label, left }, i) => (
              <span
                key={`${label}-${i}`}
                style={{ left: `${left}%`, transform: `translateX(${left < 2 ? 0 : left > 98 ? -100 : -50}%)` }}
              >
                {label}
              </span>
            ))}
          </div>
        </>
      )}
    </Tile>
  )
}

/* ------------------------------------------------------------------ */
/*  5. Sources Tile (Segmented Bar + Interactive Legend)               */
/* ------------------------------------------------------------------ */

const SLICE_COLORS = [
  'var(--axb-lime)',
  'var(--axb-neutral-1)',
  'var(--axb-neutral-2)',
  'var(--axb-neutral-3)',
  'var(--axb-neutral-4)',
  'var(--axb-warn)',
] as const

function SourcesTile({
  sources,
  fmt,
  mounted,
  reduced,
}: {
  sources: AxiomBentoProps['sources']
  fmt: Formatter
  mounted: boolean
  reduced: boolean
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)
  const items = sources.items
  const total = useMemo(
    () => items.reduce((sum, s) => sum + (Number.isFinite(s.value) ? Math.max(0, s.value) : 0), 0),
    [items],
  )
  const anyActive = items.some((s) => s.active)

  return (
    <Tile title={sources.title} className="axb-tile-sources">
      <div className="axb-sources-head">
        <p className="axb-sources-total">
          <Num>{fmt.int(total)}</Num>
        </p>
        <span className="axb-sources-sub">{sources.totalLabel}</span>
      </div>

      {items.length === 0 ? (
        <>
          <div className="axb-seg-bar" aria-hidden>
            <span className="axb-seg-empty" />
          </div>
          <div className="axb-empty" style={{ marginTop: 14 }}>
            <span>{sources.empty}</span>
          </div>
        </>
      ) : (
        <>
          <div
            className="axb-seg-bar"
            onPointerLeave={() => setHoverIdx(null)}
            aria-hidden
          >
            {total === 0 ? (
              <span className="axb-seg-empty" />
            ) : (
              items.map((item, i) => {
                const val = Number.isFinite(item.value) ? Math.max(0, item.value) : 0
                if (val <= 0) return null
                const dimmed =
                  hoverIdx !== null
                    ? hoverIdx !== i
                    : anyActive && !item.active
                return (
                  <span
                    key={item.id}
                    className="axb-seg-piece"
                    onClick={item.onClick}
                    onPointerEnter={() => setHoverIdx(i)}
                    style={{
                      flexGrow: val,
                      flexBasis: 0,
                      background: SLICE_COLORS[i % SLICE_COLORS.length],
                      opacity: dimmed ? 0.28 : 1,
                      transform: `scaleX(${mounted ? 1 : 0})`,
                      transitionDelay: reduced ? '0ms' : `${120 + i * 55}ms, 0ms`,
                    }}
                  />
                )
              })
            )}
          </div>

          <ul className={cx('axb-sources-list', items.length === 1 && 'axb-sources-list-single')}>
            {items.map((item, i) => {
              const val = Number.isFinite(item.value) ? Math.max(0, item.value) : 0
              const share = total > 0 ? (val / total) * 100 : 0
              const dimmed = hoverIdx !== null && hoverIdx !== i
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={item.onClick}
                    aria-pressed={item.active}
                    onPointerEnter={() => setHoverIdx(i)}
                    onPointerLeave={() => setHoverIdx(null)}
                    className={cx('axb-source-btn', item.active && 'axb-source-btn-on')}
                    style={{ opacity: dimmed ? 0.55 : 1 }}
                  >
                    <span className="axb-source-name">
                      <span
                        className="axb-source-swatch"
                        style={{ background: SLICE_COLORS[i % SLICE_COLORS.length] }}
                        aria-hidden
                      />
                      <span className="axb-source-label">{item.label}</span>
                    </span>
                    <span className="axb-source-pct">
                      <Num>{total > 0 ? `${fmt.dec(share)}%` : '0%'}</Num>
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        </>
      )}
    </Tile>
  )
}

/* ------------------------------------------------------------------ */
/*  6. Funnel Tile (Solid Lime Monolith)                               */
/* ------------------------------------------------------------------ */

function FunnelTile({
  funnel,
  fmt,
  mounted,
  reduced,
}: {
  funnel: AxiomBentoProps['funnel']
  fmt: Formatter
  mounted: boolean
  reduced: boolean
}) {
  const steps = funnel.steps
  const baseVal = steps.length > 0 && Number.isFinite(steps[0].value) ? Math.max(0, steps[0].value) : 0
  const endVal = steps.length > 0 && Number.isFinite(steps[steps.length - 1].value) ? Math.max(0, steps[steps.length - 1].value) : 0
  const maxStepVal = useMemo(
    () => steps.reduce((m, s) => Math.max(m, Number.isFinite(s.value) ? Math.max(0, s.value) : 0), 0),
    [steps],
  )
  const overallRate = steps.length >= 2 && baseVal > 0 ? (endVal / baseVal) * 100 : null

  return (
    <Tile
      title={funnel.title}
      className="axb-tile-funnel"
      action={
        steps.length >= 2 ? (
          <span className="axb-funnel-pill">
            <span className="axb-dot" aria-hidden />
            <Num>
              {fmt.int(endVal)} / {fmt.int(baseVal)}
            </Num>
          </span>
        ) : undefined
      }
    >
      <p className="axb-funnel-rate">
        {overallRate !== null ? (
          <Num>
            {fmt.dec(overallRate)}
            <span className="axb-funnel-rate-pct">%</span>
          </Num>
        ) : (
          <Num>—</Num>
        )}
      </p>
      <p className="axb-funnel-rate-label">{funnel.rateLabel}</p>

      {steps.length > 0 && (
        <ol className="axb-funnel-steps">
          {steps.map((step, i) => {
            const val = Number.isFinite(step.value) ? Math.max(0, step.value) : 0
            const denom = baseVal > 0 ? baseVal : maxStepVal
            const ratio = denom > 0 ? Math.min(1, val / denom) : 0
            const pct = baseVal > 0 ? (val / baseVal) * 100 : null
            return (
              <li key={step.id}>
                <button
                  type="button"
                  onClick={step.onClick}
                  aria-pressed={step.active}
                  className={cx('axb-funnel-step', step.active && 'axb-funnel-step-on')}
                >
                  <span className="axb-funnel-step-row">
                    <span className="axb-funnel-step-name">{step.label}</span>
                    <span className="axb-funnel-step-nums">
                      <Num className="axb-funnel-step-val">{fmt.int(val)}</Num>
                      {i > 0 && pct !== null && (
                        <Num className="axb-funnel-step-pct">{fmt.int(pct)}%</Num>
                      )}
                    </span>
                  </span>
                  <span className="axb-funnel-track" aria-hidden>
                    <span
                      className="axb-funnel-fill"
                      style={{
                        transform: `scaleX(${mounted ? (val > 0 ? Math.max(0.03, ratio) : 0) : 0})`,
                        transitionDelay: reduced ? '0ms' : `${100 + i * 70}ms`,
                      }}
                    />
                  </span>
                </button>
              </li>
            )
          })}
        </ol>
      )}

      <div className="axb-funnel-foot">
        {steps.length > 0 && (
          <div className="axb-funnel-bars" aria-hidden>
            {steps.map((step, i) => {
              const val = Number.isFinite(step.value) ? Math.max(0, step.value) : 0
              const h = maxStepVal > 0 ? Math.max(0.14, val / maxStepVal) : 0.14
              const op = 0.22 + ((i + 1) / Math.max(steps.length, 1)) * 0.56
              return (
                <span
                  key={step.id}
                  className="axb-funnel-bar"
                  style={{
                    transform: `scaleY(${mounted ? h : 0.12})`,
                    opacity: step.active ? 1 : op,
                    transitionDelay: reduced ? '0ms' : `${180 + i * 60}ms`,
                  }}
                />
              )
            })}
          </div>
        )}
        {funnel.hint && <p className="axb-funnel-hint">{funnel.hint}</p>}
      </div>
    </Tile>
  )
}

/* ------------------------------------------------------------------ */
/*  7. Today Range / Day Timeline Tile                                 */
/* ------------------------------------------------------------------ */

type LanedSlot = BentoSlot & { safeStart: number; safeEnd: number; lane: number }

function TodayTile({ today }: { today: AxiomBentoProps['today'] }) {
  const [hoverId, setHoverId] = useState<string | null>(null)
  const nowMin = Math.max(0, Math.min(1440, Number.isFinite(today.nowMinutes) ? today.nowMinutes : 0))

  const { winStart, winEnd, laned, laneCount } = useMemo(() => {
    const normalized = today.slots
      .map((s) => {
        const s0 = Math.max(0, Math.min(1440, Number.isFinite(s.start) ? s.start : 0))
        const e0 = Math.max(s0, Math.min(1440, Number.isFinite(s.end) ? s.end : s0))
        return { ...s, safeStart: s0, safeEnd: e0 }
      })
      .sort((a, b) => a.safeStart - b.safeStart || a.safeEnd - b.safeEnd)

    // Assign up to 2 lanes so overlapping classes stay distinguishable on the track
    const laneEnds: number[] = []
    const withLanes: LanedSlot[] = normalized.map((s) => {
      const visualEnd = Math.max(s.safeEnd, s.safeStart + 25)
      let assigned = laneEnds.findIndex((end) => end <= s.safeStart)
      if (assigned === -1) {
        if (laneEnds.length < 2) {
          assigned = laneEnds.length
          laneEnds.push(visualEnd)
        } else {
          assigned = laneEnds[0] <= laneEnds[1] ? 0 : 1
          laneEnds[assigned] = Math.max(laneEnds[assigned], visualEnd)
        }
      } else {
        laneEnds[assigned] = visualEnd
      }
      return { ...s, lane: assigned }
    })

    let lo = nowMin
    let hi = nowMin
    for (const s of withLanes) {
      if (s.safeStart < lo) lo = s.safeStart
      if (s.safeEnd > hi) hi = s.safeEnd
    }

    // Snap window to clean whole hours with breathing room and minimum 6h span
    let startH = Math.max(0, Math.floor((lo - 90) / 60) * 60)
    let endH = Math.min(1440, Math.ceil((hi + 90) / 60) * 60)
    if (withLanes.length === 0) {
      startH = Math.min(480, Math.max(0, Math.floor((nowMin - 120) / 60) * 60))
      endH = Math.max(1320, Math.min(1440, Math.ceil((nowMin + 120) / 60) * 60))
    } else if (endH - startH < 360) {
      const pad = Math.ceil((360 - (endH - startH)) / 2 / 60) * 60
      startH = Math.max(0, startH - pad)
      endH = Math.min(1440, Math.max(startH + 360, endH + pad))
      if (endH - startH < 360) startH = Math.max(0, endH - 360)
    }

    return {
      winStart: startH,
      winEnd: Math.max(startH + 60, endH),
      laned: withLanes,
      laneCount: Math.max(1, laneEnds.length),
    }
  }, [today.slots, nowMin])

  const span = winEnd - winStart
  const pctOf = (min: number) => Math.max(0, Math.min(100, ((min - winStart) / span) * 100))
  const nowPct = Math.max(1.5, Math.min(98.5, pctOf(nowMin)))

  return (
    <Tile
      title={today.title}
      count={today.slots.length}
      className="axb-tile-today"
      action={
        <span className={cx('axb-badge', today.slots.length > 0 && 'axb-badge-lime')}>
          <Num>{formatMinutes(nowMin)}</Num>
        </span>
      }
    >
      <p className="axb-today-clock">
        <Num>{formatMinutes(nowMin)}</Num>
      </p>
      <p className="axb-today-summary">{today.summary}</p>

      <div className="axb-timeline-box" dir="ltr">
        <div
          className="axb-timeline-track"
          role="img"
          aria-label={`${today.title}: ${today.summary} (${formatMinutes(winStart)}–${formatMinutes(winEnd)}, ${formatMinutes(nowMin)})`}
        >
          <div className="axb-timeline-rail" aria-hidden />
          {laned.map((slot) => {
            const left = pctOf(slot.safeStart)
            const right = pctOf(Math.max(slot.safeEnd, slot.safeStart + 20))
            const width = Math.max(3, right - left)
            const isHi = hoverId === slot.id
            const height = laneCount === 2 ? 18 : 34
            const top = laneCount === 2 ? (slot.lane === 0 ? 3 : 23) : 5
            return (
              <span
                key={slot.id}
                className={cx('axb-timeline-slot', isHi && 'axb-timeline-slot-hi')}
                onClick={slot.onOpen}
                onPointerEnter={() => setHoverId(slot.id)}
                onPointerLeave={() => setHoverId(null)}
                style={{
                  left: `${left}%`,
                  width: `${Math.min(100 - left, width)}%`,
                  top,
                  height,
                  opacity: hoverId !== null && !isHi ? 0.4 : 1,
                }}
                aria-hidden
              />
            )
          })}
          <div className="axb-timeline-now" style={{ left: `${nowPct}%` }} aria-hidden />
        </div>

        <div className="axb-timeline-ticks" aria-hidden>
          <Num>{formatMinutes(winStart)}</Num>
          <Num>{formatMinutes(winEnd)}</Num>
        </div>
      </div>

      {laned.length === 0 ? (
        <p className="axb-today-empty">{today.empty}</p>
      ) : (
        <ul className="axb-slot-list">
          {laned.map((slot) => (
            <li key={slot.id}>
              <button
                type="button"
                className={cx('axb-slot-btn', hoverId === slot.id && 'axb-slot-btn-hi')}
                onClick={slot.onOpen}
                onPointerEnter={() => setHoverId(slot.id)}
                onPointerLeave={() => setHoverId(null)}
                onFocus={() => setHoverId(slot.id)}
                onBlur={() => setHoverId(null)}
              >
                <span className="axb-slot-label">{slot.label}</span>
                <span className="axb-slot-time">
                  <Num>
                    {formatMinutes(slot.safeStart)}–{formatMinutes(slot.safeEnd)}
                  </Num>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Tile>
  )
}

/* ------------------------------------------------------------------ */
/*  8. System Pulse / Bar Stream Tile                                  */
/* ------------------------------------------------------------------ */

function PulseTile({
  pulse,
  dir,
  fmt,
  mounted,
  reduced,
}: {
  pulse: AxiomBentoProps['pulse']
  dir: 'ltr' | 'rtl'
  fmt: Formatter
  mounted: boolean
  reduced: boolean
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)

  const bars = useMemo(() => pulse?.bars ?? [], [pulse])
  const activeIdx = hoverIdx !== null && hoverIdx < bars.length ? hoverIdx : null
  const maxVal = useMemo(() => {
    let m = 0
    for (const b of bars) {
      const v = Math.abs(Number.isFinite(b.value) ? b.value : 0)
      if (v > m) m = v
    }
    return m
  }, [bars])

  if (!pulse) {
    return (
      <Tile className="axb-tile-pulse" busy>
        <div className="axb-tile-head">
          <span className="axb-skel axb-skel-bar-sm" aria-hidden />
          <span className="axb-skel axb-skel-pill" aria-hidden />
        </div>
        <div className="axb-stream" dir="ltr" aria-hidden>
          <div className="axb-daily-empty-line">
            {Array.from({ length: 18 }, (_, i) => (
              <span key={i} className="axb-skel" style={{ height: `${22 + ((i * 19) % 40)}%` }} />
            ))}
          </div>
        </div>
        <div className="axb-skel-fact-grid" aria-hidden>
          {[0, 1, 2].map((i) => (
            <div key={i} className="axb-skel-fact-item">
              <span className="axb-skel" style={{ width: '60%', height: 10 }} />
              <span className="axb-skel" style={{ width: '44%', height: 14 }} />
            </div>
          ))}
        </div>
      </Tile>
    )
  }

  const scrubStream = (e: PointerEvent<HTMLDivElement>) => {
    if (bars.length === 0) return
    const r = e.currentTarget.getBoundingClientRect()
    if (r.width <= 0) return
    const ratio = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width))
    setHoverIdx(Math.min(bars.length - 1, Math.floor(ratio * bars.length)))
  }

  const onStreamKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (bars.length === 0) return
    if (e.key === 'ArrowRight') {
      e.preventDefault()
      setHoverIdx((i) => (i === null ? 0 : Math.min(bars.length - 1, i + 1)))
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault()
      setHoverIdx((i) => (i === null ? bars.length - 1 : Math.max(0, i - 1)))
    } else if (e.key === 'Home') {
      e.preventDefault()
      setHoverIdx(0)
    } else if (e.key === 'End') {
      e.preventDefault()
      setHoverIdx(bars.length - 1)
    } else if (e.key === 'Escape') {
      setHoverIdx(null)
    }
  }

  const lastBar = bars[bars.length - 1]

  return (
    <Tile
      title={pulse.title}
      className="axb-tile-pulse"
      action={
        <span className={cx('axb-badge', pulse.ok ? 'axb-badge-lime' : 'axb-badge-warn')}>
          <span className={cx('axb-dot', pulse.ok && 'axb-pulse-dot-live')} aria-hidden />
          {pulse.status}
        </span>
      }
    >
      <div className="axb-pulse-meta">
        <span className="axb-pulse-bars-label">{pulse.barsLabel}</span>
        <span className="axb-pulse-readout" dir={dir} aria-live="polite">
          {activeIdx !== null ? (
            <>
              {bars[activeIdx].label} · <Num>{fmt.int(bars[activeIdx].value)}</Num>
            </>
          ) : lastBar ? (
            <>
              {lastBar.label} · <Num>{fmt.int(lastBar.value)}</Num>
            </>
          ) : (
            <Num>—</Num>
          )}
        </span>
      </div>

      {bars.length === 0 ? (
        <div className="axb-stream" dir="ltr" aria-hidden>
          <div className="axb-daily-empty-line">
            {Array.from({ length: 16 }, (_, i) => (
              <span key={i} />
            ))}
          </div>
        </div>
      ) : (
        <div
          className="axb-stream"
          dir="ltr"
          tabIndex={0}
          role="group"
          aria-label={pulse.barsLabel}
          onPointerMove={scrubStream}
          onPointerDown={scrubStream}
          onPointerLeave={() => setHoverIdx(null)}
          onBlur={() => setHoverIdx(null)}
          onKeyDown={onStreamKeyDown}
        >
          {bars.map((b, i) => {
            const val = Number.isFinite(b.value) ? Math.max(0, b.value) : 0
            const isLast = i === bars.length - 1
            const h = maxVal === 0 ? 0.14 : val === 0 ? 0.1 : 0.16 + (val / maxVal) * 0.84
            const highlightColor = pulse.ok ? 'var(--axb-lime)' : 'var(--axb-warn)'
            const bg = isLast || activeIdx === i ? highlightColor : 'var(--axb-neutral-2)'
            const recencyOpacity = isLast ? 1 : 0.18 + (i / Math.max(bars.length, 1)) * 0.45
            const opacity = activeIdx === null ? recencyOpacity : activeIdx === i ? 1 : 0.22
            return (
              <span key={`${b.label}-${i}`} className="axb-stream-slot" aria-hidden>
                <span
                  className="axb-stream-bar"
                  style={{
                    transform: `scaleY(${mounted ? h : 0.08})`,
                    background: bg,
                    opacity,
                    transitionDelay: reduced ? '0ms' : `${Math.min(i * 12, 320)}ms, 0ms`,
                  }}
                />
              </span>
            )
          })}
        </div>
      )}

      {pulse.facts.length > 0 && (
        <dl className="axb-facts">
          {pulse.facts.map((fact, i) => (
            <div key={`${fact.label}-${i}`} className={cx('axb-fact', fact.bad && 'axb-fact-bad')}>
              <dt>{fact.label}</dt>
              <dd>
                {hasArabicChars(fact.value) ? (
                  <bdi dir="auto">{fact.value}</bdi>
                ) : (
                  <Num>{fact.value}</Num>
                )}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </Tile>
  )
}

/* ------------------------------------------------------------------ */
/*  9. Recent Events / Activity Tile                                   */
/* ------------------------------------------------------------------ */

function EventIcon({ kind }: { kind: BentoEvent['kind'] }) {
  if (kind === 'contact') return <MessageSquare size={16} aria-hidden />
  if (kind === 'signup') return <UserPlus size={16} aria-hidden />
  if (kind === 'request') return <CalendarPlus size={16} aria-hidden />
  return <Banknote size={16} aria-hidden />
}

function EventsTile({
  events,
  mounted,
  reduced,
}: {
  events: AxiomBentoProps['events']
  mounted: boolean
  reduced: boolean
}) {
  return (
    <Tile
      title={events.title}
      count={events.items.length > 0 ? events.items.length : undefined}
      className="axb-tile-events"
    >
      {events.items.length === 0 ? (
        <div className="axb-empty">
          <span className="axb-empty-icon" aria-hidden>
            <MessageSquare size={16} />
          </span>
          <span>{events.empty}</span>
        </div>
      ) : (
        <ul className="axb-events-list">
          {events.items.map((ev, i) => (
            <li
              key={ev.id}
              className="axb-event-item"
              style={{
                opacity: mounted ? 1 : 0,
                transform: mounted ? 'none' : 'translateY(6px)',
                transitionDelay: reduced ? '0ms' : `${160 + Math.min(i, 6) * 55}ms`,
              }}
            >
              <button type="button" className="axb-event-btn" onClick={ev.onOpen}>
                <span className={cx('axb-event-icon', ev.kind === 'payment' && 'axb-event-icon-payment')}>
                  <EventIcon kind={ev.kind} />
                </span>
                <span className="axb-event-main">
                  <span className="axb-event-title">{ev.title}</span>
                  <span className="axb-event-detail">{ev.detail}</span>
                </span>
                <span className="axb-event-end">
                  {ev.amount && (
                    <span className="axb-event-amount">
                      <Num>{ev.amount}</Num>
                    </span>
                  )}
                  <span className="axb-event-time">
                    {hasArabicChars(ev.time) ? <bdi dir="auto">{ev.time}</bdi> : <Num>{ev.time}</Num>}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Tile>
  )
}

/* ------------------------------------------------------------------ */
/*  Root Export                                                        */
/* ------------------------------------------------------------------ */

export function AxiomBento(props: AxiomBentoProps) {
  const reduced = useReducedMotionPref()
  const mounted = useMounted(reduced)
  const fmt = useMemo(() => makeFormatter(props.locale), [props.locale])

  return (
    <div className="axb" dir={props.dir} lang={props.locale}>
      <div className="axb-grid">
        <HeroTile hero={props.hero} dir={props.dir} fmt={fmt} mounted={mounted} reduced={reduced} />
        <PassesTile passes={props.passes} mounted={mounted} reduced={reduced} />
        <ZoomTile zoom={props.zoom} fmt={fmt} mounted={mounted} />
        <ChartTile chart={props.chart} fmt={fmt} mounted={mounted} />
        <SourcesTile sources={props.sources} fmt={fmt} mounted={mounted} reduced={reduced} />
        <FunnelTile funnel={props.funnel} fmt={fmt} mounted={mounted} reduced={reduced} />
        <TodayTile today={props.today} />
        <PulseTile pulse={props.pulse} dir={props.dir} fmt={fmt} mounted={mounted} reduced={reduced} />
        <EventsTile events={props.events} mounted={mounted} reduced={reduced} />
      </div>
    </div>
  )
}
