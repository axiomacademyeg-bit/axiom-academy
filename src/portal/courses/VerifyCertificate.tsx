import { useEffect, useState } from 'react'
import { Award, CheckCircle2, XCircle } from 'lucide-react'
import { Link } from '../../lib/router'
import { supabase } from '../../lib/supabase'
import { useI18n } from '../i18n'
import './courses.css'

type VerifyResult = {
  valid: boolean
  code?: string
  student_name?: string
  course_title?: string
  issued_at?: string
}

const copy = {
  en: {
    brand: 'AXIOM ACADEMY',
    sub: 'CERTIFICATE VERIFICATION',
    loading: 'Checking certificate...',
    validTitle: 'Verified Certificate',
    invalidTitle: 'Certificate not found',
    invalidDesc: 'No issued certificate matches this verification code. Double check the code printed on the PDF.',
    holder: 'Awarded to',
    course: 'Course completed',
    issued: 'Issued on',
    code: 'Verification code',
    browse: 'Browse courses',
    home: 'Axiom home',
  },
  ar: {
    brand: 'AXIOM ACADEMY',
    sub: 'التحقق من الشهادة',
    loading: 'جارٍ التحقق من الشهادة...',
    validTitle: 'شهادة موثّقة',
    invalidTitle: 'الشهادة غير موجودة',
    invalidDesc: 'لا توجد شهادة صادرة بهذا الكود. راجع الكود الموجود على ملف الشهادة.',
    holder: 'مُنحت إلى',
    course: 'الكورس المُنجَز',
    issued: 'تاريخ الإصدار',
    code: 'كود التحقق',
    browse: 'تصفّح الكورسات',
    home: 'الصفحة الرئيسية',
  },
} as const

export default function VerifyCertificate({ code }: { code: string }) {
  const { lang, setLang } = useI18n()
  const t = copy[lang]
  const [result, setResult] = useState<VerifyResult | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let live = true
    document.title = `${t.sub} | Axiom Academy`
    supabase.rpc('verify_course_certificate', { p_code: code }).then(({ data, error }) => {
      if (!live) return
      if (error || !data || typeof data !== 'object') setResult({ valid: false })
      else setResult(data as VerifyResult)
      setLoading(false)
    })
    return () => { live = false }
  }, [code, t.sub])

  return (
    <div className="co-app" dir={lang === 'ar' ? 'rtl' : 'ltr'} lang={lang}>
      <header className="co-top">
        <a href="/" className="co-brand">AXIOM<span>{t.sub}</span></a>
        <nav>
          <Link href="/courses">{t.browse}</Link>
          <button type="button" onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}>
            {lang === 'ar' ? 'English' : 'العربية'}
          </button>
        </nav>
      </header>
      <main className="co-wrap" style={{ maxWidth: 680 }}>
        <section className="co-verify-card">
          <div className="co-verify-mark">
            <Award size={32} aria-hidden />
          </div>
          {loading ? (
            <p className="co-lead">{t.loading}</p>
          ) : result?.valid ? (
            <>
              <p className="co-kicker" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <CheckCircle2 size={18} aria-hidden /> {t.validTitle}
              </p>
              <h1 style={{ fontSize: 'clamp(28px, 4vw, 44px)', margin: '12px 0 24px' }}>{result.student_name}</h1>
              <dl className="co-verify-dl">
                <div><dt>{t.course}</dt><dd>{result.course_title}</dd></div>
                <div><dt>{t.issued}</dt><dd>{result.issued_at ? new Date(result.issued_at).toLocaleDateString(lang === 'ar' ? 'ar-EG' : 'en-GB', { year: 'numeric', month: 'long', day: 'numeric' }) : ''}</dd></div>
                <div><dt>{t.code}</dt><dd dir="ltr" className="co-verify-code">{result.code}</dd></div>
              </dl>
            </>
          ) : (
            <>
              <p className="co-kicker" style={{ color: '#e56f6f', display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <XCircle size={18} aria-hidden /> {t.invalidTitle}
              </p>
              <h1 style={{ fontSize: 'clamp(26px, 4vw, 38px)', margin: '12px 0 16px' }}>{code}</h1>
              <p className="co-lead">{t.invalidDesc}</p>
            </>
          )}
          <div className="co-share" style={{ marginTop: 32, marginBottom: 0 }}>
            <Link href="/courses" className="co-share-primary">{t.browse}</Link>
            <a href="/">{t.home}</a>
          </div>
        </section>
      </main>
    </div>
  )
}
