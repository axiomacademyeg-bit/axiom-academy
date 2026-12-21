import { useEffect, useMemo, useState } from 'react'
import { BookOpen, Search } from 'lucide-react'
import { Link } from '../../lib/router'
import { useLang } from '../lang'
import { en } from './strings-en'
import type { Course, CourseCategory } from '../../lib/database.types'
import './courses.css'

type CatalogStrings = { readonly [K in keyof typeof en]: string }

const SUPA_URL = import.meta.env.VITE_SUPABASE_URL as string | undefined
const SUPA_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

const coverUrl = (path: string | null) =>
  path && SUPA_URL ? `${SUPA_URL}/storage/v1/object/public/course-covers/${path}` : null
const money = (n: number, lang: 'ar' | 'en') => new Intl.NumberFormat(lang === 'ar' ? 'ar-EG' : 'en-EG').format(n)

function isLaunchActive(c: Course): boolean {
  if (c.launch_price_egp == null || Number(c.launch_price_egp) >= Number(c.price_egp)) return false
  const now = Date.now()
  if (c.launch_price_starts_at && Date.parse(c.launch_price_starts_at) > now) return false
  if (c.launch_price_ends_at && Date.parse(c.launch_price_ends_at) < now) return false
  return true
}

function activePriceOf(c: Course): number {
  return isLaunchActive(c) ? Number(c.launch_price_egp) : Number(c.price_egp)
}

function readSeed(): { courses: Course[]; categories: CourseCategory[] } | null {
  try {
    const raw = document.getElementById('ax-course-seed')?.textContent
    if (!raw) return null
    const parsed = JSON.parse(raw) as { courses?: Course[]; categories?: CourseCategory[] }
    if (!Array.isArray(parsed.courses) || !parsed.courses.length) return null
    return { courses: parsed.courses, categories: Array.isArray(parsed.categories) ? parsed.categories : [] }
  } catch {
    return null
  }
}

