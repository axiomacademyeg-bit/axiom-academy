import { ArrowLeft, BookOpen, CalendarCheck, Check, ChevronRight, FileText, GraduationCap, MessageCircle, Target } from 'lucide-react'
import Background from '../components/Background'
import NeonButton from '../components/NeonButton'
import { CONTENT } from '../content'
import { WHATSAPP, whatsappUrl } from '../config'
import { Link } from '../lib/router'
import { DISCIPLINES_DATA, getSubjectBySlug, slugifySubject } from '../lib/subjects'
import Footer from './Footer'
import FloatingWhatsApp from './FloatingWhatsApp'

export default function SubjectPage({ slug, locale = 'en' }: { slug: string; locale?: 'en' | 'ar' }) {
  const isAr = locale === 'ar'
  const subject = getSubjectBySlug(slug)
  const homePath = isAr ? '/ar' : '/'
  const prefix = isAr ? '/ar/subjects' : '/subjects'

  if (!subject) {
    return (
      <div dir={isAr ? 'rtl' : 'ltr'} lang={locale} style={{ position: 'relative', minHeight: '100vh', background: '#2A0A14', color: '#F2F2EC' }}>
        <Background />
        <main style={{ position: 'relative', zIndex: 2, maxWidth: '860px', margin: '0 auto', padding: '120px 24px 80px', textAlign: 'center' }}>
          <h1 style={{ fontFamily: "'Cairo', sans-serif", fontWeight: 800, fontSize: 'clamp(28px, 4vw, 44px)', marginBottom: '16px' }}>
            {isAr ? 'المادة غير موجودة' : 'Subject Not Found'}
          </h1>
          <p style={{ fontFamily: "'Cairo', sans-serif", fontSize: '16px', color: '#DADAD2', marginBottom: '28px' }}>
            {isAr ? 'تصفح جميع التخصصات الجامعية المتاحة في الصفحة الرئيسية.' : 'Explore all available academic domains and university subjects on our homepage.'}
          </p>
          <NeonButton variant="solid" href={homePath}>
            {isAr ? 'العودة للصفحة الرئيسية' : 'Back to Homepage'}
          </NeonButton>
        </main>
        <Footer />
      </div>
    )
  }

  const displayName = isAr ? subject.nameAr : subject.name
  const domainName = isAr ? subject.domainLabelAr : subject.domainLabel
  const description = isAr ? subject.descriptionAr : subject.description
  const tagline = isAr ? subject.taglineAr : subject.tagline
  const domainObj = DISCIPLINES_DATA.find((d) => d.id === subject.domainId)
  const relatedEntries = subject.relatedSlugs
    .map((s) => getSubjectBySlug(s))
    .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry))

  const waMessage = isAr
    ? `مرحباً أكسيوم أكاديمي، أبحث عن مدرس خصوصي (1-on-1) في مادة ${subject.nameAr} (${subject.name}).`
    : `Hi Axiom Academy, I'm looking for a 1-on-1 university tutor for ${subject.name}.`

  const highlights = isAr
    ? [
        { icon: <BookOpen size={20} />, title: 'حصص مباشرة فردية (1-on-1)', body: 'شرح مخصص لمنهج جامعتك خطوة بخطوة مع متخصصين يتحدثون العربية والإنجليزية.' },
        { icon: <FileText size={20} />, title: 'مساعدة في الواجبات والمشاريع', body: 'توجيه أكاديمي منهجي في التقارير، المشاريع الفصلية، ومشاريع التخرج والماجستير.' },
        { icon: <Target size={20} />, title: 'مراجعة الاختبارات وحل التجميعات', body: 'خطط مراجعة منظمة وتدريب عملي على أسئلة السنوات السابقة (Past Papers).' },
        { icon: <GraduationCap size={20} />, title: 'تسجيل وملخص مكتوب بعد كل حصة', body: 'تحصل بعد كل جلسة على تسجيل الفيديو الكامل وملخص مكتوب للملاحظات.' },
      ]
    : [
        { icon: <BookOpen size={20} />, title: '1-on-1 Live Sessions', body: 'Bespoke live tutorials built around your exact university module and lecture slides.' },
        { icon: <FileText size={20} />, title: 'Coursework & Capstone Guidance', body: 'Structured academic mentorship for problem sets, lab reports, dissertations, and final-year projects.' },
        { icon: <Target size={20} />, title: 'Past-Paper Exam Preparation', body: 'Targeted exam walkthroughs, timed mock practice, and marking-criteria alignment.' },
        { icon: <GraduationCap size={20} />, title: 'Recording & Written Notes Included', body: 'Every class includes the full session recording and structured written notes for revision.' },
      ]

  return (
    <div dir={isAr ? 'rtl' : 'ltr'} lang={locale} style={{ position: 'relative', minHeight: '100vh', background: '#2A0A14', color: '#F2F2EC' }}>
      <Background />

      {/* Top Navigation Bar */}
      <header
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 40,
          background: 'rgba(42,10,20,0.86)',
          backdropFilter: 'blur(16px)',
          borderBottom: '1px solid rgba(108,198,211,0.14)',
          padding: '14px 24px',
        }}
      >
        <div style={{ maxWidth: '1160px', margin: '0 auto', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '16px', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
            <Link
              href={homePath}
              style={{
                display: 'inline-flex', alignItems: 'center', gap: '8px',
                color: '#C6F432', textDecoration: 'none', fontFamily: "'Cairo', sans-serif",
                fontWeight: 700, fontSize: '14px',
              }}
            >
              <ArrowLeft size={16} style={{ transform: isAr ? 'scaleX(-1)' : undefined }} />
              {isAr ? 'الرئيسية' : 'Home'}
            </Link>
            <span style={{ color: 'rgba(246,244,245,0.28)' }}>/</span>
            <Link
              href={`${prefix}/${subject.domainSlug}`}
              style={{
                color: '#DADAD2', textDecoration: 'none', fontFamily: "'Cairo', sans-serif",
                fontWeight: 600, fontSize: '13px',
              }}
            >
              {domainName}
            </Link>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <Link
              href={isAr ? `/subjects/${subject.slug}` : `/ar/subjects/${subject.slug}`}
              style={{
                fontFamily: "'Cairo', sans-serif", fontWeight: 700, fontSize: '13px',
                color: '#F2F2EC', textDecoration: 'none', padding: '6px 14px',
                borderRadius: '999px', border: '1px solid rgba(108,198,211,0.28)',
                background: 'rgba(108,198,211,0.08)',
              }}
            >
              {isAr ? 'English' : 'العربية'}
            </Link>
            <NeonButton variant="solid" href={CONTENT.nav.ctaHref}>
              <CalendarCheck size={15} />
              {isAr ? 'احجز حصة' : CONTENT.nav.cta}
            </NeonButton>
          </div>
        </div>
      </header>

      <main style={{ position: 'relative', zIndex: 2, maxWidth: '1100px', margin: '0 auto', padding: 'clamp(44px, 6vw, 84px) 24px 80px' }}>
        {/* Hero Card */}
        <section
          className="glass-card"
          style={{
            padding: 'clamp(28px, 5vw, 52px)',
            borderRadius: '22px',
            border: '1px solid rgba(108,198,211,0.22)',
            background: 'linear-gradient(155deg, rgba(58, 58, 56,0.72) 0%, rgba(42,10,20,0.88) 100%)',
            marginBottom: '40px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap', marginBottom: '18px' }}>
            <span
              style={{
                display: 'inline-flex', alignItems: 'center', gap: '8px',
                background: '#3A3A38', color: '#fff', fontWeight: 800, fontSize: '12px',
                letterSpacing: '0.12em', padding: '7px 16px', borderRadius: '100px',
                textTransform: 'uppercase',
              }}
            >
              {isAr ? 'حصص مباشرة · 1-ON-1' : 'LIVE 1-ON-1 TUTORING'}
            </span>
            <span
              style={{
                fontFamily: "'IBM Plex Mono', monospace", fontSize: '12px',
                letterSpacing: '0.12em', color: '#C6F432', textTransform: 'uppercase',
              }}
            >
              {tagline}
            </span>
          </div>

          <h1
            style={{
              fontFamily: "'Cairo', sans-serif",
              fontWeight: 800,
              fontSize: 'clamp(30px, 4.5vw, 54px)',
              lineHeight: 1.12,
              color: '#F2F2EC',
              marginBottom: '18px',
            }}
          >
            {isAr
              ? `مدرس خصوصي ${displayName} — لبريطانيا ودول الخليج`
              : `${subject.name} Tutor — UK & Gulf Universities`}
          </h1>

          <p
            style={{
              fontFamily: "'Cairo', sans-serif",
              fontSize: 'clamp(15px, 1.4vw, 18px)',
              lineHeight: 1.75,
              color: '#E3CCD3',
              maxWidth: '780px',
              marginBottom: '28px',
            }}
          >
            {description}
          </p>

          {/* Primary CTAs */}
          <div style={{ display: 'flex', gap: '14px', flexWrap: 'wrap', marginBottom: '26px' }}>
            <NeonButton variant="solid" href={whatsappUrl(WHATSAPP.QATAR, waMessage)}>
              <MessageCircle size={17} />
              {isAr ? 'تواصل عبر واتساب الآن' : 'Chat on WhatsApp'}
            </NeonButton>
            <NeonButton variant="outline" href={CONTENT.hero.ctaPrimaryHref}>
              <CalendarCheck size={17} />
              {isAr ? 'احجز حصة مباشرة' : 'Book a Session'}
            </NeonButton>
          </div>

          {/* Proof bullets */}
          <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexWrap: 'wrap', gap: '12px 24px' }}>
            {(isAr
              ? ['متخصصون يتحدثون العربية والإنجليزية', 'تسجيل وملخص مكتوب بعد كل حصة', 'بريطانيا · قطر · الكويت · الإمارات · السعودية · البحرين · عُمان']
              : ['Arabic- & English-speaking university specialists', 'Recording & written notes after every class', 'UK · Qatar · Kuwait · UAE · KSA · Bahrain · Oman']
            ).map((item) => (
              <li key={item} style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', fontFamily: "'Cairo', sans-serif", fontSize: '13.5px', fontWeight: 600, color: '#F2F2EC' }}>
                <Check size={16} color="#C6F432" strokeWidth={3} />
                {item}
              </li>
            ))}
          </ul>
        </section>

        {/* How We Support You in This Subject */}
        <section style={{ marginBottom: '44px' }}>
          <h2 style={{ fontFamily: "'Cairo', sans-serif", fontWeight: 800, fontSize: 'clamp(22px, 3vw, 30px)', color: '#F2F2EC', marginBottom: '20px' }}>
            {isAr ? `كيف نساعدك في ${displayName}؟` : `How We Support Your ${subject.name} Studies`}
          </h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '18px' }}>
            {highlights.map((h) => (
              <div
                key={h.title}
                className="glass-card"
                style={{
                  padding: '24px',
                  borderRadius: '16px',
                  border: '1px solid rgba(108,198,211,0.14)',
                  background: 'rgba(255,255,255,0.025)',
                }}
              >
                <div style={{ width: '42px', height: '42px', borderRadius: '12px', background: 'rgba(108,198,211,0.1)', border: '1px solid rgba(108,198,211,0.25)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#C6F432', marginBottom: '14px' }}>
                  {h.icon}
                </div>
                <h3 style={{ fontFamily: "'Cairo', sans-serif", fontWeight: 700, fontSize: '17px', color: '#F2F2EC', marginBottom: '8px' }}>
                  {h.title}
                </h3>
                <p style={{ fontFamily: "'Cairo', sans-serif", fontSize: '14px', lineHeight: 1.65, color: '#DADAD2', margin: 0 }}>
                  {h.body}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* Regional WhatsApp Direct Contact */}
        <section
          className="glass-card"
          style={{
            padding: '28px 32px',
            borderRadius: '18px',
            border: '1px solid rgba(108,198,211,0.16)',
            background: 'rgba(255,255,255,0.02)',
            marginBottom: '44px',
          }}
        >
          <h2 style={{ fontFamily: "'Cairo', sans-serif", fontWeight: 700, fontSize: '20px', color: '#F2F2EC', marginBottom: '8px' }}>
            {isAr ? 'تواصل مباشر عبر واتساب حسب منطقتك' : 'Direct WhatsApp Support by Region'}
          </h2>
          <p style={{ fontFamily: "'Cairo', sans-serif", fontSize: '14px', color: '#DADAD2', marginBottom: '18px' }}>
            {isAr
              ? 'أرسل اسم المادة أو ملف المقرر وسنقوم بتنسيق حصتك خلال أقل من 24 ساعة.'
              : 'Send your module name or syllabus and our academic team will match you within 24 hours.'}
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
            {CONTENT.contact.offices.map((office) => (
              <a
                key={office.country}
                href={whatsappUrl(WHATSAPP[office.whatsappKey], waMessage)}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: '8px',
                  padding: '10px 18px', borderRadius: '12px',
                  border: '1px solid rgba(108,198,211,0.28)',
                  background: 'rgba(108,198,211,0.08)',
                  color: '#F2F2EC', textDecoration: 'none',
                  fontFamily: "'Cairo', sans-serif", fontWeight: 600, fontSize: '14px',
                }}
              >
                <span>{office.flag}</span>
                <span>{office.country}</span>
                <MessageCircle size={15} color="#C6F432" />
              </a>
            ))}
          </div>
        </section>

        {/* If this is a domain page, list all fields in the domain */}
        {subject.isDomain && domainObj && (
          <section style={{ marginBottom: '44px' }}>
            <h2 style={{ fontFamily: "'Cairo', sans-serif", fontWeight: 800, fontSize: '22px', color: '#F2F2EC', marginBottom: '16px' }}>
              {isAr ? `جميع مواد وتخصصات ${displayName}` : `All ${subject.name} Subjects We Cover`}
            </h2>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
              {domainObj.fields.map((field) => {
                const fSlug = slugifySubject(field)
                const fEntry = getSubjectBySlug(fSlug)
                const label = isAr && fEntry ? fEntry.nameAr : field
                return (
                  <Link
                    key={fSlug}
                    href={`${prefix}/${fSlug}`}
                    style={{
                      display: 'inline-flex', alignItems: 'center', gap: '6px',
                      padding: '8px 16px', borderRadius: '100px',
                      border: '1px solid rgba(108,198,211,0.25)',
                      background: 'rgba(108,198,211,0.06)',
                      color: '#F2F2EC', textDecoration: 'none',
                      fontFamily: "'Cairo', sans-serif", fontWeight: 500, fontSize: '13.5px',
                    }}
                  >
                    {label}
                    <ChevronRight size={13} color="#C6F432" style={{ transform: isAr ? 'scaleX(-1)' : undefined }} />
                  </Link>
                )
              })}
            </div>
          </section>
        )}

        {/* Related Subjects & Internal Links */}
        <section style={{ marginBottom: '36px' }}>
          <h2 style={{ fontFamily: "'Cairo', sans-serif", fontWeight: 700, fontSize: '20px', color: '#F2F2EC', marginBottom: '14px' }}>
            {isAr ? 'مواد وتخصصات ذات صلة' : 'Related University Subjects'}
          </h2>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', marginBottom: '28px' }}>
            {relatedEntries.map((rel) => (
              <Link
                key={rel.slug}
                href={`${prefix}/${rel.slug}`}
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: '6px',
                  padding: '8px 16px', borderRadius: '100px',
                  border: '1px solid rgba(246,244,245,0.2)',
                  background: 'rgba(246,244,245,0.05)',
                  color: '#E3CCD3', textDecoration: 'none',
                  fontFamily: "'Cairo', sans-serif", fontWeight: 500, fontSize: '13.5px',
                }}
              >
                {isAr ? rel.nameAr : rel.name}
                <ChevronRight size={13} color="#C6F432" style={{ transform: isAr ? 'scaleX(-1)' : undefined }} />
              </Link>
            ))}
          </div>

          <h3 style={{ fontFamily: "'Cairo', sans-serif", fontWeight: 600, fontSize: '14px', letterSpacing: '0.08em', textTransform: 'uppercase', color: '#8A8A85', marginBottom: '12px' }}>
            {isAr ? 'تصفح جميع المجالات الأكاديمية' : 'Browse All Academic Domains'}
          </h3>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
            {DISCIPLINES_DATA.map((d) => (
              <Link
                key={d.slug}
                href={`${prefix}/${d.slug}`}
                style={{
                  padding: '7px 14px', borderRadius: '100px',
                  border: '1px solid rgba(108,198,211,0.2)',
                  color: '#C6F432', textDecoration: 'none',
                  fontFamily: "'Cairo', sans-serif", fontWeight: 600, fontSize: '13px',
                }}
              >
                {isAr ? d.labelAr : d.label}
              </Link>
            ))}
            <Link
              href={homePath}
              style={{
                padding: '7px 14px', borderRadius: '100px',
                border: '1px solid rgba(246,244,245,0.25)',
                color: '#F2F2EC', textDecoration: 'none',
                fontFamily: "'Cairo', sans-serif", fontWeight: 600, fontSize: '13px',
              }}
            >
              {isAr ? 'العودة للصفحة الرئيسية ←' : '← Back to Axiom Academy Home'}
            </Link>
          </div>
        </section>
      </main>

      <Footer />
      <FloatingWhatsApp />
    </div>
  )
}
