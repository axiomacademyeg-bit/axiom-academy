import { useEffect, useMemo, useState, type ChangeEvent } from 'react'
import { ArrowLeft, ArrowRight, BookOpen, Check, Copy, Flag, Play, Search, Share2, Video, X } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { ExternalLink } from '../../lib/native'
import { Link, navigate, usePath } from '../../lib/router'
import { useAuth } from '../../lib/auth'
import { useI18n } from '../i18n'
import type { Course, CourseCategory, CourseOrder, CourseReview, CourseSection, Lecture } from '../../lib/database.types'
import { courseStrings } from './strings'
import './courses.css'

const cover = (path: string | null) => path ? supabase.storage.from('course-covers').getPublicUrl(path).data.publicUrl : null
const money = (n: number, lang: 'ar' | 'en') => new Intl.NumberFormat(lang === 'ar' ? 'ar-EG' : 'en-EG').format(n)
const media = 'https://media.axiomacademyeg.com'

function getSessionKey(): string {
  try {
    let k = sessionStorage.getItem('ax_course_sid')
    if (!k) { k = crypto.randomUUID(); sessionStorage.setItem('ax_course_sid', k) }
    return k
  } catch { return '' }
}

function logCourseEvent(courseId: string, event_name: 'course_view' | 'preview_play', extra?: { lecture_id?: string; ref?: string }) {
  void supabase.functions.invoke('course-events', {
    body: { course_id: courseId, event_name, session_key: getSessionKey(), ...extra },
  }).catch(() => {})
}

function trackFbq(name: string, params?: Record<string, unknown>) {
  const fbq = (window as { fbq?: (...args: unknown[]) => void }).fbq
  if (typeof fbq === 'function') fbq('track', name, params)
}

function isLaunchActive(c: Course, nowMs = Date.now()): boolean {
  if (c.launch_price_egp == null || Number(c.launch_price_egp) >= Number(c.price_egp)) return false
  if (c.launch_price_starts_at && Date.parse(c.launch_price_starts_at) > nowMs) return false
  if (c.launch_price_ends_at && Date.parse(c.launch_price_ends_at) < nowMs) return false
  return true
}

function activePriceOf(c: Course): number {
  return isLaunchActive(c) ? Number(c.launch_price_egp) : Number(c.price_egp)
}

