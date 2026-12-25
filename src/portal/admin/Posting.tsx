import { useCallback, useEffect, useMemo, useState } from 'react'
import { ExternalLink as ExternalLinkIcon, RefreshCw } from 'lucide-react'
import { ExternalLink } from '../../lib/native'
import { supabase } from '../../lib/supabase'
import { useS } from './data'
import { Chips, Empty, PageHeader, Panel } from './ui'

type Platform = 'instagram' | 'facebook'
type Post = { platform: Platform; post_id: string; kind: string; caption: string | null; permalink: string | null; thumb_url: string | null; posted_at: string; likes: number | null; comments: number | null }
type Sync = { platform: Platform; tried_at: string; ok_at: string | null; error: string | null }
const PLATFORMS = ['instagram', 'facebook'] as const

const T = {
  en: {
    sub: 'What is live on Instagram and Facebook, by day (Cairo time)', refresh: 'Refresh', day: 'Day', posts: 'Posts', last: 'Last post', none: 'No posts in the last 30 days',
    ok: 'Connected', bad: 'Not updating', checking: 'Checking…', lastRead: 'Last successful read', never: 'never', noNumber: 'No reading yet', stale: 'Saved number, not current',
    days: 'Last 14 days', daysHint: 'Pick a day to see its posts', hours: 'By hour', list: 'Posts of the day', empty: 'No posts on this day', unknown: 'Posts cannot be read right now, so this day may be incomplete.',
    open: 'Open post', likes: 'Likes', comments: 'Comments', time: 'Time', failed: 'Could not load posting data. Try again.', avg: 'Daily average, last 7 full days', today: 'Today',
    openToday: "Show today's posts", kinds: { reel: 'Reel', image: 'Image', album: 'Album', video: 'Video', post: 'Post' } as Record<string, string>,
  },
  ar: {
    sub: 'اللي نزل فعلًا على إنستجرام وفيسبوك كل يوم (بتوقيت القاهرة)', refresh: 'تحديث', day: 'اليوم', posts: 'البوستات', last: 'آخر بوست', none: 'مفيش بوستات في آخر 30 يوم',
    ok: 'متصل', bad: 'مش بيتحدّث', checking: 'بنراجع…', lastRead: 'آخر قراءة ناجحة', never: 'مفيش', noNumber: 'لسه مفيش قراءة', stale: 'رقم محفوظ، مش محدّث',
    days: 'آخر 14 يوم', daysHint: 'اختار يوم تشوف بوستاته', hours: 'حسب الساعة', list: 'بوستات اليوم', empty: 'مفيش بوستات في اليوم ده', unknown: 'مش قادرين نقرا البوستات دلوقتي، فاليوم ده ممكن يكون ناقص.',
    open: 'افتح البوست', likes: 'لايكات', comments: 'كومنتات', time: 'الوقت', failed: 'البيانات ماتحمّلتش. جرّب تاني.', avg: 'المتوسط اليومي لآخر 7 أيام كاملة', today: 'النهارده',
    openToday: 'اعرض بوستات النهارده', kinds: { reel: 'ريل', image: 'صورة', album: 'ألبوم', video: 'فيديو', post: 'بوست' } as Record<string, string>,
  },
}
const NAMES = { en: { instagram: 'Instagram', facebook: 'Facebook' }, ar: { instagram: 'إنستجرام', facebook: 'فيسبوك' } }
const TZ = 'Africa/Cairo'
const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' })
const hourFmt = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' })
const dayKey = (d: string | number) => dayFmt.format(new Date(d))
/** Calendar arithmetic on the key itself, so clock changes never skip or repeat a day. */
const shift = (key: string, n: number) => new Date(Date.parse(`${key}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10)

export default function Posting() {
  const { s, lang } = useS()
  const t = T[lang === 'ar' ? 'ar' : 'en']
  const names = NAMES[lang === 'ar' ? 'ar' : 'en']
  const locale = lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB'
  const [posts, setPosts] = useState<Post[]>([])
  const [status, setStatus] = useState<Sync[]>([])
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(true)
  const [failed, setFailed] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const [picked, setPicked] = useState<string | null>(null)
  const [only, setOnly] = useState<Platform | 'all'>('all')

  const load = useCallback(async () => {
    const { data, error } = await supabase.functions.invoke<{ posts: Post[]; status: Sync[] }>('posting', { body: {} })
    setNow(Date.now())
    setFailed(!!error || !data)
    if (data && !error) { setPosts(data.posts); setStatus(data.status); setLoaded(true) }
    setBusy(false)
  }, [])
  useEffect(() => {
    const first = setTimeout(() => void load(), 0)
    const timer = setInterval(() => { if (!document.hidden) void load() }, 5 * 60_000)
    return () => { clearTimeout(first); clearInterval(timer) }
  }, [load])

  const today = dayKey(now)
  const day = picked ?? today
  const counts = useMemo(() => {
    const m = new Map<string, number>()
    for (const p of posts) { const k = `${p.platform}:${dayKey(p.posted_at)}`; m.set(k, (m.get(k) ?? 0) + 1) }
    return m
  }, [posts])
  const count = (p: Platform, d: string) => counts.get(`${p}:${d}`) ?? 0
  const shown: readonly Platform[] = only === 'all' ? PLATFORMS : [only]
  const days = Array.from({ length: 14 }, (_, i) => shift(today, i - 13))
  const max = Math.max(1, ...days.map((d) => shown.reduce((n, p) => n + count(p, d), 0)))
  const ofDay = posts.filter((p) => dayKey(p.posted_at) === day)
  const list = ofDay.filter((p) => only === 'all' || p.platform === only)
  const hours = Array.from({ length: 24 }, (_, h) => list.filter((p) => Number(hourFmt.format(new Date(p.posted_at))) === h).length)
  const hourMax = Math.max(1, ...hours)
  const at = (d: string) => new Date(d).toLocaleString(locale, { timeZone: TZ, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  const label = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(locale, { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' })
  /** A platform never read yet must not look like zero posts. */
  const unread = shown.some((p) => !status.find((x) => x.platform === p)?.ok_at)
  const num = (n: number) => (n || !unread ? n : '—')
  const broken = shown.some((p) => status.find((x) => x.platform === p)?.error)

  return (
    <>
      <PageHeader title={s.postingNav} subtitle={t.sub}
        actions={<button type="button" className="btn" disabled={busy} onClick={() => { setBusy(true); void load() }}><RefreshCw size={15} aria-hidden /> {busy ? t.checking : t.refresh}</button>} />
      {failed && <p className="post-alert" role="alert">{t.failed}</p>}
      {!loaded ? !failed && <Panel><Empty>{t.checking}</Empty></Panel> : (
        <>
          <div className="kpis two">
            {PLATFORMS.map((p) => {
              const st = status.find((x) => x.platform === p)
              const last = posts.find((x) => x.platform === p)
              const avg = Array.from({ length: 7 }, (_, i) => count(p, shift(today, -1 - i))).reduce((a, b) => a + b, 0) / 7
              return (
                <button key={p} type="button" className={`kpi kpi-btn ${only === p && day === today ? 'on' : ''}`} aria-pressed={only === p && day === today} title={t.openToday}
                  onClick={() => { const on = only === p && day === today; setOnly(on ? 'all' : p); setPicked(null); if (!on) setTimeout(() => document.getElementById('post-list')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 30) }}>
                  <span className="post-top"><span className="kpi-label">{names[p]} · {t.today}</span>
                    <span className={`pill pill-${st?.error ? 'red' : 'green'}`}><i />{st?.error ? t.bad : t.ok}</span></span>
                  <span className="kpi-value">{st?.ok_at ? count(p, today) : '—'}</span>
                  {st?.ok_at ? (
                    <>
                      {st.error && <span className="kpi-hint">{t.stale}</span>}
                      <span className="kpi-hint">{t.avg}: {avg.toLocaleString(locale, { maximumFractionDigits: 1 })}</span>
                      <span className="kpi-hint">{last ? `${t.last}: ${at(last.posted_at)}` : t.none}</span>
                    </>
                  ) : <span className="kpi-hint">{t.noNumber}</span>}
                  <span className="kpi-hint">{t.lastRead}: {st?.ok_at ? at(st.ok_at) : t.never}</span>
                  {st?.error && <span className="post-error" dir="ltr">Meta: {st.error}</span>}
                </button>
              )
            })}
          </div>

          <Chips value={only} options={PLATFORMS} counts={unread ? undefined : { instagram: ofDay.filter((p) => p.platform === 'instagram').length, facebook: ofDay.filter((p) => p.platform === 'facebook').length }} label={(p) => names[p]} onChange={setOnly} />

          <div className="grid-2 post-grid">
            <Panel title={t.days}>
              <p className="muted post-legend">{t.daysHint}{PLATFORMS.map((p) => <span key={p}><i className={`post-${p}`} />{names[p]}</span>)}</p>
              <div className="post-days">
                {days.map((d) => {
                  const n = shown.reduce((a, p) => a + count(p, d), 0)
                  return (
                    <button key={d} type="button" aria-pressed={d === day} onClick={() => setPicked(d === today ? null : d)}>
                      <span>{label(d)}</span>
                      <span className="post-track">{shown.map((p) => <i key={p} className={`post-${p}`} style={{ inlineSize: `${(count(p, d) / max) * 100}%` }} />)}</span>
                      <b>{num(n)}</b>
                    </button>
                  )
                })}
              </div>
            </Panel>
            <Panel title={`${t.hours} · ${label(day)}`}>
              {list.length === 0 ? <Empty>{unread ? t.noNumber : t.empty}</Empty> : <div className="post-hours" dir="ltr" role="img" aria-label={hours.map((n, h) => n ? `${h}:00 ${n}` : '').filter(Boolean).join(', ') || t.empty}>
                {hours.map((n, h) => <span key={h} title={`${h}:00 · ${n}`}><em>{n || ''}</em><i style={{ blockSize: `${(n / hourMax) * 100}px` }} /><small>{h % 3 === 0 ? h : ''}</small></span>)}
              </div>}
            </Panel>
          </div>

          <div id="post-list" className="tm-anchor"><Panel title={`${t.list} · ${label(day)} · ${num(list.length)}`}>
            {broken && <p className="post-alert">{t.unknown}</p>}
            {list.length === 0 ? (!broken && <Empty>{t.empty}</Empty>) : (
              <ul className="rows">
                {list.map((p) => (
                  <li key={`${p.platform}:${p.post_id}`}>
                    {p.thumb_url ? <img className="post-thumb" src={p.thumb_url} alt="" loading="lazy" referrerPolicy="no-referrer" onError={(e) => { e.currentTarget.style.visibility = 'hidden' }} /> : <span className="post-thumb" />}
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <b className="truncate" dir="auto">{p.caption?.split('\n')[0] || t.kinds[p.kind] || p.kind}</b>
                      <small>{names[p.platform]} · {t.kinds[p.kind] ?? p.kind} · {new Date(p.posted_at).toLocaleTimeString(locale, { timeZone: TZ, hour: '2-digit', minute: '2-digit' })}</small>
                      <small>{t.likes} {p.likes ?? '—'} · {t.comments} {p.comments ?? '—'}</small>
                    </div>
                    {p.permalink && <ExternalLink className="btn sm" href={p.permalink} aria-label={t.open} title={t.open}><ExternalLinkIcon size={14} aria-hidden /></ExternalLink>}
                  </li>
                ))}
              </ul>
            )}
          </Panel></div>
        </>
      )}
    </>
  )
}
