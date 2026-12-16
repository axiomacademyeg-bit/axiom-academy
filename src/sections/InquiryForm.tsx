import { useState, useEffect, type FormEvent, type ReactNode } from 'react'
import { supabase, supabaseConfigured } from '../lib/supabase'
import { motion, AnimatePresence } from 'framer-motion'
import { CheckCircle } from 'lucide-react'
import NeonButton from '../components/NeonButton'
import SectionHeading from '../components/SectionHeading'
import { CONTENT } from '../content'

// ─── Data ─────────────────────────────────────────────────────────────────────

const SUBJECTS_BY_DOMAIN: Record<string, string[]> = {
  'Engineering': [
    'Mechanical Engineering', 'Civil Engineering', 'Electrical Engineering',
    'Chemical Engineering', 'Aerospace Engineering', 'Biomedical Engineering',
    'Environmental Engineering', 'Industrial Engineering', 'Mechatronics',
    'Materials Science', 'Structural Engineering', 'Control Systems',
    'Thermodynamics', 'Fluid Mechanics', 'Manufacturing Engineering',
    'Petroleum Engineering', 'Systems Engineering',
  ],
  'Medicine & Health': [
    'Medicine (MBBS/MD)', 'Pharmacy', 'Dentistry', 'Nursing',
    'Biomedical Science', 'Public Health', 'Physiology', 'Anatomy',
    'Pharmacology', 'Pathology', 'Microbiology', 'Biochemistry',
    'Clinical Medicine', 'Optometry', 'Radiography', 'Paramedic Science',
    'PLAB Preparation', 'USMLE Preparation',
  ],
  'Business': [
    'Business Administration', 'Management', 'Marketing', 'Human Resources',
    'Operations Management', 'Entrepreneurship', 'MBA Programmes',
    'Supply Chain Management', 'International Business', 'Project Management',
    'Digital Marketing', 'Organizational Behavior', 'Business Analytics',
    'Strategic Management', 'Retail Management', 'Hospitality Management',
  ],
  'Finance & Economics': [
    'Finance', 'Economics', 'Accounting', 'Investment Analysis',
    'Financial Modeling', 'CFA Preparation', 'Risk Management',
    'Econometrics', 'Banking', 'Auditing', 'Corporate Finance',
    'Derivatives', 'Portfolio Management', 'Islamic Finance',
    'Financial Reporting', 'Macroeconomics', 'Microeconomics',
  ],
  'Computing & Technology': [
    'Computer Science', 'Data Science', 'Artificial Intelligence',
    'Machine Learning', 'Cybersecurity', 'Software Engineering',
    'Cloud Computing', 'Information Systems', 'Database Management',
    'Web Development', 'Mobile Development', 'Network Engineering',
    'Computer Networks', 'Operating Systems', 'Data Engineering',
    'Deep Learning', 'Natural Language Processing',
  ],
  'Sciences': [
    'Mathematics', 'Statistics', 'Physics', 'Chemistry',
    'Biology', 'Environmental Science', 'Neuroscience',
    'Geology', 'Astrophysics', 'Genetics', 'Marine Biology',
    'Applied Mathematics', 'Linear Algebra', 'Calculus',
    'Organic Chemistry', 'Quantum Mechanics',
  ],
  'Law & Humanities': [
    'Law', 'International Law', 'Psychology', 'Sociology',
    'Political Science', 'Linguistics', 'Architecture', 'Urban Planning',
    'Philosophy', 'History', 'International Relations', 'Education',
    'Anthropology', 'English Literature', 'Media Studies',
    'Social Policy', 'Criminology', 'Public Administration',
  ],
}

const DOMAINS = Object.keys(SUBJECTS_BY_DOMAIN)

