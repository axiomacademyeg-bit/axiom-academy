import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../../lib/supabase'
import { ExternalLink, openFile } from '../../lib/native'
import type { Course, CourseCategory, CourseOrder, CourseReview, Coupon, Enrollment } from '../../lib/database.types'
import { useS } from './data'
import './courses-admin.css'

const text = {
  en: {
    title: 'Courses', review: 'Review', all: 'All courses', orders: 'Orders', categories: 'Categories', coupons: 'Coupons',
    enrollments: 'Enrollments', funnel: 'Funnel', marketing: 'Marketing', reviews: 'Reviews',
    hide: 'Hide', unhide: 'Show', reported: 'Reported', hiddenLabel: 'Hidden',
    refundPolicyTitle: 'Refund policy (shown to students)', policyEn: 'English policy', policyAr: 'Arabic policy',
    empty: 'Nothing here yet.', load: 'Loading...', error: 'Could not load courses.', retry: 'Retry',
    approve: 'Approve', reject: 'Reject', archive: 'Archive', unarchive: 'Publish again',
    feature: 'Feature course', unfeature: 'Remove featured', note: 'Reason or note', amount: 'Amount',
    receipt: 'View receipt', student: 'Student', status: 'Status', price: 'Price (EGP)', launchPrice: 'Launch price (EGP)',
    launchEnds: 'Launch ends', share: 'Instructor share %', save: 'Save', add: 'Add',
    nameEn: 'English name', nameAr: 'Arabic name', slug: 'Slug', code: 'Code',
    percent: 'Percent off', fixed: 'EGP off', max: 'Max uses', expires: 'Expires', allCourses: 'All courses (global)',
    activate: 'Activate', deactivate: 'Deactivate', active: 'Active', inactive: 'Inactive', revenue: 'Revenue',
    grant: 'Grant access', revoke: 'Revoke', studentId: 'Student ID', course: 'Course',
    refund: 'Mark refunded and revoke', published: 'Published', pending: 'Needs review', refreshed: 'Updated.', invalid: 'Check the entered values.',
    views: 'Views', previews: 'Previews', checkouts: 'Checkouts', receipts: 'Receipts', paid: 'Paid',
    bannerTitle: 'Site-wide banner', bannerEn: 'English text', bannerAr: 'Arabic text', bannerHref: 'Link path', bannerOn: 'Banner active',
    recapTitle: 'Post-session recap course link (OFF by default)', recapOn: 'Append course link to session notes recap', recapUrl: 'Course URL',
    abandonedTitle: 'Abandoned checkouts (WhatsApp link only, sends nothing)', openWa: 'Open WhatsApp',
    broadcastTitle: 'Prepare broadcast (CSV export only, sends nothing)', prepareCsv: 'Prepare CSV', downloadCsv: 'Download CSV',
    recipients: 'Eligible opted-in students', messageAr: 'Suggested Arabic message', messageEn: 'Suggested English message',
    referral: 'Referral',
  },
  ar: {
    title: 'الكورسات', review: 'المراجعة', all: 'كل الكورسات', orders: 'الطلبات', categories: 'التصنيفات', coupons: 'الكوبونات',
    enrollments: 'الاشتراكات', funnel: 'التحويل', marketing: 'التسويق', reviews: 'التقييمات',
    hide: 'إخفاء', unhide: 'إظهار', reported: 'مبلّغ عنه', hiddenLabel: 'مخفي',
    refundPolicyTitle: 'سياسة الاسترداد (تظهر للطلاب)', policyEn: 'السياسة بالإنجليزي', policyAr: 'السياسة بالعربي',
    empty: 'مفيش حاجة هنا دلوقتي.', load: 'بنحمّل...', error: 'الكورسات مش ظاهرة دلوقتي.', retry: 'حاول تاني',
    approve: 'وافق', reject: 'ارفض', archive: 'أرشف', unarchive: 'انشر تاني',
    feature: 'ميّز الكورس', unfeature: 'إلغاء التمييز', note: 'سبب الرفض أو ملاحظة', amount: 'المبلغ',
    receipt: 'شوف الإيصال', student: 'الطالب', status: 'الحالة', price: 'السعر بالجنيه', launchPrice: 'سعر الإطلاق',
    launchEnds: 'نهاية سعر الإطلاق', share: 'نسبة المدرّس %', save: 'احفظ', add: 'أضف',
    nameEn: 'الاسم بالإنجليزي', nameAr: 'الاسم بالعربي', slug: 'الرابط المختصر', code: 'الكود',
    percent: 'خصم %', fixed: 'خصم جنيه', max: 'أقصى عدد استخدام', expires: 'تنتهي', allCourses: 'كل الكورسات (عام)',
    activate: 'فعّل', deactivate: 'وقّف', active: 'مفعّل', inactive: 'موقوف', revenue: 'الإيراد',
    grant: 'افتح الوصول', revoke: 'اسحب الوصول', studentId: 'معرّف الطالب', course: 'الكورس',
    refund: 'سجّل الاسترداد واسحب الوصول', published: 'منشور', pending: 'محتاج مراجعة', refreshed: 'اتحدّث.', invalid: 'راجع البيانات.',
    views: 'المشاهدات', previews: 'المعاينات', checkouts: 'بدء الدفع', receipts: 'إيصالات', paid: 'مدفوعة',
    bannerTitle: 'شريط أعلى الموقع', bannerEn: 'النص بالإنجليزي', bannerAr: 'النص بالعربي', bannerHref: 'المسار', bannerOn: 'تفعيل الشريط',
    recapTitle: 'رابط كورس في ملخص الحصة (مقفول افتراضيًا)', recapOn: 'إضافة رابط كورس لملخص ما بعد الحصة', recapUrl: 'رابط الكورس',
    abandonedTitle: 'طلبات غير مكتملة (رابط واتساب فقط، لا يرسل شيئًا)', openWa: 'افتح واتساب',
    broadcastTitle: 'تجهيز رسالة لكورس (تصدير CSV فقط، لا يرسل شيئًا)', prepareCsv: 'جهّز CSV', downloadCsv: 'حمّل CSV',
    recipients: 'عدد الطلاب المؤهلين', messageAr: 'الرسالة المقترحة بالعربي', messageEn: 'الرسالة المقترحة بالإنجليزي',
    referral: 'إحالة',
  },
} as const

