import { useEffect, useState } from 'react'
import { Download, Paperclip, Video } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { deviceTimeZone, fmtIn, zoneCity } from '../lib/time'
import type { SharePayload } from '../lib/database.types'
import { useI18n } from './i18n'
import './admin/crm.css'
import './student/student.css'
import './student/planner.css'

const T = {
  en: {
    kicker: 'Session brief', yourTime: 'Your time', studentTime: 'Student’s time', minutes: 'min', student: 'Student',
    note: 'What the student needs', files: 'Materials', none: 'No files attached.', zoom: 'Join on Zoom',
    expired: 'This link has expired or is no longer available.', ask: 'Ask your coordinator for a new link.',
    expires: 'Link valid until', loading: 'Loading…', open: 'Open',
  },
  ar: {
    kicker: 'تفاصيل الجلسة', yourTime: 'توقيتك', studentTime: 'توقيت الطالب', minutes: 'دقيقة', student: 'الطالب',
    note: 'ما يحتاجه الطالب', files: 'الملفات', none: 'لا توجد ملفات مرفقة.', zoom: 'انضم عبر Zoom',
    expired: 'انتهت صلاحية هذا الرابط أو لم يعد متاحًا.', ask: 'اطلب رابطًا جديدًا من المنسّق.',
    expires: 'الرابط صالح حتى', loading: 'جارٍ التحميل…', open: 'فتح',
  },
}

const sizeLabel = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`)

/** Public, token-only page a tutor opens from WhatsApp: session details + pre-signed material links.
 *  Tutors must not learn the academy's name: no logo, no brand text anywhere on this page. */
export default function SharePage({ token }: { token: string }) {
  const { lang } = useI18n()
  const t = T[lang]
  const locale = lang === 'ar' ? 'ar' : 'en-GB'
  const [data, setData] = useState<(SharePayload & { expires_at: string }) | null | 'missing'>(null)

  useEffect(() => {
    supabase.rpc('shared_session', { p_token: token }).then(({ data: row, error }) => setData(error || !row ? 'missing' : row))
  }, [token])

  const mine = deviceTimeZone()

  return (
    <div className="crm student share" dir={lang === 'ar' ? 'rtl' : 'ltr'} lang={lang}>
      <div className="main" style={{ minHeight: '100vh' }}>
        <main className="content share-content">
          <header className="share-brand"><b>{t.kicker}</b></header>

          {data === null && <p className="muted">{t.loading}</p>}

          {data === 'missing' && (
            <section className="share-card">
              <h1>{t.expired}</h1>
              <p className="muted">{t.ask}</p>
            </section>
          )}

          {data && data !== 'missing' && (
            <section className="share-card">
              <p className="share-kicker">{t.kicker}</p>
              <h1 dir="auto">{data.subject}{data.course_code && <span className="code"> {data.course_code}</span>}</h1>
              <p className="entry-meta">{t.student} · <bdi>{data.student}</bdi> · {data.duration} {t.minutes}</p>

              <div className="time-pair share-times">
                <div><small>{t.yourTime} · {zoneCity(mine)}</small><b>{fmtIn(data.starts_at, mine, locale)}</b></div>
                {data.student_timezone && data.student_timezone !== mine && (
                  <div className="theirs"><small>{t.studentTime} · {zoneCity(data.student_timezone)}</small><b>{fmtIn(data.starts_at, data.student_timezone, locale)}</b></div>
                )}
              </div>

              {data.note && <><h2 className="share-h">{t.note}</h2><p className="entry-note" dir="auto">“{data.note}”</p></>}

              <h2 className="share-h">{t.files} <span className="muted">({data.files.length})</span></h2>
              {data.files.length === 0 ? <p className="muted">{t.none}</p> : (
                <ul className="share-files">
                  {data.files.map((f) => (
                    <li key={f.url}>
                      <Paperclip size={16} aria-hidden />
                      <span className="grow truncate" dir="auto">{f.name}</span>
                      <small>{sizeLabel(f.size)}</small>
                      <a className="ink-btn" href={f.url} target="_blank" rel="noreferrer"><Download size={14} /> {t.open}</a>
                    </li>
                  ))}
                </ul>
              )}

              {data.zoom_link && <p style={{ marginTop: 22 }}><a className="ink-btn solid" href={data.zoom_link} target="_blank" rel="noreferrer"><Video size={15} /> {t.zoom}</a></p>}

              <p className="share-foot">{t.expires} {fmtIn(data.expires_at, mine, locale)}</p>
            </section>
          )}
        </main>
      </div>
    </div>
  )
}
