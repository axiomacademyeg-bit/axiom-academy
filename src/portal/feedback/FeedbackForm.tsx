// Class + tutor survey (migration 140). Shared by My Sessions (RLS writes) and the login-free /rate/<token> page (RPC).
// The first tap on the class stars saves at once, so even a student who stops there leaves an answer.
import { useEffect, useRef, useState } from 'react'
import { Check, Lock, Star, ThumbsDown, ThumbsUp } from 'lucide-react'
import type { FeedbackAnswer, FeedbackAspect } from '../../lib/database.types'
import { ASPECTS, FB } from './shared'
import './feedback.css'

const EMPTY: FeedbackAnswer = { stars: 0, comment: null, tutor_stars: null, good: [], improve: [], again: null, tutor_comment: null }
const clean = (a: FeedbackAnswer): FeedbackAnswer => ({ ...a, comment: a.comment?.trim() || null, tutor_comment: a.tutor_comment?.trim() || null })
const same = (a: FeedbackAnswer, b: FeedbackAnswer) => JSON.stringify(clean(a)) === JSON.stringify(clean(b))

function Stars({ value, onPick, label, of, disabled }: { value: number; onPick: (n: number) => void; label: string; of: (n: number) => string; disabled?: boolean }) {
  return (
    <div className="fb-stars" role="radiogroup" aria-label={label}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} type="button" role="radio" aria-checked={value === n} aria-label={of(n)} className={n <= value ? 'on' : ''} disabled={disabled}
          style={{ ['--i' as string]: n }} onClick={() => onPick(n)}>
          <Star size={26} fill={n <= value ? 'currentColor' : 'none'} aria-hidden />
        </button>
      ))}
    </div>
  )
}

export function FeedbackForm({ lang, tutor, initial, onSave }: {
  lang: 'en' | 'ar'; tutor: string; initial: FeedbackAnswer | null; onSave: (a: FeedbackAnswer) => Promise<boolean>
}) {
  const t = FB[lang]
  const [a, setA] = useState<FeedbackAnswer>(initial ?? EMPTY)
  const [saved, setSaved] = useState<FeedbackAnswer | null>(initial)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(false)
  const [justSaved, setJustSaved] = useState(false)
  const synced = useRef(false)
  useEffect(() => {   // the stored answer can arrive after the first render
    if (initial && !synced.current) { synced.current = true; setA(initial); setSaved(initial) }
  }, [initial])

  const save = async (next: FeedbackAnswer) => {
    setBusy(true); setErr(false)
    const ok = await onSave(clean(next)).catch(() => false)
    setBusy(false)
    if (!ok) return setErr(true)
    setSaved(clean(next)); setJustSaved(true)
  }
  const pickClass = (n: number) => {
    const next = { ...a, stars: n }
    setA(next); setJustSaved(false)
    if (!saved) void save(next)
  }
  const mark = (k: FeedbackAspect, side: 'good' | 'improve') => {
    setJustSaved(false)
    setA((x) => {
      const on = x[side].includes(k)
      return { ...x, good: x.good.filter((v) => v !== k).concat(side === 'good' && !on ? [k] : []), improve: x.improve.filter((v) => v !== k).concat(side === 'improve' && !on ? [k] : []) }
    })
  }
  const edit = (patch: Partial<FeedbackAnswer>) => { setJustSaved(false); setA((x) => ({ ...x, ...patch })) }
  const changed = !saved || !same(a, saved)

  return (
    <div className="fb">
      <section className="fb-step">
        <header><span className="fb-n" aria-hidden>01</span><span className="fb-kick">{t.classStep}</span></header>
        <h3>{t.classQ}</h3>
        <Stars value={a.stars} onPick={pickClass} label={t.classQ} of={t.of} disabled={busy && !saved} />
        {a.stars > 0 && (
          <textarea rows={2} maxLength={1000} dir="auto" placeholder={a.stars <= 2 ? t.classLow : t.classNote}
            value={a.comment ?? ''} onChange={(e) => edit({ comment: e.target.value })} />
        )}
      </section>

      {a.stars > 0 && (
        <section className="fb-step fb-enter">
          <header><span className="fb-n" aria-hidden>02</span><span className="fb-kick">{t.tutorStep}</span></header>
          <h3 dir="auto">{t.tutorQ(tutor)}</h3>
          <Stars value={a.tutor_stars ?? 0} onPick={(n) => edit({ tutor_stars: n })} label={t.tutorQ(tutor)} of={t.of} />

          <p className="fb-q">{t.aspectsQ}</p>
          <ul className="fb-aspects">
            {ASPECTS.map((k) => {
              const g = a.good.includes(k), b = a.improve.includes(k)
              return (
                <li key={k} className={g ? 'is-good' : b ? 'is-bad' : ''}>
                  <span>{t.aspect[k]}</span>
                  <div className="fb-thumbs" role="group" aria-label={t.aspect[k]}>
                    <button type="button" aria-pressed={g} className="g" onClick={() => mark(k, 'good')} title={t.good}><ThumbsUp size={16} aria-hidden /><span>{t.good}</span></button>
                    <button type="button" aria-pressed={b} className="b" onClick={() => mark(k, 'improve')} title={t.improve}><ThumbsDown size={16} aria-hidden /><span>{t.improve}</span></button>
                  </div>
                </li>
              )
            })}
          </ul>

          <p className="fb-q" dir="auto">{t.againQ(tutor)}</p>
          <div className="fb-seg" role="radiogroup" aria-label={t.againQ(tutor)}>
            {(['yes', 'maybe', 'no'] as const).map((v) => (
              <button key={v} type="button" role="radio" aria-checked={a.again === v} className={`${a.again === v ? 'on' : ''} ${v}`}
                onClick={() => edit({ again: a.again === v ? null : v })}>{t.again[v]}</button>
            ))}
          </div>

          <textarea rows={2} maxLength={1000} dir="auto" placeholder={(a.tutor_stars ?? 5) <= 2 || a.again === 'no' ? t.tutorLow : t.tutorNote}
            value={a.tutor_comment ?? ''} onChange={(e) => edit({ tutor_comment: e.target.value })} />
        </section>
      )}

      {a.stars > 0 && (
        <footer className="fb-foot">
          <small className="fb-privacy"><Lock size={13} aria-hidden /> {t.privacy}</small>
          <div className="fb-act">
            {changed
              ? <button type="button" className="ink-btn" disabled={busy} onClick={() => void save(a)}>{busy ? t.saving : saved?.tutor_stars != null ? t.update : t.send}</button>
              : <span className={`fb-done ${justSaved ? 'pop' : ''}`} role="status"><Check size={16} aria-hidden /> {t.saved}</span>}
            {err && <small className="fb-err" role="alert">{t.err}</small>}
          </div>
        </footer>
      )}
    </div>
  )
}