type Tab = 'review' | 'all' | 'orders' | 'categories' | 'coupons' | 'enrollments' | 'reviews' | 'funnel' | 'marketing'
type AbandonedRow = { order_id: string; course_title: string; student_name: string; phone: string | null; amount_egp: number; created_at: string; referral_code: string | null; wa_link: string | null }
type BroadcastDraft = { count: number; csv: string; message_ar: string; message_en: string; slug: string }

export default function Courses() {
  const { lang } = useS(); const t = text[lang]
  const [tab, setTab] = useState<Tab>('review')
  const [courses, setCourses] = useState<Course[]>([])
  const [orders, setOrders] = useState<CourseOrder[]>([])
  const [categories, setCategories] = useState<CourseCategory[]>([])
  const [coupons, setCoupons] = useState<Coupon[]>([])
  const [enrollments, setEnrollments] = useState<Enrollment[]>([])
  const [reviews, setReviews] = useState<CourseReview[]>([])
  const [refundPolicy, setRefundPolicy] = useState({ en: '', ar: '' })
  const [funnels, setFunnels] = useState<Record<string, Record<string, number>>>({})
  const [abandoned, setAbandoned] = useState<AbandonedRow[]>([])
  const [banner, setBanner] = useState({ active: false, text_en: '', text_ar: '', href: '/courses' })
  const [recapEnabled, setRecapEnabled] = useState(false)
  const [recapUrl, setRecapUrl] = useState('https://axiomacademyeg.com/courses')
  const [broadcastCourse, setBroadcastCourse] = useState('')
  const [broadcastDraft, setBroadcastDraft] = useState<BroadcastDraft | null>(null)
  const [loading, setLoading] = useState(true); const [error, setError] = useState(false); const [working, setWorking] = useState(false)
  const [notice, setNotice] = useState(''); const [note, setNote] = useState('')
  const [catEn, setCatEn] = useState(''); const [catAr, setCatAr] = useState(''); const [catSlug, setCatSlug] = useState('')
  const [couponCode, setCouponCode] = useState(''); const [discount, setDiscount] = useState('')
  const [discountType, setDiscountType] = useState<'percent_off' | 'amount_off'>('percent_off')
  const [couponCourse, setCouponCourse] = useState(''); const [couponMax, setCouponMax] = useState(''); const [couponExpires, setCouponExpires] = useState('')
  const [studentId, setStudentId] = useState(''); const [courseId, setCourseId] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    const [a, b, c, d, e, rv, f, ab, ms] = await Promise.all([
      supabase.from('courses').select('*').order('created_at', { ascending: false }),
      supabase.from('course_orders').select('*').order('created_at', { ascending: false }).limit(200),
      supabase.from('course_categories').select('*').order('position'),
      supabase.from('coupons').select('*').order('created_at', { ascending: false }),
      supabase.from('enrollments').select('*').order('created_at', { ascending: false }).limit(100),
      supabase.from('course_reviews').select('*').order('reported', { ascending: false }).order('created_at', { ascending: false }).limit(200),
      supabase.functions.invoke<{ funnels?: Record<string, Record<string, number>> }>('course-admin', { body: { action: 'course_funnel' } }),
      supabase.functions.invoke<{ rows?: AbandonedRow[] }>('course-admin', { body: { action: 'abandoned_checkouts' } }),
      supabase.functions.invoke<{ banner?: { active: boolean; text_en: string; text_ar: string; href: string }; recap_enabled?: boolean; recap_url?: string; refund_policy?: { en: string; ar: string } }>('course-admin', { body: { action: 'get_marketing_settings' } }),
    ])
    setCourses((a.data ?? []) as Course[])
    setOrders((b.data ?? []) as CourseOrder[])
    setCategories((c.data ?? []) as CourseCategory[])
    setCoupons((d.data ?? []) as Coupon[])
    setEnrollments((e.data ?? []) as Enrollment[])
    setReviews((rv.data ?? []) as CourseReview[])
    setFunnels(f.data?.funnels ?? {})
    setAbandoned(ab.data?.rows ?? [])
    if (ms.data?.banner) setBanner(ms.data.banner)
    if (typeof ms.data?.recap_enabled === 'boolean') setRecapEnabled(ms.data.recap_enabled)
    if (ms.data?.recap_url) setRecapUrl(ms.data.recap_url)
    if (ms.data?.refund_policy) setRefundPolicy(ms.data.refund_policy)
    setError(Boolean(a.error || b.error || c.error || d.error || e.error))
    setLoading(false)
  }, [])

  useEffect(() => { const timer = setTimeout(() => { void load() }, 0); return () => clearTimeout(timer) }, [load])

  const act = async (action: string, id: string) => {
    setWorking(true); setNotice('')
    const body = action.includes('order') ? { action, order_id: id, note } : { action, course_id: id, note }
    const { error: e } = await supabase.functions.invoke('course-admin', { body })
    setWorking(false); setNotice(e ? t.error : t.refreshed)
    if (!e) void load()
  }

  const showReceipt = async (path: string | null) => {
    if (!path) return
    const { data, error: e } = await supabase.storage.from('course-receipts').createSignedUrl(path, 60)
    if (e || !data) return setNotice(t.error)
    void openFile(data.signedUrl)
  }

  const savePricing = async (c: Course) => {
    const price = Number((document.getElementById(`price-${c.id}`) as HTMLInputElement)?.value)
    const lpRaw = (document.getElementById(`lp-${c.id}`) as HTMLInputElement)?.value.trim()
    const leRaw = (document.getElementById(`le-${c.id}`) as HTMLInputElement)?.value.trim()
    const shRaw = (document.getElementById(`sh-${c.id}`) as HTMLInputElement)?.value.trim()
    if (!Number.isFinite(price) || price < 0) return setNotice(t.invalid)
    setWorking(true); setNotice('')
    const { error: e } = await supabase.functions.invoke('course-admin', {
      body: {
        action: 'update_course_pricing',
        course_id: c.id,
        price_egp: price,
        launch_price_egp: lpRaw ? Number(lpRaw) : null,
        launch_price_ends_at: leRaw ? new Date(leRaw).toISOString() : null,
        instructor_share_percent: shRaw ? Number(shRaw) : null,
      },
    })
    setWorking(false); setNotice(e ? t.error : t.refreshed)
    if (!e) void load()
  }

  const addCategory = async (e: FormEvent) => {
    e.preventDefault()
    if (!catEn.trim() || !catAr.trim() || !/^[a-z0-9-]+$/.test(catSlug)) return setNotice(t.invalid)
    const { error: err } = await supabase.from('course_categories').insert({ name_en: catEn.trim(), name_ar: catAr.trim(), slug: catSlug })
    setNotice(err ? t.error : t.refreshed)
    if (!err) { setCatEn(''); setCatAr(''); setCatSlug(''); void load() }
  }

  const addCoupon = async (e: FormEvent) => {
    e.preventDefault()
    const value = Number(discount)
    if (!couponCode.trim() || !Number.isFinite(value) || value <= 0) return setNotice(t.invalid)
    setWorking(true); setNotice('')
    const { error: err } = await supabase.functions.invoke('course-admin', {
      body: {
        action: 'create_coupon',
        code: couponCode.trim().toUpperCase(),
        percent_off: discountType === 'percent_off' ? value : null,
        amount_off: discountType === 'amount_off' ? value : null,
        course_id: couponCourse || null,
        max_uses: couponMax ? Number(couponMax) : null,
        expires_at: couponExpires || null,
      },
    })
    setWorking(false); setNotice(err ? t.error : t.refreshed)
    if (!err) { setCouponCode(''); setDiscount(''); setCouponCourse(''); setCouponMax(''); setCouponExpires(''); void load() }
  }

  const toggleCoupon = async (c: Coupon) => {
    setWorking(true)
    const { error: err } = await supabase.functions.invoke('course-admin', { body: { action: 'toggle_coupon', coupon_id: c.id, active: !c.active } })
    setWorking(false); setNotice(err ? t.error : t.refreshed)
    if (!err) void load()
  }

  const feature = async (c: Course) => {
    setWorking(true)
    const { error: err } = await supabase.functions.invoke('course-admin', { body: { action: 'set_featured', course_id: c.id, featured: !c.featured } })
    setWorking(false); setNotice(err ? t.error : t.refreshed)
    if (!err) void load()
  }

  const grant = async (e: FormEvent) => {
    e.preventDefault()
    if (!studentId || !courseId) return
    setWorking(true)
    const { error: err } = await supabase.functions.invoke('course-admin', { body: { action: 'grant_access', student_id: studentId, course_id: courseId } })
    setWorking(false); setNotice(err ? t.error : t.refreshed)
    if (!err) void load()
  }

  const saveBanner = async (e: FormEvent) => {
    e.preventDefault()
    setWorking(true)
    const { error: err } = await supabase.functions.invoke('course-admin', { body: { action: 'set_banner', ...banner } })
    setWorking(false); setNotice(err ? t.error : t.refreshed)
  }

  const saveRecap = async (e: FormEvent) => {
    e.preventDefault()
    setWorking(true)
    const { error: err } = await supabase.functions.invoke('course-admin', { body: { action: 'set_recap_course_link', enabled: recapEnabled, url: recapUrl } })
    setWorking(false); setNotice(err ? t.error : t.refreshed)
  }

  const toggleReview = async (r: CourseReview) => {
    setWorking(true); setNotice('')
    const { error: err } = await supabase.functions.invoke('course-admin', { body: { action: 'toggle_review_hidden', review_id: r.id, hidden: !r.hidden } })
    setWorking(false); setNotice(err ? t.error : t.refreshed)
    if (!err) void load()
  }

  const saveRefundPolicy = async (e: FormEvent) => {
    e.preventDefault()
    setWorking(true); setNotice('')
    const { error: err } = await supabase.functions.invoke('course-admin', { body: { action: 'set_refund_policy', en: refundPolicy.en, ar: refundPolicy.ar } })
    setWorking(false); setNotice(err ? t.error : t.refreshed)
  }

  const prepareBroadcast = async () => {
    if (!broadcastCourse) return
    setWorking(true); setNotice('')
    const { data, error: err } = await supabase.functions.invoke<{ count: number; csv: string; message_ar: string; message_en: string }>('course-admin', { body: { action: 'prepare_broadcast', course_id: broadcastCourse } })
    setWorking(false)
    if (err || !data) return setNotice(t.error)
    const slug = courses.find((c) => c.id === broadcastCourse)?.slug ?? 'course'
    setBroadcastDraft({ ...data, slug })
  }

  const downloadCsv = () => {
    if (!broadcastDraft) return
    const blob = new Blob([broadcastDraft.csv], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a'); a.href = url; a.download = `axiom-broadcast-${broadcastDraft.slug}.csv`; a.click()
    URL.revokeObjectURL(url)
  }

  const couponRevenue = (couponId: string) => orders.filter((o) => o.coupon_id === couponId && o.status === 'paid').reduce((sum, o) => sum + Number(o.amount_egp), 0)

  return (
    <div className="ca-page">
      <header className="page-head"><h1>{t.title}</h1></header>
      <div className="ca-tabs" role="tablist">
        {(['review', 'all', 'orders', 'categories', 'coupons', 'enrollments', 'reviews', 'funnel', 'marketing'] as Tab[]).map((x) => (
          <button key={x} role="tab" aria-selected={tab === x} className={tab === x ? 'active' : ''} onClick={() => setTab(x)}>{t[x]}</button>
        ))}
      </div>
      {notice && <p role="status" className="ca-notice">{notice}</p>}
      {loading ? <p>{t.load}</p> : error ? <p>{t.error} <button onClick={() => void load()}>{t.retry}</button></p> : <>
        {(tab === 'review' || tab === 'all') && (
          <div className="ca-list">
            {courses.filter((c) => tab === 'all' || c.status === 'in_review').map((c) => (
              <article className="ca-row" key={c.id}>
                <div>
                  <small>{c.status}{c.featured ? ' · featured' : ''}</small>
                  <h2>{c.title}</h2>
                  <p>{c.subtitle}</p>
                  <p>{c.slug} · {c.price_egp} EGP{c.launch_price_egp != null ? ` (${t.launchPrice}: ${c.launch_price_egp})` : ''}</p>
                </div>
                <div className="ca-actions">
                  {c.status === 'in_review' ? <>
                    <button disabled={working} onClick={() => void act('approve_course', c.id)}>{t.approve}</button>
                    <button disabled={working || !note.trim()} onClick={() => void act('reject_course', c.id)}>{t.reject}</button>
                  </> : <>
                    <input aria-label={t.price} title={t.price} defaultValue={c.price_egp} type="number" min="0" id={`price-${c.id}`} style={{ width: 96 }} />
                    <input aria-label={t.launchPrice} title={t.launchPrice} placeholder={t.launchPrice} defaultValue={c.launch_price_egp ?? ''} type="number" min="0" id={`lp-${c.id}`} style={{ width: 120 }} />
                    <input aria-label={t.launchEnds} title={t.launchEnds} defaultValue={c.launch_price_ends_at ? c.launch_price_ends_at.slice(0, 10) : ''} type="date" id={`le-${c.id}`} />
                    <input aria-label={t.share} title={t.share} placeholder={t.share} defaultValue={c.instructor_share_percent ?? ''} type="number" min="0" max="100" id={`sh-${c.id}`} style={{ width: 100 }} />
                    <button disabled={working} onClick={() => void savePricing(c)}>{t.save}</button>
                    <button disabled={working} onClick={() => void feature(c)}>{c.featured ? t.unfeature : t.feature}</button>
                    {c.status === 'published' && <button disabled={working} onClick={() => void act('archive_course', c.id)}>{t.archive}</button>}
                    {c.status === 'archived' && <button disabled={working} onClick={() => void act('unarchive_course', c.id)}>{t.unarchive}</button>}
                  </>}
                </div>
              </article>
            ))}
            {!courses.some((c) => tab === 'all' || c.status === 'in_review') && <p>{t.empty}</p>}
            {tab === 'review' && <label className="ca-note">{t.note}<textarea value={note} onChange={(e) => setNote(e.target.value)} /></label>}
          </div>
        )}

        {tab === 'orders' && (
          <div className="ca-list">
            {orders.map((o) => (
              <article className="ca-row" key={o.id}>
                <div>
                  <small>{o.status}{o.referral_code ? ` · ${t.referral}: ${o.referral_code}` : ''}</small>
                  <h2>{courses.find((c) => c.id === o.course_id)?.title ?? o.course_id}</h2>
                  <p>{t.student}: {o.student_id} · {o.amount_egp} EGP</p>
                </div>
                <div className="ca-actions">
                  {o.receipt_path && <button onClick={() => void showReceipt(o.receipt_path)}>{t.receipt}</button>}
                  {o.status === 'awaiting_receipt' && <>
                    <button disabled={working} onClick={() => void act('approve_order', o.id)}>{t.approve}</button>
                    <button disabled={working} onClick={() => void act('reject_order', o.id)}>{t.reject}</button>
                  </>}
                  {o.status === 'paid' && <button disabled={working} onClick={() => void act('refund_order', o.id)}>{t.refund}</button>}
                </div>
              </article>
            ))}
            {!orders.length && <p>{t.empty}</p>}
            <label className="ca-note">{t.note}<textarea value={note} onChange={(e) => setNote(e.target.value)} /></label>
          </div>
        )}

        {tab === 'categories' && <>
          <form className="ca-form" onSubmit={(e) => void addCategory(e)}>
            <input aria-label={t.nameEn} placeholder={t.nameEn} value={catEn} onChange={(e) => setCatEn(e.target.value)} />
            <input aria-label={t.nameAr} placeholder={t.nameAr} value={catAr} onChange={(e) => setCatAr(e.target.value)} />
            <input aria-label={t.slug} placeholder={t.slug} value={catSlug} onChange={(e) => setCatSlug(e.target.value)} />
            <button>{t.add}</button>
          </form>
          <div className="ca-list">
            {categories.map((c) => <div className="ca-row" key={c.id}><b>{c.name_en} / {c.name_ar}</b><small>{c.slug}</small></div>)}
          </div>
        </>}

        {tab === 'coupons' && <>
          <form className="ca-form" onSubmit={(e) => void addCoupon(e)}>
            <input aria-label={t.code} placeholder={t.code} value={couponCode} onChange={(e) => setCouponCode(e.target.value)} />
            <select aria-label={t.percent} value={discountType} onChange={(e) => setDiscountType(e.target.value as 'percent_off' | 'amount_off')}>
              <option value="percent_off">{t.percent}</option>
              <option value="amount_off">{t.fixed}</option>
            </select>
            <input aria-label={t.amount} type="number" min="1" placeholder={t.amount} value={discount} onChange={(e) => setDiscount(e.target.value)} />
            <select aria-label={t.course} value={couponCourse} onChange={(e) => setCouponCourse(e.target.value)}>
              <option value="">{t.allCourses}</option>
              {courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
            </select>
            <input aria-label={t.max} type="number" min="1" placeholder={t.max} value={couponMax} onChange={(e) => setCouponMax(e.target.value)} />
            <input aria-label={t.expires} type="date" value={couponExpires} onChange={(e) => setCouponExpires(e.target.value)} />
            <button disabled={working}>{t.add}</button>
          </form>
          <div className="ca-list">
            {coupons.map((c) => (
              <div className="ca-row" key={c.id}>
                <div>
                  <b>{c.code}</b>
                  <p>{c.percent_off ? `${c.percent_off}%` : `${c.amount_off} EGP`} · {c.course_id ? (courses.find((x) => x.id === c.course_id)?.title ?? c.course_id) : t.allCourses}{c.expires_at ? ` · ${t.expires}: ${c.expires_at.slice(0, 10)}` : ''}</p>
                </div>
                <div className="ca-actions">
                  <span>{c.uses}/{c.max_uses ?? 'inf'}</span>
                  <span>{t.revenue}: {couponRevenue(c.id)} EGP</span>
                  <span>{c.active ? t.active : t.inactive}</span>
                  <button disabled={working} onClick={() => void toggleCoupon(c)}>{c.active ? t.deactivate : t.activate}</button>
                </div>
              </div>
            ))}
            {!coupons.length && <p>{t.empty}</p>}
          </div>
        </>}

        {tab === 'enrollments' && <>
          <form className="ca-form" onSubmit={(e) => void grant(e)}>
            <input aria-label={t.studentId} placeholder={t.studentId} value={studentId} onChange={(e) => setStudentId(e.target.value)} />
            <select aria-label={t.course} value={courseId} onChange={(e) => setCourseId(e.target.value)}>
              <option value="">{t.course}</option>
              {courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
            </select>
            <button disabled={working}>{t.grant}</button>
          </form>
          <div className="ca-list">
            {enrollments.map((e) => (
              <div className="ca-row" key={e.id}>
                <span>{courses.find((c) => c.id === e.course_id)?.title ?? e.course_id}</span>
                <small>{e.student_id}</small>
                <button disabled={working} onClick={() => { setWorking(true); void supabase.functions.invoke('course-admin', { body: { action: 'revoke_access', course_id: e.course_id, student_id: e.student_id } }).then(({ error: err }) => { setWorking(false); setNotice(err ? t.error : t.refreshed); if (!err) void load() }) }}>{t.revoke}</button>
              </div>
            ))}
          </div>
        </>}

        {tab === 'reviews' && (
          <div className="ca-list">
            {reviews.length === 0 ? <p>{t.empty}</p> : reviews.map((r) => (
              <article className="ca-row" key={r.id}>
                <div>
                  <small>{r.rating} / 5 · {r.student_first_name}{r.reported ? ` · ${t.reported}` : ''}{r.hidden ? ` · ${t.hiddenLabel}` : ''}</small>
                  <h2>{courses.find((c) => c.id === r.course_id)?.title ?? r.course_id}</h2>
                  {r.comment && <p>{r.comment}</p>}
                  {r.report_reason && <p><small>{r.report_reason}</small></p>}
                </div>
                <div className="ca-actions">
                  <button disabled={working} onClick={() => void toggleReview(r)}>{r.hidden ? t.unhide : t.hide}</button>
                </div>
              </article>
            ))}
          </div>
        )}

        {tab === 'funnel' && (
          <div className="ca-list">
            {courses.map((c) => {
              const fn = funnels[c.id] ?? { course_view: 0, preview_play: 0, checkout_start: 0, receipt_uploaded: 0, purchase_paid: 0 }
              return (
                <article className="ca-row" key={c.id}>
                  <div><h2>{c.title}</h2><small>{c.slug}</small></div>
                  <div className="ca-actions">
                    <span>{t.views}: {fn.course_view ?? 0}</span>
                    <span>{t.previews}: {fn.preview_play ?? 0}</span>
                    <span>{t.checkouts}: {fn.checkout_start ?? 0}</span>
                    <span>{t.receipts}: {fn.receipt_uploaded ?? 0}</span>
                    <span>{t.paid}: {fn.purchase_paid ?? 0}</span>
                  </div>
                </article>
              )
            })}
          </div>
        )}

        {tab === 'marketing' && (
          <div className="ca-list">
            <form className="ca-row" onSubmit={(e) => void saveBanner(e)} style={{ display: 'grid', gap: 10 }}>
              <h2>{t.bannerTitle}</h2>
              <div className="ca-form" style={{ margin: 0 }}>
                <input aria-label={t.bannerEn} placeholder={t.bannerEn} value={banner.text_en} onChange={(e) => setBanner({ ...banner, text_en: e.target.value })} />
                <input aria-label={t.bannerAr} placeholder={t.bannerAr} value={banner.text_ar} onChange={(e) => setBanner({ ...banner, text_ar: e.target.value })} />
                <input aria-label={t.bannerHref} placeholder={t.bannerHref} value={banner.href} onChange={(e) => setBanner({ ...banner, href: e.target.value })} />
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minHeight: 44 }}><input type="checkbox" checked={banner.active} onChange={(e) => setBanner({ ...banner, active: e.target.checked })} />{t.bannerOn}</label>
                <button disabled={working}>{t.save}</button>
              </div>
            </form>

            <form className="ca-row" onSubmit={(e) => void saveRecap(e)} style={{ display: 'grid', gap: 10 }}>
              <h2>{t.recapTitle}</h2>
              <div className="ca-form" style={{ margin: 0 }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minHeight: 44 }}><input type="checkbox" checked={recapEnabled} onChange={(e) => setRecapEnabled(e.target.checked)} />{t.recapOn}</label>
                <input aria-label={t.recapUrl} placeholder={t.recapUrl} value={recapUrl} onChange={(e) => setRecapUrl(e.target.value)} />
                <button disabled={working}>{t.save}</button>
              </div>
            </form>

            <form className="ca-row" onSubmit={(e) => void saveRefundPolicy(e)} style={{ display: 'grid', gap: 10 }}>
              <h2>{t.refundPolicyTitle}</h2>
              <label className="ca-note">{t.policyEn}<textarea value={refundPolicy.en} onChange={(e) => setRefundPolicy({ ...refundPolicy, en: e.target.value })} /></label>
              <label className="ca-note">{t.policyAr}<textarea value={refundPolicy.ar} onChange={(e) => setRefundPolicy({ ...refundPolicy, ar: e.target.value })} /></label>
              <div><button disabled={working}>{t.save}</button></div>
            </form>

            <section className="ca-row" style={{ display: 'grid', gap: 10 }}>
              <h2>{t.broadcastTitle}</h2>
              <div className="ca-form" style={{ margin: 0 }}>
                <select aria-label={t.course} value={broadcastCourse} onChange={(e) => setBroadcastCourse(e.target.value)}>
                  <option value="">{t.course}</option>
                  {courses.filter((c) => c.status === 'published').map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
                </select>
                <button type="button" disabled={working || !broadcastCourse} onClick={() => void prepareBroadcast()}>{t.prepareCsv}</button>
                {broadcastDraft && <button type="button" onClick={downloadCsv}>{t.downloadCsv}</button>}
              </div>
              {broadcastDraft && (
                <div>
                  <p>{t.recipients}: {broadcastDraft.count}</p>
                  <p><b>{t.messageAr}:</b> {broadcastDraft.message_ar}</p>
                  <p><b>{t.messageEn}:</b> {broadcastDraft.message_en}</p>
                </div>
              )}
            </section>

            <section className="ca-row" style={{ display: 'grid', gap: 10 }}>
              <h2>{t.abandonedTitle}</h2>
              {abandoned.length === 0 ? <p>{t.empty}</p> : abandoned.map((row) => (
                <div key={row.order_id} style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, borderTop: '1px solid #41413e', paddingTop: 10 }}>
                  <div><b>{row.student_name}</b><p>{row.course_title} · {row.amount_egp} EGP{row.referral_code ? ` · ${t.referral}: ${row.referral_code}` : ''}</p></div>
                  {row.wa_link && <ExternalLink className="btn sm" href={row.wa_link} style={{ minHeight: 44, display: 'inline-flex', alignItems: 'center' }}>{t.openWa}</ExternalLink>}
                </div>
              ))}
            </section>
          </div>
        )}
      </>}
    </div>
  )
}