function Preview({ courseId, lectureId, label, forceOpen }: { courseId: string; lectureId: string; label: string; forceOpen?: number }) {
  const [src, setSrc] = useState<string | null>(null)
  const [error, setError] = useState(false)
  const [open, setOpen] = useState(false)
  const isOpen = open || Boolean(forceOpen && forceOpen > 0)
  useEffect(() => {
    if (!isOpen) return
    let live = true
    logCourseEvent(courseId, 'preview_play', { lecture_id: lectureId })
    const fetchToken = async () => {
      const { data: { session } } = await supabase.auth.getSession()
      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      if (session?.access_token) headers.Authorization = `Bearer ${session.access_token}`
      const result = await fetch(`${media}/course-token`, { method: 'POST', headers, body: JSON.stringify({ lecture_id: lectureId }) })
      if (!result.ok) throw new Error('preview_failed')
      const body = await result.json() as { url: string }
      if (live) { setError(false); setSrc(body.url) }
    }
    void fetchToken().catch(() => { if (live) setError(true) })
    const timer = setInterval(() => { void fetchToken().catch(() => {}) }, 8 * 60_000)
    return () => { live = false; clearInterval(timer) }
  }, [courseId, lectureId, isOpen])
  return (
    <div className="co-preview">
      {isOpen ? src ? (
        <video src={src} controls controlsList="nodownload" disablePictureInPicture onContextMenu={(e) => e.preventDefault()} aria-label={label} />
      ) : (
        <p>{error ? label : '...'}</p>
      ) : (
        <button type="button" onClick={() => setOpen(true)} aria-label={label}>
          <Play size={34} aria-hidden />
          <span>{label}</span>
        </button>
      )}
      <div className="ax-wm">AXIOM</div>
    </div>
  )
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

export default function CoursesApp() {
  const rawPath = usePath()
  const path = rawPath.replace(/\/+$/, '') || '/'
  const slug = path.match(/^\/courses\/([a-z0-9-]+)$/)?.[1]
  const { lang, toggle } = useI18n()
  const t = courseStrings[lang]
  const [seed] = useState(() => readSeed())
  const [courses, setCourses] = useState<Course[]>(() => seed?.courses ?? [])
  const [categories, setCategories] = useState<CourseCategory[]>(() => seed?.categories ?? [])
  const [banner, setBanner] = useState<{ active?: boolean; text_en?: string; text_ar?: string; href?: string } | null>(null)
  const [busy, setBusy] = useState(() => !seed?.courses?.length)
  const [failed, setFailed] = useState(false)
  const [version, retry] = useState(0)

  useEffect(() => {
    const ref = new URLSearchParams(window.location.search).get('ref')
    if (ref && /^[A-Za-z0-9_-]{3,32}$/.test(ref)) {
      try { sessionStorage.setItem('ax_course_ref', ref.toUpperCase()) } catch { /* ignore */ }
    }
  }, [rawPath])

  useEffect(() => {
    let live = true
    Promise.all([
      supabase.from('courses').select('*').eq('status', 'published').order('published_at', { ascending: false }),
      supabase.from('course_categories').select('*').order('position'),
      supabase.rpc('public_course_banner'),
    ]).then(([a, b, ban]) => {
      if (!live) return
      setBusy(false)
      setFailed(Boolean(a.error || b.error))
      setCourses((a.data ?? []) as Course[])
      setCategories((b.data ?? []) as CourseCategory[])
      if (ban.data && typeof ban.data === 'object') setBanner(ban.data as { active?: boolean; text_en?: string; text_ar?: string; href?: string })
    })
    return () => { live = false }
  }, [version])

  useEffect(() => {
    const course = slug ? courses.find((c) => c.slug === slug) : null
    const origin = 'https://axiomacademyeg.com'
    const url = course ? `${origin}/courses/${course.slug}` : `${origin}/courses`
    const price = course ? activePriceOf(course) : 0
    const priceLabel = course ? (price > 0 ? `${price} EGP` : 'Free') : ''
    const title = course ? `${course.title} | ${priceLabel} | Axiom Academy` : `${t.catalog} | Axiom Academy`
    const description = course?.subtitle || t.explore
    const imagePath = course?.og_cover_path || course?.cover_path || null
    const image = imagePath ? supabase.storage.from('course-covers').getPublicUrl(imagePath).data.publicUrl : `${origin}/images/og-cover.png`
    document.title = title
    const setMeta = (selector: string, attrs: Record<string, string>, content: string) => {
      let el = document.querySelector<HTMLMetaElement>(selector)
      if (!el) { el = document.createElement('meta'); for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v); document.head.append(el) }
      el.content = content
    }
    const setLink = (selector: string, attrs: Record<string, string>, href: string) => {
      let el = document.querySelector<HTMLLinkElement>(selector)
      if (!el) { el = document.createElement('link'); for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v); document.head.append(el) }
      el.href = href
    }
    setMeta('meta[name="robots"]', { name: 'robots' }, 'index, follow')
    setMeta('meta[name="description"]', { name: 'description' }, description)
    setLink('link[rel="canonical"]', { rel: 'canonical' }, url)
    setLink('link[rel="alternate"][hreflang="en"]', { rel: 'alternate', hreflang: 'en' }, url)
    setLink('link[rel="alternate"][hreflang="ar"]', { rel: 'alternate', hreflang: 'ar' }, url)
    setMeta('meta[property="og:title"]', { property: 'og:title' }, title)
    setMeta('meta[property="og:description"]', { property: 'og:description' }, description)
    setMeta('meta[property="og:url"]', { property: 'og:url' }, url)
    setMeta('meta[property="og:image"]', { property: 'og:image' }, image)
    setMeta('meta[name="twitter:card"]', { name: 'twitter:card' }, 'summary_large_image')
    setMeta('meta[name="twitter:title"]', { name: 'twitter:title' }, title)
    setMeta('meta[name="twitter:description"]', { name: 'twitter:description' }, description)
    setMeta('meta[name="twitter:image"]', { name: 'twitter:image' }, image)
    const ldId = 'co-jsonld'
    let ld = document.getElementById(ldId) as HTMLScriptElement | null
    if (!ld) { ld = document.createElement('script'); ld.id = ldId; ld.type = 'application/ld+json'; document.head.append(ld) }
    const schema = course ? [
      {
        '@context': 'https://schema.org', '@type': 'Course', name: course.title, description, url, inLanguage: course.language, image,
        provider: { '@type': 'Organization', name: 'Axiom Academy', sameAs: origin },
        instructor: { '@type': 'Person', name: course.instructor_display_name || 'Axiom instructor' },
        offers: { '@type': 'Offer', price, priceCurrency: 'EGP', availability: 'https://schema.org/InStock', url },
      },
      {
        '@context': 'https://schema.org', '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Axiom Academy', item: `${origin}/` },
          { '@type': 'ListItem', position: 2, name: 'Courses', item: `${origin}/courses` },
          { '@type': 'ListItem', position: 3, name: course.title, item: url },
        ],
      },
    ] : {
      '@context': 'https://schema.org', '@type': 'CollectionPage', name: title, description, url,
    }
    ld.textContent = JSON.stringify(schema)
  }, [slug, courses, t])

  const bannerText = banner?.active ? (lang === 'ar' ? banner.text_ar || banner.text_en : banner.text_en || banner.text_ar) : ''

  return (
    <div className="co-app" dir={lang === 'ar' ? 'rtl' : 'ltr'} lang={lang}>
      {bannerText && (
        <div className="co-banner" role="status">
          <Link href={banner?.href || '/courses'}>{bannerText}</Link>
        </div>
      )}
      <header className="co-top">
        <Link href="/" className="co-brand">AXIOM<span>ACADEMY</span></Link>
        <nav>
          <Link href="/courses">{t.catalog}</Link>
          <Link href="/dashboard/learning">{t.continue}</Link>
          <button type="button" onClick={toggle}>{t.languageSwitch}</button>
        </nav>
      </header>
      {failed ? (
        <main className="co-wrap co-state">
          <p>{t.error}</p>
          <button type="button" onClick={() => { setBusy(true); retry((n) => n + 1) }}>{t.retry}</button>
        </main>
      ) : slug ? (
        busy ? <main className="co-wrap co-state">{t.loading}</main> : <CourseDetail course={courses.find((c) => c.slug === slug) ?? null} categories={categories} />
      ) : (
        <Catalog courses={courses} categories={categories} loading={busy} />
      )}
    </div>
  )
}

