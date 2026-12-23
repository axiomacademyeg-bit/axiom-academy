// Login-free survey page a student opens from the WhatsApp ask: /rate/<token> (migration 140, 14-day link).
import { useEffect, useState } from 'react'
import { Globe } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import type { FeedbackAnswer, FeedbackFormPayload } from '../../lib/database.types'
import { useI18n } from '../i18n'
import { LogoMark } from '../Shell'
import { FeedbackForm } from './FeedbackForm'
import '../admin/crm.css'
import '../student/student.css'
import '../student/planner.css'

const T = {
  en: { kicker: 'Class feedback', hi: (n: string) => (n ? `Hi ${n}, one minute of your time helps us a lot.` : 'One minute of your time helps us a lot.'), with: 'with', loading: 'Loading…',
    expired: 'This link has expired or is no longer available.', instead: 'You can still rate your classes from My Sessions.', open: 'Open My Sessions', min: 'min' },
  ar: { kicker: 'تقييم الحصة', hi: (n: string) => (n ? `أهلًا ${n}، دقيقة من وقتك بتفرق معانا جدًا.` : 'دقيقة من وقتك بتفرق معانا جدًا.'), with: 'مع', loading: 'بنحمّل…',
    expired: 'اللينك ده انتهى أو مش متاح.', instead: 'تقدر تقيّم حصصك من صفحة حصصي.', open: 'افتح حصصي', min: 'دقيقة' },
}

export default function RatePage({ token }: { token: string }) {
  const { lang, toggle } = useI18n()
  const t = T[lang]
  const [data, setData] = useState<FeedbackFormPayload | null | 'missing'>(null)
  useEffect(() => {
    void supabase.rpc('feedback_form', { p_token: token }).then(({ data: row, error }) => setData(error || !row ? 'missing' : row))
  }, [token])

  const save = async (a: FeedbackAnswer) => {
    const { data: ok, error } = await supabase.rpc('feedback_submit', {
      p_token: token, p_stars: a.stars, p_tutor_stars: a.tutor_stars, p_good: a.good, p_improve: a.improve,
      p_again: a.again, p_comment: a.comment, p_tutor_comment: a.tutor_comment,
    })
    return !error && ok === true
  }
  const when = data && data !== 'missing'
    ? new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' }).format(new Date(data.starts_at))
    : ''

  return (
    <div className="crm student share rate" dir={lang === 'ar' ? 'rtl' : 'ltr'} lang={lang}>
      <div className="main" style={{ minHeight: '100vh' }}>
        <main className="content share-content">
          <header className="rate-top">
            <span className="rate-brand"><LogoMark size={28} /><b>Axiom</b></span>
            <button type="button" className="rate-lang" onClick={toggle}><Globe size={15} aria-hidden /> {lang === 'ar' ? 'English' : 'العربية'}</button>
          </header>

          {data === null && <p className="muted">{t.loading}</p>}

          {data === 'missing' && (
            <section className="rate-head">
              <h1>{t.expired}</h1>
              <p className="muted">{t.instead}</p>
              <a className="ink-btn" href="/dashboard/sessions">{t.open}</a>
            </section>
          )}

          {data && data !== 'missing' && (
            <>
              <section className="rate-head">
                <p className="rate-kick">{t.kicker}</p>
                <h1 dir="auto">{data.subject || t.kicker}</h1>
                <p className="rate-meta" dir="auto">{when} · {data.duration} {t.min}{data.tutor ? ` · ${t.with} ${data.tutor}` : ''}</p>
                <p className="muted" dir="auto">{t.hi(data.student)}</p>
              </section>
              <FeedbackForm lang={lang} tutor={data.tutor} initial={data.rating} onSave={save} />
            </>
          )}
        </main>
      </div>
    </div>
  )
}