export default function CourseCatalog() {
  const { lang, toggle } = useLang()
  const [arDict, setArDict] = useState<CatalogStrings | null>(null)
  const [seed] = useState(() => readSeed())
  const [courses, setCourses] = useState<Course[]>(() => seed?.courses ?? [])
  const [categories, setCategories] = useState<CourseCategory[]>(() => seed?.categories ?? [])
  const [banner, setBanner] = useState<{ active?: boolean; text_en?: string; text_ar?: string; href?: string } | null>(null)
  const [busy, setBusy] = useState(() => !seed?.courses?.length)
  const [failed, setFailed] = useState(false)
  const [version, retry] = useState(0)
  const [query, setQuery] = useState(() => new URLSearchParams(window.location.search).get('q') ?? '')
  const [categoryOverride, setCategory] = useState<string | null>(null)
  const [sort, setSort] = useState('popular')

  useEffect(() => {
    if (lang !== 'ar' || arDict) return
    let live = true
    void import('./strings-ar').then((m) => { if (live) setArDict(m.ar) })
    return () => { live = false }
  }, [lang, arDict])

  const t: CatalogStrings = lang === 'ar' && arDict ? arDict : en

  useEffect(() => {
    if (!SUPA_URL || !SUPA_KEY) return
    let live = true
    const headers = { apikey: SUPA_KEY, Authorization: `Bearer ${SUPA_KEY}` }
    const refresh = async () => {
      try {
        const [cRes, catRes, banRes] = await Promise.all([
          fetch(`${SUPA_URL}/rest/v1/courses?select=*&status=eq.published&order=published_at.desc`, { headers }),
          fetch(`${SUPA_URL}/rest/v1/course_categories?select=*&order=position`, { headers }),
          fetch(`${SUPA_URL}/rest/v1/rpc/public_course_banner`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: '{}' }),
        ])
        if (!live) return
        if (!cRes.ok || !catRes.ok) { if (!seed?.courses?.length) setFailed(true); setBusy(false); return }
        const [cData, catData] = await Promise.all([cRes.json() as Promise<Course[]>, catRes.json() as Promise<CourseCategory[]>])
        if (!live) return
        setCourses(cData)
        setCategories(catData)
        setFailed(false)
        setBusy(false)
        if (banRes.ok) {
          const b = await banRes.json().catch(() => null)
          if (live && b && typeof b === 'object') setBanner(b as { active?: boolean; text_en?: string; text_ar?: string; href?: string })
        }
      } catch {
        if (!live) return
        if (!seed?.courses?.length) setFailed(true)
        setBusy(false)
      }
    }
    void refresh()
    return () => { live = false }
  }, [version, seed])

  useEffect(() => {
    document.title = `${t.catalog} | Axiom Academy`
  }, [t.catalog])

  const category = useMemo(() => {
    if (categoryOverride !== null) return categoryOverride
    const catSlug = new URLSearchParams(window.location.search).get('category')
    return categories.find((c) => c.slug === catSlug)?.id ?? ''
  }, [categoryOverride, categories])

  const shown = useMemo(() => courses
    .filter((c) => (!category || c.category_id === category) && `${c.title} ${c.subtitle}`.toLowerCase().includes(query.toLowerCase()))
    .sort((a, b) => Number(b.featured) - Number(a.featured) || (
      sort === 'newest' ? Date.parse(b.published_at ?? '') - Date.parse(a.published_at ?? '')
      : sort === 'low' ? activePriceOf(a) - activePriceOf(b)
      : sort === 'high' ? activePriceOf(b) - activePriceOf(a)
      : b.students_count - a.students_count
    )), [courses, query, category, sort])

  const bannerText = banner?.active ? (lang === 'ar' ? banner.text_ar || banner.text_en : banner.text_en || banner.text_ar) : ''

  return (
    <div className="co-app" dir={lang === 'ar' ? 'rtl' : 'ltr'} lang={lang}>
      {bannerText && (
        <div className="co-banner" role="status">
          <Link href={banner?.href || '/courses'}>{bannerText}</Link>
        </div>
      )}
      <header className="co-top">
        <a href="/" className="co-brand">AXIOM<span>ACADEMY</span></a>
        <nav>
          <Link href="/courses">{t.catalog}</Link>
          <Link href="/dashboard/learning">{t.continue}</Link>
          <button type="button" onClick={toggle}>{t.languageSwitch}</button>
        </nav>
      </header>
      <main className="co-wrap">
        <section className="co-catalog-head">
          <p className="co-kicker">AXIOM / {t.catalog}</p>
          <h1>{t.learning}</h1>
          <p>{t.explore}</p>
        </section>
        {failed ? (
          <div className="co-state">
            <p>{t.error}</p>
            <button type="button" onClick={() => { setBusy(true); retry((n) => n + 1) }}>{t.retry}</button>
          </div>
        ) : (
          <>
            <div className="co-filters">
              <label><Search size={18} aria-hidden /><input aria-label={t.search} placeholder={t.search} value={query} onChange={(e) => setQuery(e.target.value)} /></label>
              <select aria-label={t.all} value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="">{t.all}</option>
                {categories.map((c) => <option key={c.id} value={c.id}>{lang === 'ar' ? c.name_ar : c.name_en}</option>)}
              </select>
              <select aria-label={t.popular} value={sort} onChange={(e) => setSort(e.target.value)}>
                <option value="popular">{t.popular}</option>
                <option value="newest">{t.newest}</option>
                <option value="low">{t.low}</option>
                <option value="high">{t.high}</option>
              </select>
            </div>
            {busy ? (
              <div className="co-state">{t.loading}</div>
            ) : shown.length ? (
              <div className="co-grid">
                {shown.map((c) => {
                  const p = activePriceOf(c)
                  const img = coverUrl(c.cover_path)
                  return (
                    <Link className="co-tile" href={`/courses/${c.slug}`} key={c.id}>
                      <div className="co-cover">
                        {img ? <img src={img} alt="" width="640" height="360" loading="lazy" /> : <BookOpen size={44} aria-hidden />}
                      </div>
                      <div className="co-tile-body">
                        <p className="co-kicker">{categories.find((x) => x.id === c.category_id)?.[lang === 'ar' ? 'name_ar' : 'name_en'] ?? t.catalog}</p>
                        <h2 dir="auto">{c.title}</h2>
                        <p>{c.subtitle}</p>
                        <p>{t.instructor}: {c.instructor_display_name}</p>
                        <div className="co-tile-foot">
                          <span>{p ? `${money(p, lang)} ${t.egp}` : t.free}</span>
                          <span>{c.rating_count ? `${c.rating_avg.toFixed(1)} / 5` : `${c.students_count} ${t.students}`}</span>
                        </div>
                      </div>
                    </Link>
                  )
                })}
              </div>
            ) : (
              <div className="co-state">{t.empty}</div>
            )}
          </>
        )}
      </main>
    </div>
  )
}