const COUNTRY_CODES = [
  { code: '+974', country: 'Qatar' },
  { code: '+965', country: 'Kuwait' },
  { code: '+971', country: 'UAE' },
  { code: '+966', country: 'Saudi Arabia' },
  { code: '+973', country: 'Bahrain' },
  { code: '+968', country: 'Oman' },
  { code: '+20',  country: 'Egypt' },
  { code: '+91',  country: 'India' },
  { code: '+92',  country: 'Pakistan' },
  { code: '+44',  country: 'United Kingdom' },
  { code: '+962', country: 'Jordan' },
  { code: '+961', country: 'Lebanon' },
  { code: '+964', country: 'Iraq' },
  { code: '+967', country: 'Yemen' },
  { code: '+213', country: 'Algeria' },
  { code: '+216', country: 'Tunisia' },
  { code: '+212', country: 'Morocco' },
  { code: '+218', country: 'Libya' },
  { code: '+249', country: 'Sudan' },
  { code: '+880', country: 'Bangladesh' },
  { code: '+94',  country: 'Sri Lanka' },
  { code: '+353', country: 'Ireland' },
  { code: '+49',  country: 'Germany' },
  { code: '+33',  country: 'France' },
  { code: '+31',  country: 'Netherlands' },
  { code: '+39',  country: 'Italy' },
  { code: '+34',  country: 'Spain' },
  { code: '+48',  country: 'Poland' },
  { code: '+41',  country: 'Switzerland' },
  { code: '+46',  country: 'Sweden' },
  { code: '+30',  country: 'Greece' },
  { code: '+90',  country: 'Turkey' },
  { code: '+1',   country: 'USA / Canada' },
  { code: '+55',  country: 'Brazil' },
  { code: '+86',  country: 'China' },
  { code: '+81',  country: 'Japan' },
  { code: '+82',  country: 'South Korea' },
  { code: '+65',  country: 'Singapore' },
  { code: '+60',  country: 'Malaysia' },
  { code: '+61',  country: 'Australia' },
  { code: '+64',  country: 'New Zealand' },
  { code: '+234', country: 'Nigeria' },
  { code: '+27',  country: 'South Africa' },
]

const LEVELS = [
  'Undergraduate (Year 1–3)',
  "Master's (MSc / MA / MEng)",
  'PhD / Doctoral',
  'Professional Certification',
  'A-Level / Foundation',
]

const APPS_SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbyFPaX5STDdtT4X-VPmL7zfYgK8_1a7fpCcYBTlRtGObcxV3G54CUfCSinJjg_qwIAS5Q/exec'

// ─── Helpers ──────────────────────────────────────────────────────────────────

function findDomain(subject: string): string {
  for (const [domain, subjects] of Object.entries(SUBJECTS_BY_DOMAIN)) {
    if (subjects.includes(subject)) return domain
  }
  return ''
}

// ─── FloatField ───────────────────────────────────────────────────────────────

function FloatField({
  id, label, hasValue, focused, isSelect, wrapStyle, children,
}: {
  id?: string
  label: string
  hasValue: boolean
  focused: boolean
  isSelect?: boolean
  wrapStyle?: React.CSSProperties
  children: ReactNode
}) {
  const up = hasValue || focused
  return (
    <div
      className={`fl-wrap${isSelect ? ' fl-sw' : ''}`}
      style={wrapStyle}
    >
      {children}
      <label
        htmlFor={id}
        className={['fl-label', up && 'fl-up', focused && 'fl-act'].filter(Boolean).join(' ')}
      >
        {label}
      </label>
    </div>
  )
}

// ─── Types ────────────────────────────────────────────────────────────────────

interface FormData {
  name: string
  email: string
  countryCode: string
  phoneNumber: string
  domain: string
  subject: string
  customSubject: string
  module: string
  level: string
  university: string
}

const initialForm: FormData = {
  name: '', email: '', countryCode: '', phoneNumber: '',
  domain: '', subject: '', customSubject: '', module: '',
  level: '', university: '',
}

// ─── Component ────────────────────────────────────────────────────────────────