function Catalog({ courses, categories, loading }: { courses: Course[]; categories: CourseCategory[]; loading: boolean }) {
  const { lang } = useI18n(); const t = courseStrings[lang]
  const [query, setQuery] = useState(() => new URLSearchParams(window.location.search).get('q') ?? '')
  const [categoryOverride, setCategory] = useState<string | null>(null)
  const [sort, setSort] = useState('popular')
  const category = useMemo(() => {
    if (categoryOverride !== null) return categoryOverride
    const slug = new URLSearchParams(window.location.search).get('category')
    return categories.find((c) => c.slug === slug)?.id ?? ''
  }, [categoryOverride, categories])
  const shown = useMemo(() => courses
    .filter((c) => (!category || c.category_id === category) && `${c.title} ${c.subtitle}`.toLowerCase().includes(query.toLowerCase()))
    .sort((a, b) => Number(b.featured) - Number(a.featured) || (
      sort === 'newest' ? Date.parse(b.published_at ?? '') - Date.parse(a.published_at ?? '')
      : sort === 'low' ? activePriceOf(a) - activePriceOf(b)
      : sort === 'high' ? activePriceOf(b) - activePriceOf(a)
      : b.students_count - a.students_count
    )), [courses, query, category, sort])
  return (
    <main className="co-wrap">
      <section className="co-catalog-head">
        <p className="co-kicker">AXIOM / {t.catalog}</p>
        <h1>{t.learning}</h1>
        <p>{t.explore}</p>
      </section>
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
      {loading ? (
        <div className="co-state">{t.loading}</div>
      ) : shown.length ? (
        <div className="co-grid">
          {shown.map((c) => {
            const p = activePriceOf(c)
            return (
              <Link className="co-tile" href={`/courses/${c.slug}`} key={c.id}>
                <div className="co-cover">{cover(c.cover_path) ? <img src={cover(c.cover_path)!} alt="" width="640" height="360" loading="lazy" /> : <BookOpen size={40} aria-hidden />}</div>
                <div className="co-tile-body">
                  <p className="co-kicker">{categories.find((x) => x.id === c.category_id)?.[lang === 'ar' ? 'name_ar' : 'name_en'] ?? t.catalog}</p>
                  <h2>{c.title}</h2>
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
    </main>
  )
}

function CourseDetail({ course, categories }: { course: Course | null; categories: CourseCategory[] }) {
  const { lang } = useI18n(); const t = courseStrings[lang]; const { session } = useAuth()
  const [sections, setSections] = useState<CourseSection[]>([]); const [lectures, setLectures] = useState<Lecture[]>([])
  const [order, setOrder] = useState<CourseOrder | null>(null); const [enrolled, setEnrolled] = useState(false)
  const [coupon, setCoupon] = useState(''); const [payInfo, setPayInfo] = useState<{ vodafone_cash: string; instapay: string } | null>(null)
  const [method, setMethod] = useState<'vodafone_cash' | 'instapay'>('vodafone_cash'); const [busy, setBusy] = useState(false); const [message, setMessage] = useState('')
  const [copied, setCopied] = useState(false); const [previewTrigger, setPreviewTrigger] = useState(0)
  const [previewModal, setPreviewModal] = useState<{ title: string; type: 'text' | 'pdf'; body?: string; url?: string } | null>(null)
  const [reviews, setReviews] = useState<CourseReview[]>([])
  const [refundPolicy, setRefundPolicy] = useState<{ en?: string; ar?: string } | null>(null)

  useEffect(() => {
    if (!course) return
    let live = true
    const ref = (() => { try { return sessionStorage.getItem('ax_course_ref') ?? undefined } catch { return undefined } })()
    logCourseEvent(course.id, 'course_view', ref ? { ref } : undefined)
    trackFbq('ViewContent', { content_name: course.title, content_ids: [course.id], content_type: 'product', value: activePriceOf(course), currency: 'EGP' })
    Promise.all([
      supabase.from('course_sections').select('*').eq('course_id', course.id).order('position'),
      supabase.from('lectures').select('id,section_id,course_id,title,type,position,duration_seconds,is_preview,created_at,updated_at').eq('course_id', course.id).order('position'),
      supabase.from('course_reviews').select('id,course_id,student_first_name,rating,comment,created_at').eq('course_id', course.id).order('created_at', { ascending: false }).limit(20),
      supabase.rpc('public_course_refund_policy'),
    ]).then(([a, b, r, p]) => {
      if (!live) return
      setSections((a.data ?? []) as CourseSection[])
      setLectures((b.data ?? []) as Lecture[])
      setReviews((r.data ?? []) as CourseReview[])
      if (p.data && typeof p.data === 'object') setRefundPolicy(p.data as { en?: string; ar?: string })
    })
    return () => { live = false }
  }, [course])

  useEffect(() => {
    if (!course || !session) return
    let live = true
    Promise.all([
      supabase.from('course_orders').select('*').eq('course_id', course.id).eq('student_id', session.user.id).order('created_at', { ascending: false }).limit(1),
      supabase.from('enrollments').select('id').eq('course_id', course.id).eq('student_id', session.user.id).limit(1),
    ]).then(([a, b]) => { if (live) { setOrder((a.data?.[0] ?? null) as CourseOrder | null); setEnrolled(Boolean(b.data?.length)) } })
    return () => { live = false }
  }, [course, session])

  if (!course) return <main className="co-wrap co-state">{t.empty}</main>

  const category = categories.find((c) => c.id === course.category_id)
  const preview = lectures.find((l) => l.id === course.trailer_lecture_id) ?? lectures.find((l) => l.is_preview && l.type === 'video')
  const duration = lectures.reduce((n, l) => n + l.duration_seconds, 0)
  const launch = isLaunchActive(course)
  const currentPrice = activePriceOf(course)
  const strikePrice = launch ? course.price_egp : course.compare_at_price_egp
  const shareUrl = `https://axiomacademyeg.com/courses/${course.slug}`
  const shareText = lang === 'ar'
    ? `شوف كورس ${course.title} على أكسيوم أكاديمي (${currentPrice > 0 ? `${money(currentPrice, 'ar')} جنيه` : 'مجاني'}): ${shareUrl}`
    : `Check out ${course.title} on Axiom Academy (${currentPrice > 0 ? `${money(currentPrice, 'en')} EGP` : 'Free'}): ${shareUrl}`

  const copyShare = async () => {
    try { await navigator.clipboard.writeText(shareUrl); setCopied(true); setTimeout(() => setCopied(false), 2000) }
    catch { setMessage(shareUrl) }
  }

  const reportReview = async (reviewId: string) => {
    if (!session) { navigate(`/login?next=${encodeURIComponent(`/courses/${course.slug}`)}`); return }
    const { error } = await supabase.functions.invoke('course-community', { body: { action: 'report_review', review_id: reviewId, reason: 'Reported from course page' } })
    setMessage(error ? t.error : lang === 'ar' ? 'اتبلّغ عنه للمراجعة.' : 'Reported for review.')
  }

  const liveTutorUrl = `/dashboard/book?topic=${encodeURIComponent(course.title)}`
  const askLiveHref = session ? liveTutorUrl : `/login?next=${encodeURIComponent(liveTutorUrl)}`
  const policyText = lang === 'ar' ? refundPolicy?.ar : refundPolicy?.en

  const openLecturePreview = async (l: Lecture) => {
    if (l.type === 'video') {
      setPreviewTrigger((n) => n + 1)
      document.getElementById('buy')?.scrollIntoView({ behavior: 'smooth' })
      return
    }
    logCourseEvent(course.id, 'preview_play', { lecture_id: l.id })
    const { data, error } = await supabase.functions.invoke<{ type: 'text' | 'pdf'; body?: string; url?: string }>('course-content', { body: { lecture_id: l.id } })
    if (!error && data) setPreviewModal({ title: l.title, ...data })
  }

  const checkout = async () => {
    if (!session) { navigate(`/login?next=${encodeURIComponent(`/courses/${course.slug}`)}`); return }
    setBusy(true); setMessage('')
    const ref_code = (() => { try { return sessionStorage.getItem('ax_course_ref') ?? undefined } catch { return undefined } })()
    trackFbq('InitiateCheckout', { content_ids: [course.id], value: currentPrice, currency: 'EGP' })
    const { data, error } = await supabase.functions.invoke<{ order_id: string; amount_egp: number; status: string; payment: { vodafone_cash: string; instapay: string } | null }>('course-checkout', {
      body: { course_id: course.id, coupon_code: coupon, ref_code },
    })
    setBusy(false)
    if (error || !data) { setMessage(t.invalidCoupon); return }
    if (data.status === 'paid') {
      trackFbq('Purchase', { content_ids: [course.id], value: data.amount_egp, currency: 'EGP' })
      setEnrolled(true); return
    }
    setOrder({ id: data.order_id, amount_egp: data.amount_egp, status: 'pending' } as CourseOrder)
    setPayInfo(data.payment)
  }

  const upload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file || !session || !order) return
    if (!['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(file.type) || file.size > 10 * 1024 * 1024) { setMessage(t.error); return }
    setBusy(true); setMessage('')
    const path = `${session.user.id}/${order.id}/${crypto.randomUUID()}-${file.name.replace(/[^\w.-]/g, '_')}`
    const sent = await supabase.storage.from('course-receipts').upload(path, file, { contentType: file.type })
    if (sent.error) { setMessage(t.error); setBusy(false); return }
    const { error } = await supabase.functions.invoke('course-receipt', { body: { order_id: order.id, receipt_path: path, payment_method: method } })
    setBusy(false)
    setMessage(error ? t.error : t.success)
    if (!error) setOrder({ ...order, status: 'awaiting_receipt' })
  }

  return (
    <main className="co-wrap">
      <Link className="co-back" href="/courses">{lang === 'ar' ? <ArrowRight size={16} /> : <ArrowLeft size={16} />}{t.back}</Link>
      <div className="co-detail">
        <div>
          <p className="co-kicker">{category?.[lang === 'ar' ? 'name_ar' : 'name_en'] ?? t.catalog}</p>
          <h1 dir="auto">{course.title}</h1>
          <p className="co-lead">{course.subtitle}</p>
          <div className="co-facts">
            <span>{course.students_count} {t.students}</span>
            <span>{course.language.toUpperCase()}</span>
            <span>{course.level}</span>
            <span>{t.instructor}: {course.instructor_display_name}</span>
            {course.rating_count > 0 && <span>{course.rating_avg.toFixed(1)} / 5 ({course.rating_count})</span>}
          </div>
          <div className="co-share">
            {preview && <button type="button" className="co-share-primary" onClick={() => void openLecturePreview(preview)}><Play size={16} aria-hidden />{t.watchPreview}</button>}
            <Link href={askLiveHref}><Video size={16} aria-hidden />{t.askLive}</Link>
            <button type="button" onClick={() => void copyShare()}><Copy size={16} aria-hidden />{copied ? t.shareCopied : t.shareCopy}</button>
            <ExternalLink href={`https://wa.me/?text=${encodeURIComponent(shareText)}`}><Share2 size={16} aria-hidden />{t.shareWhatsApp}</ExternalLink>
          </div>
          <div className="co-mobile-preview">{preview ? <Preview courseId={course.id} lectureId={preview.id} label={t.watchPreview} forceOpen={previewTrigger} /> : <div className="co-preview co-placeholder">{t.noPreview}</div>}</div>
          <section><h2>{t.learn}</h2><ul className="co-points">{course.learning_points.map((x) => <li key={x}><Check size={16} aria-hidden />{x}</li>)}</ul></section>
          <section>
            <h2>{t.curriculum}</h2>
            <p>{lectures.length} {t.lessons} · {Math.round(duration / 60)} {t.minutes}</p>
            <div className="co-outline">
              {sections.map((s) => (
                <details key={s.id} open>
                  <summary>{s.title}</summary>
                  {lectures.filter((l) => l.section_id === s.id).map((l) => (
                    <div key={l.id} className="co-lesson">
                      <span>{l.title}</span>
                      <div className="co-lesson-meta">
                        <small>{t[l.type]}</small>
                        {l.is_preview && <button type="button" className="co-preview-badge" onClick={() => void openLecturePreview(l)}>{t.preview}</button>}
                      </div>
                    </div>
                  ))}
                </details>
              ))}
            </div>
          </section>
          <section><h2>{t.requirements}</h2><ul>{course.requirements.map((x) => <li key={x}>{x}</li>)}</ul></section>
          <section><h2>{t.description}</h2><p className="co-description">{course.description}</p></section>
          <section>
            <h2>{t.reviews}{course.rating_count > 0 ? ` (${course.rating_avg.toFixed(1)} / 5)` : ''}</h2>
            {reviews.length === 0 ? <p>{t.noReviews}</p> : (
              <div className="co-review-list">
                {reviews.map((r) => (
                  <article key={r.id} className="co-review-item">
                    <header>
                      <b>{r.student_first_name}</b>
                      <span>{r.rating} / 5</span>
                      <button type="button" onClick={() => void reportReview(r.id)} aria-label={lang === 'ar' ? 'إبلاغ' : 'Report'}><Flag size={14} aria-hidden /></button>
                    </header>
                    {r.comment && <p>{r.comment}</p>}
                  </article>
                ))}
              </div>
            )}
          </section>
          {policyText && <section><h2>{t.refundPolicy}</h2><p>{policyText}</p></section>}
        </div>

        <aside id="buy" className="co-buy">
          {preview ? <Preview courseId={course.id} lectureId={preview.id} label={t.watchPreview} forceOpen={previewTrigger} /> : <div className="co-preview co-placeholder">{t.noPreview}</div>}
          <div className="co-buy-inner">
            <div className="co-price">
              {currentPrice ? `${money(currentPrice, lang)} ${t.egp}` : t.free}
              {strikePrice && strikePrice > currentPrice ? <del>{money(strikePrice, lang)} {t.egp}</del> : null}
            </div>
            {launch && course.launch_price_ends_at && (
              <p className="co-launch-note">{t.launchPrice} {new Date(course.launch_price_ends_at).toLocaleDateString(lang === 'ar' ? 'ar-EG' : 'en-GB')}</p>
            )}
            {enrolled ? (
              <Link href={`/dashboard/learning/${course.slug}`} className="co-button">{t.access}</Link>
            ) : order?.status === 'awaiting_receipt' ? (
              <p role="status">{t.pending}</p>
            ) : (
              <>
                <label className="co-coupon">{t.coupon}<input value={coupon} onChange={(e) => setCoupon(e.target.value)} /></label>
                <button type="button" className="co-button" disabled={busy} onClick={() => void checkout()}>{busy ? t.loading : session ? t.buy : t.needLogin}</button>
                {order && (
                  <div className="co-payment">
                    <h3>{t.pay}</h3>
                    <p>{t.amount}: {money(order.amount_egp, lang)} {t.egp}</p>
                    <label>{t.chooseMethod}
                      <select value={method} onChange={(e) => setMethod(e.target.value as 'vodafone_cash' | 'instapay')}>
                        <option value="vodafone_cash">Vodafone Cash</option>
                        <option value="instapay">InstaPay</option>
                      </select>
                    </label>
                    <p dir="ltr">{method === 'vodafone_cash' ? payInfo?.vodafone_cash : payInfo?.instapay}</p>
                    <label className="co-upload">{busy ? t.upload : t.receipt}<input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(e) => void upload(e)} disabled={busy} /></label>
                  </div>
                )}
              </>
            )}
            {message && <p role="status">{message}</p>}
            <small>{currentPrice === 0 ? t.freeAccess : t.noGuarantee}</small>
          </div>
        </aside>
      </div>
      {!enrolled && <div className="co-mobile-buy"><strong>{currentPrice ? `${money(currentPrice, lang)} ${t.egp}` : t.free}</strong><a href="#buy">{t.buy}</a></div>}
      {previewModal && (
        <div className="co-modal-scrim" role="dialog" aria-modal="true" aria-label={previewModal.title}>
          <div className="co-modal">
            <div className="co-modal-head"><h2>{previewModal.title}</h2><button type="button" aria-label={t.close} onClick={() => setPreviewModal(null)}><X size={20} /></button></div>
            {previewModal.type === 'pdf' && previewModal.url ? (
              <iframe title={previewModal.title} src={previewModal.url} style={{ width: '100%', height: '65vh', border: 0 }} />
            ) : (
              <article className="co-description">{previewModal.body}</article>
            )}
          </div>
        </div>
      )}
    </main>
  )
}
