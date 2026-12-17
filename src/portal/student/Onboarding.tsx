import { useState, type FormEvent } from 'react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../lib/auth'
import { useStudent, useT } from './data'
import { LogoMark } from '../Shell'
import PhoneField from '../admin/PhoneField'

/** Egyptian universities offered as suggestions; the field still accepts any text. */
export const EG_UNIVERSITIES = [
  'Cairo University', 'Ain Shams University', 'Alexandria University', 'Mansoura University', 'Assiut University',
  'Zagazig University', 'Helwan University', 'Tanta University', 'Benha University', 'Menoufia University',
  'The American University in Cairo (AUC)', 'German University in Cairo (GUC)', 'The British University in Egypt (BUE)',
  'Misr International University (MIU)', 'MSA University', 'Future University in Egypt', 'Nile University',
  'Zewail City', 'Egypt-Japan University (E-JUST)', 'Galala University', 'King Salman International University',
  'New Giza University', 'Badr University', 'October 6 University', 'Pharos University', 'AASTMT', 'Other',
]

const T = {
  en: {
    title: 'Set up your profile_', sub: 'Takes 30 seconds. We use it to match you with the right tutor and reach you about your sessions.',
    name: 'Full name', phone: 'WhatsApp number', uni: 'University', major: 'Faculty / major', email: 'Account email',
    go: 'Continue', saving: 'Saving…', err: 'Could not save. Try again.',
    tour: [
      ['Your library', 'Add each course you study as a book on your shelf. Put its files and exam dates inside.'],
      ['Book a session', 'Pick a course, a day and a time. A tutor confirms and you get the Zoom link.'],
      ['Your sessions', 'Upcoming sessions, join links and recordings all live here.'],
    ],
    next: 'Next', done: 'Start', skip: 'Skip',
  },
  ar: {
    title: 'جهّز ملفك الشخصي_', sub: 'نصف دقيقة فقط. نستخدمه لنختار لك المدرس المناسب ونتواصل معك بخصوص حصصك.',
    name: 'الاسم بالكامل', phone: 'رقم واتساب', uni: 'الجامعة', major: 'الكلية / التخصص', email: 'بريد الحساب',
    go: 'متابعة', saving: 'جارٍ الحفظ…', err: 'تعذّر الحفظ. حاول مرة أخرى.',
    tour: [
      ['مكتبتك', 'أضف كل مادة تدرسها ككتاب على الرف، وضع بداخله ملفاتها ومواعيد امتحاناتها.'],
      ['احجز حصة', 'اختر المادة واليوم والوقت، ويؤكد المدرس ويصلك رابط Zoom.'],
      ['حصصك', 'الحصص القادمة وروابط الدخول والتسجيلات كلها هنا.'],
    ],
    next: 'التالي', done: 'ابدأ', skip: 'تخطي',
  },
}

export const needsProfile = (p: { full_name?: string | null; phone?: string | null; university?: string | null }) =>
  !p.full_name?.trim() || !p.phone?.trim() || !p.university?.trim()

const TOUR_KEY = 'axiom_tour_done'
export const tourDone = () => { try { return localStorage.getItem(TOUR_KEY) === '1' } catch { return true } }
export const resetTour = () => { try { localStorage.removeItem(TOUR_KEY) } catch { /* ignore */ } }

export function ProfileSetup() {
  const { lang } = useT()
  const t = T[lang]
  const { refreshProfile } = useAuth()
  const { me } = useStudent()
  const [f, setF] = useState({ full_name: me.full_name ?? '', phone: me.phone ?? '', university: me.university ?? '', major: me.major ?? '' })
  const [state, setState] = useState<'idle' | 'saving' | 'error'>('idle')
  const ok = Boolean(f.full_name.trim() && f.phone.replace(/\D/g, '').length >= 8 && f.university.trim())

  const save = async (e: FormEvent) => {
    e.preventDefault()
    if (!ok) return
    setState('saving')
    const { error } = await supabase.from('profiles').update({
      full_name: f.full_name.trim(), phone: f.phone.trim(), university: f.university.trim(), major: f.major.trim() || null, country: 'EG',
    }).eq('id', me.id)
    if (error) { setState('error'); return }
    await refreshProfile()
  }

  return (
    <div className="ax-onboard">
      <form className="ax-ob-card" onSubmit={save}>
        <div className="ax-ob-bar"><span>■ ■ ■</span><span dir="ltr">axiom@academy: ~/setup</span><LogoMark size={18} /></div>
        <div className="ax-ob-body">
          <p className="ax-ob-kicker" dir="ltr">$ axiom profile --init <i>[ 1 / 2 ]</i></p>
          <div className="ax-ob-progress"><i style={{ width: '50%' }} /></div>
          <h1>{t.title}</h1>
          <p className="ax-ob-sub">{t.sub}</p>
          <label className="f"><span>{t.email}</span><input value={me.email ?? ''} readOnly dir="ltr" /></label>
          <label className="f"><span>{t.name} *</span><input required autoFocus dir="auto" maxLength={120} value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} /></label>
          <div className="f"><span>{t.phone} *</span><PhoneField label={t.phone} defaultCountry="EG" value={f.phone} onChange={(v) => setF({ ...f, phone: v })} /></div>
          <label className="f"><span>{t.uni} *</span>
            <input required list="ax-unis" dir="auto" maxLength={200} value={f.university} onChange={(e) => setF({ ...f, university: e.target.value })} />
            <datalist id="ax-unis">{EG_UNIVERSITIES.map((u) => <option key={u} value={u} />)}</datalist>
          </label>
          <label className="f"><span>{t.major}</span><input dir="auto" maxLength={120} value={f.major} onChange={(e) => setF({ ...f, major: e.target.value })} /></label>
          {state === 'error' && <p className="hint red" role="alert">{t.err}</p>}
          <button className="btn primary ax-ob-go" disabled={!ok || state === 'saving'}>{state === 'saving' ? t.saving : `> ${t.go}`}</button>
        </div>
      </form>
    </div>
  )
}

export function StartTour({ onDone }: { onDone: () => void }) {
  const { lang } = useT()
  const t = T[lang]
  const [i, setI] = useState(0)
  const finish = () => { try { localStorage.setItem(TOUR_KEY, '1') } catch { /* ignore */ } onDone() }
  const last = i === t.tour.length - 1
  return (
    <div className="ax-onboard ax-tour" role="dialog" aria-modal="true">
      <div className="ax-ob-card">
        <div className="ax-ob-bar"><span>■ ■ ■</span><span dir="ltr">axiom@academy: ~/tour</span><LogoMark size={18} /></div>
        <div className="ax-ob-body">
          <p className="ax-ob-kicker" dir="ltr">$ axiom tour <i>[ {i + 1} / {t.tour.length} ]</i></p>
          <div className="ax-ob-progress"><i style={{ width: `${((i + 1) / t.tour.length) * 100}%` }} /></div>
          <div className={`ax-tour-art a${i}`} aria-hidden><b /><b /><b /><b /></div>
          <h1>{t.tour[i][0]}</h1>
          <p className="ax-ob-sub">{t.tour[i][1]}</p>
          <div className="ax-tour-actions">
            <button type="button" className="btn" onClick={finish}>{t.skip}</button>
            <button type="button" className="btn primary" onClick={() => (last ? finish() : setI(i + 1))}>{`> ${last ? t.done : t.next}`}</button>
          </div>
        </div>
      </div>
    </div>
  )
}