export default function InquiryForm() {
  const [form, setForm] = useState<FormData>(initialForm)
  const [submitted, setSubmitted] = useState(false)
  const [loading, setLoading] = useState(false)
  const [prefilled, setPrefilled] = useState(false)
  const [focused, setFocused] = useState<string | null>(null)
  const [phoneError, setPhoneError] = useState(false)

  const foc = (id: string) => () => setFocused(id)
  const blur = () => setFocused(null)

  useEffect(() => {
    const handler = (e: Event) => {
      const subject = (e as CustomEvent<string>).detail
      const domain = findDomain(subject)
      setForm((f) => ({ ...f, domain, subject, customSubject: '', module: '' }))
      setPrefilled(true)
    }
    window.addEventListener('prefill-subject', handler)
    return () => window.removeEventListener('prefill-subject', handler)
  }, [])

  const subjectsForDomain = form.domain ? (SUBJECTS_BY_DOMAIN[form.domain] ?? []) : []
  const isOther = form.subject === '__other__'
  const subjectActive = !!form.domain

  const handleDomainChange = (domain: string) => {
    setForm((f) => ({ ...f, domain, subject: '', customSubject: '', module: '' }))
    setPrefilled(false)
  }

  const handleSubjectChange = (subject: string) => {
    setForm((f) => ({ ...f, subject, customSubject: '', module: '' }))
    setPrefilled(false)
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!form.phoneNumber.trim()) {
      setPhoneError(true)
      return
    }
    setPhoneError(false)
    setLoading(true)

    const resolvedSubject = isOther ? form.customSubject : form.subject

    // Supabase CRM (insert-only for the public; RLS blocks reading leads back)
    const lead = supabaseConfigured
      ? supabase.from('leads').insert({
          source:  'website',
          name:    form.name.trim(),
          phone:   `${form.countryCode}${form.phoneNumber}`.replace(/\s+/g, ''),
          email:   form.email.trim() || null,
          country: COUNTRY_CODES.find((c) => c.code === form.countryCode)?.country ?? null,
          subject: [resolvedSubject, form.module].filter(Boolean).join(' — ') || null,
          message: [form.domain && `Field: ${form.domain}`, form.level && `Level: ${form.level}`, form.university && `University: ${form.university}`]
            .filter(Boolean).join('\n') || null,
        }).then(({ error }) => { if (error) console.error('Lead insert failed:', error.message) })
      : Promise.resolve()

    try {
      await lead
      await fetch(APPS_SCRIPT_URL, {
        method: 'POST',
        mode: 'no-cors',
        body: JSON.stringify({
          fullName:    form.name,
          email:       form.email,
          countryCode: form.countryCode,
          phone:       form.phoneNumber,
          domain:      form.domain,
          subject:     resolvedSubject,
          module:      form.module,
          level:       form.level,
          university:  form.university,
        }),
      })
      // Meta Pixel (loaded in index.html on the website only).
      const fbq = (window as unknown as { fbq?: (...a: unknown[]) => void }).fbq
      if (typeof fbq === 'function') fbq('track', 'Lead', { content_name: 'Inquiry form' })
    } catch (err) {
      console.error('Submission error:', err)
    } finally {
      setLoading(false)
      setSubmitted(true)
      setForm(initialForm)
      setPrefilled(false)
      setTimeout(() => setSubmitted(false), 5000)
    }
  }

  const c = CONTENT.form

  return (
    <section id="inquiry" style={{ position: 'relative', zIndex: 2, padding: 'clamp(48px, 8vw, 120px) 24px' }}>

      {/* ── CSS ── */}
      <style>{CSS}</style>

      <SectionHeading>{c.heading}</SectionHeading>

      <motion.p
        initial={{ opacity: 0, y: 16 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true }}
        transition={{ duration: 0.5, delay: 0.1 }}
        style={{ textAlign: 'center', color: '#DADAD2', fontSize: '15px', marginBottom: '52px', fontFamily: "'Cairo', sans-serif" }}
      >
        {c.subheading}
      </motion.p>

      <motion.div
        initial={{ opacity: 0, y: 32 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, margin: '-80px' }}
        transition={{ duration: 0.7, ease: 'easeOut' }}
        style={{ maxWidth: '720px', margin: '0 auto' }}
      >
        {/* Card */}
        <div style={{
          background: 'rgba(42,10,20,0.97)',
          backdropFilter: 'blur(40px)',
          border: '1px solid rgba(255,255,255,0.07)',
          borderRadius: '24px',
          padding: 'clamp(28px, 5vw, 52px) clamp(20px, 4vw, 48px)',
        }}>
          <AnimatePresence mode="wait">
            {submitted ? (
              <motion.div
                key="success"
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.45, ease: 'easeOut' }}
                style={{
                  display: 'flex', flexDirection: 'column',
                  alignItems: 'center', textAlign: 'center',
                  padding: '56px 24px', gap: '20px',
                }}
              >
                <div style={{
                  width: '80px', height: '80px', borderRadius: '50%',
                  background: 'rgba(108,198,211,0.07)',
                  border: '1px solid rgba(108,198,211,0.25)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                }}>
                  <CheckCircle size={36} color="#C6F432" strokeWidth={1.5} />
                </div>
                <h3 style={{
                  fontFamily: "'Cairo', sans-serif",
                  fontWeight: 700, fontSize: '22px',
                  letterSpacing: '0.04em', color: '#F2F2EC', margin: 0,
                }}>
                  Inquiry Received
                </h3>
                <p style={{
                  fontFamily: "'Cairo', sans-serif", fontSize: '15px',
                  color: '#DADAD2', lineHeight: 1.65, maxWidth: '360px', margin: 0,
                }}>
                  {c.toast}
                </p>
              </motion.div>
            ) : (
              <motion.form
                key="form"
                onSubmit={handleSubmit}
                noValidate
                className="form-2col"
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2 }}
              >

            {/* ── Full Name ── */}
            <FloatField id="f-name" label="Full Name" hasValue={!!form.name} focused={focused === 'f-name'} wrapStyle={{ gridColumn: '1 / -1' }}>
              <input id="f-name" className="fl-in" type="text" placeholder=" "
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                onFocus={foc('f-name')} onBlur={blur}
              />
            </FloatField>

            {/* ── Email ── */}
            <FloatField id="f-email" label="Email Address" hasValue={!!form.email} focused={focused === 'f-email'} wrapStyle={{ gridColumn: '1 / -1' }}>
              <input id="f-email" className="fl-in" type="email" placeholder=" "
                value={form.email}
                onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                onFocus={foc('f-email')} onBlur={blur}
              />
            </FloatField>

            {/* ── Phone row ── */}
            <div className="phone-row" style={{ gridColumn: '1 / -1', display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <div style={{ display: 'flex', gap: '10px' }}>
                {/* Country code */}
                <FloatField id="f-cc" label="Country Code" hasValue={!!form.countryCode} focused={focused === 'f-cc'} wrapStyle={{ flexShrink: 0 }}>
                  <input id="f-cc" list="cc-list" className="fl-in" type="text"
                    placeholder=" "
                    value={form.countryCode}
                    onChange={(e) => setForm((f) => ({ ...f, countryCode: e.target.value }))}
                    onFocus={foc('f-cc')} onBlur={blur}
                    autoComplete="off"
                    style={{ width: '138px' }}
                  />
                  <datalist id="cc-list">
                    {COUNTRY_CODES.map((cc) => (
                      <option key={`${cc.code}-${cc.country}`} value={cc.code}>{cc.country}</option>
                    ))}
                  </datalist>
                </FloatField>

                {/* Phone number */}
                <FloatField id="f-phone" label="Phone Number" hasValue={!!form.phoneNumber} focused={focused === 'f-phone'} wrapStyle={{ flex: 1 }}>
                  <input id="f-phone" className="fl-in" type="tel" placeholder=" "
                    value={form.phoneNumber}
                    onChange={(e) => { setForm((f) => ({ ...f, phoneNumber: e.target.value })); setPhoneError(false) }}
                    onFocus={foc('f-phone')} onBlur={blur}
                    style={{ width: '100%', borderColor: phoneError ? 'rgba(255,80,80,0.6)' : undefined }}
                  />
                </FloatField>
              </div>
              {phoneError && (
                <p style={{ fontFamily: "'Cairo', sans-serif", fontSize: '12px', color: '#FF6060', margin: '0 0 0 4px' }}>
                  A phone number is required to continue.
                </p>
              )}
            </div>

            {/* ── Divider ── */}
            <div style={{ gridColumn: '1 / -1', height: '1px', background: 'rgba(255,255,255,0.05)', margin: '6px 0' }} />

            {/* ── Domain ── */}
            <FloatField id="f-domain" label="Academic Domain" hasValue={!!form.domain} focused={focused === 'f-domain'} isSelect>
              <select id="f-domain" className="fl-in fl-sel"
                value={form.domain}
                onChange={(e) => handleDomainChange(e.target.value)}
                onFocus={foc('f-domain')} onBlur={blur}
              >
                <option value=""> </option>
                {DOMAINS.map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
            </FloatField>

            {/* ── Subject ── */}
            <FloatField
              id="f-subject"
              label={prefilled ? 'Subject / Major ✦' : 'Subject / Major'}
              hasValue={!!form.subject}
              focused={focused === 'f-subject'}
              isSelect
            >
              <select id="f-subject" className={`fl-in fl-sel${prefilled ? ' prefilled' : ''}`}
                value={form.subject}
                onChange={(e) => handleSubjectChange(e.target.value)}
                onFocus={foc('f-subject')} onBlur={blur}
                disabled={!subjectActive}
                style={{ opacity: subjectActive ? 1 : 0.38, cursor: subjectActive ? 'pointer' : 'not-allowed' }}
              >
                <option value=""> </option>
                {subjectsForDomain.map((s) => <option key={s} value={s}>{s}</option>)}
                {subjectActive && <option value="__other__">My subject is not listed…</option>}
              </select>
            </FloatField>

            {/* ── "Not listed" custom subject ── */}
            <AnimatePresence>
              {isOther && (
                <motion.div
                  key="custom"
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={{ duration: 0.28, ease: 'easeOut' }}
                  style={{ gridColumn: '1 / -1', overflow: 'hidden' }}
                >
                  <div style={{
                    background: 'rgba(108,198,211,0.04)',
                    border: '1px solid rgba(108,198,211,0.2)',
                    borderRadius: '14px',
                    padding: '18px 20px 14px',
                  }}>
                    <FloatField id="f-custom" label="Describe Your Subject" hasValue={!!form.customSubject} focused={focused === 'f-custom'}>
                      <input id="f-custom" className="fl-in" type="text"
                        placeholder=" "
                        value={form.customSubject}
                        onChange={(e) => setForm((f) => ({ ...f, customSubject: e.target.value }))}
                        onFocus={foc('f-custom')} onBlur={blur}
                        style={{ background: 'rgba(108,198,211,0.03)', borderColor: 'rgba(108,198,211,0.2)' }}
                      />
                    </FloatField>
                    <p style={{ fontFamily: "'Cairo', sans-serif", fontSize: '12px', color: '#8A8A85', marginTop: '8px' }}>
                      We cover 200+ disciplines — we'll confirm availability within 24 hours.
                    </p>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* ── Module ── */}
            <AnimatePresence>
              {form.subject && (
                <motion.div
                  key="module"
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={{ duration: 0.28, ease: 'easeOut' }}
                  style={{ gridColumn: '1 / -1', overflow: 'hidden' }}
                >
                  <FloatField id="f-module" label="Module / Course Name (optional)" hasValue={!!form.module} focused={focused === 'f-module'}>
                    <input id="f-module" className="fl-in" type="text"
                      placeholder=" "
                      value={form.module}
                      onChange={(e) => setForm((f) => ({ ...f, module: e.target.value }))}
                      onFocus={foc('f-module')} onBlur={blur}
                    />
                  </FloatField>
                </motion.div>
              )}
            </AnimatePresence>

            {/* ── Divider ── */}
            <div style={{ gridColumn: '1 / -1', height: '1px', background: 'rgba(255,255,255,0.05)', margin: '6px 0' }} />

            {/* ── Level ── */}
            <FloatField id="f-level" label="Level of Study" hasValue={!!form.level} focused={focused === 'f-level'} isSelect>
              <select id="f-level" className="fl-in fl-sel"
                value={form.level}
                onChange={(e) => setForm((f) => ({ ...f, level: e.target.value }))}
                onFocus={foc('f-level')} onBlur={blur}
              >
                <option value=""> </option>
                {LEVELS.map((l) => <option key={l} value={l}>{l}</option>)}
              </select>
            </FloatField>

            {/* ── University ── */}
            <FloatField id="f-uni" label="University / Institution" hasValue={!!form.university} focused={focused === 'f-uni'}>
              <input id="f-uni" className="fl-in" type="text" placeholder=" "
                value={form.university}
                onChange={(e) => setForm((f) => ({ ...f, university: e.target.value }))}
                onFocus={foc('f-uni')} onBlur={blur}
              />
            </FloatField>

            {/* ── Submit ── */}
            <div style={{ gridColumn: '1 / -1', marginTop: '8px' }}>
              <NeonButton type="submit" variant="solid" fullWidth disabled={loading}>
                {loading ? 'Sending…' : c.submit}
              </NeonButton>
            </div>

              </motion.form>
            )}
          </AnimatePresence>
        </div>
      </motion.div>
    </section>
  )
}

// ─── CSS ──────────────────────────────────────────────────────────────────────

const CSS = `
  /* 2-col form grid */
  .form-2col {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 20px;
  }
  @media (max-width: 540px) {
    .form-2col { grid-template-columns: 1fr; }
    .phone-row { flex-direction: column !important; }
    .phone-row input[style*="138px"] { width: 100% !important; }
  }

  /* Float field wrapper */
  .fl-wrap { position: relative; }

  /* Input / select base */
  .fl-in {
    width: 100%;
    box-sizing: border-box;
    padding: 26px 16px 10px;
    background: rgba(255,255,255,0.03);
    border: 1.5px solid rgba(255,255,255,0.09);
    border-radius: 14px;
    color: #F2F2EC;
    font-size: 15px;
    font-family: 'Cairo', sans-serif;
    font-weight: 400;
    outline: none;
    appearance: none;
    -webkit-appearance: none;
    transition: border-color 0.22s ease, box-shadow 0.22s ease, background 0.22s ease;
  }

  .fl-in:focus {
    border-color: rgba(108,198,211,0.55);
    box-shadow: 0 0 0 3px rgba(108,198,211,0.08);
    background: rgba(108,198,211,0.025);
  }

  .fl-in.prefilled {
    border-color: rgba(108,198,211,0.45);
    box-shadow: 0 0 0 3px rgba(108,198,211,0.08);
  }

  /* Select needs right padding for arrow */
  .fl-sel { padding-right: 36px; cursor: pointer; }

  /* Floating label */
  .fl-label {
    position: absolute;
    left: 16px;
    top: 50%;
    transform: translateY(-50%);
    font-size: 14px;
    font-family: 'Cairo', sans-serif;
    font-weight: 400;
    color: #8A8A85;
    letter-spacing: 0;
    pointer-events: none;
    z-index: 1;
    line-height: 1;
    background: transparent;
    padding: 0;
    transition:
      top 0.22s ease,
      font-size 0.22s ease,
      color 0.22s ease,
      letter-spacing 0.2s ease,
      font-weight 0.18s ease,
      background 0.22s ease,
      padding 0.22s ease;
  }

  /* Floated up */
  .fl-label.fl-up {
    top: 0;
    font-size: 10.5px;
    font-weight: 700;
    letter-spacing: 0.09em;
    text-transform: uppercase;
    color: #8A8A85;
    background: rgb(42,10,20);
    padding: 0 6px;
  }

  /* Floated + focused = lime */
  .fl-label.fl-up.fl-act {
    color: #C6F432;
  }

  /* Custom select chevron */
  .fl-sw::after {
    content: '';
    position: absolute;
    right: 15px;
    top: calc(50% + 4px);
    width: 0; height: 0;
    border-left: 5px solid transparent;
    border-right: 5px solid transparent;
    border-top: 6px solid rgba(255,255,255,0.2);
    pointer-events: none;
    transition: border-top-color 0.2s ease;
  }

  .fl-sw:focus-within::after {
    border-top-color: #C6F432;
  }
`
