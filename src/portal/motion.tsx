/* Shared motion + detail layer for the three dashboards (student, tutor, admin CRM).
   Everything here respects prefers-reduced-motion and animates transform/opacity only. */
import { useEffect, useRef, useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import './motion.css'

const EXPO = [0.16, 1, 0.3, 1] as const

/** Number that counts up to its value once, then follows later changes from where it stands.
 *  Writes straight to the DOM so a running count never re-renders the page. */
export function CountUp({ value, duration = 900 }: { value: number; duration?: number }) {
  const ref = useRef<HTMLSpanElement>(null)
  const from = useRef(0)
  const reduce = useReducedMotion()
  const decimals = Number.isInteger(value) ? 0 : 1
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const start = from.current
    if (reduce || start === value) { el.textContent = value.toFixed(decimals); from.current = value; return }
    let raf = 0
    const t0 = performance.now()
    const tick = (t: number) => {
      const p = Math.min(1, (t - t0) / duration)
      const eased = p === 1 ? 1 : 1 - Math.pow(2, -10 * p)
      el.textContent = (start + (value - start) * eased).toFixed(decimals)
      if (p < 1) raf = requestAnimationFrame(tick)
      else from.current = value
    }
    raf = requestAnimationFrame(tick)
    return () => { cancelAnimationFrame(raf); from.current = value }
  }, [value, duration, reduce, decimals])
  return <span ref={ref} className="ax-count">{reduce ? value.toFixed(decimals) : from.current.toFixed(decimals)}</span>
}

/** Lime marker that slides between nav items. Render it inside the active link only. */
export function NavMarker({ group }: { group: string }) {
  return <motion.i layoutId={`ax-nav-${group}`} className="ax-nav-marker" aria-hidden transition={{ duration: 0.45, ease: EXPO }} />
}

/** Hour-ticked track under the next class: fills over the last 24 hours before it starts,
 *  then shows how much of the class has passed while it is live. */
export function CountdownTrack({ start, end, now, liveLabel }: { start: number; end: number; now: number; liveLabel?: string }) {
  const live = now >= start && now <= end
  const WINDOW = 24 * 3600_000
  const p = live ? (now - start) / Math.max(1, end - start) : 1 - Math.min(1, Math.max(0, (start - now) / WINDOW))
  return (
    <div className={`ax-track${live ? ' live' : ''}`} aria-hidden>
      <span className="ax-track-fill" style={{ transform: `scaleX(${Math.max(0.004, p)})` }} />
      <span className="ax-track-head" style={{ insetInlineStart: `${Math.max(0, Math.min(100, p * 100))}%` }} />
      {live && liveLabel && <b className="ax-onair"><i />{liveLabel}</b>}
    </div>
  )
}

/** Ticks every `stepMs`; used by small live readouts. */
export function useTick(stepMs: number) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), stepMs); return () => clearInterval(id) }, [stepMs])
  return now
}
