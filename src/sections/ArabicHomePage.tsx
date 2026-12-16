import { BookOpen, CalendarCheck, Check, ChevronRight, FileText, GraduationCap, Layers, MessageCircle, Smartphone, Target } from 'lucide-react'
import Background from '../components/Background'
import NeonButton from '../components/NeonButton'
import { CONTENT } from '../content'
import { WHATSAPP, whatsappUrl } from '../config'
import { Link } from '../lib/router'
import { DISCIPLINES_DATA, getSubjectBySlug, slugifySubject } from '../lib/subjects'
import Footer from './Footer'
import FloatingWhatsApp from './FloatingWhatsApp'

const AR_SERVICES = [
  {
    icon: <BookOpen size={24} />,
    title: 'حصص جامعية مباشرة (1-on-1)',
    description: 'جلسات فردية مباشرة لطلاب البكالوريوس والماجستير تغطي المحاضرات الأسبوعية، وشرح المفاهيم المعقدة، وحل الاختبارات السابقة وفق منهج جامعتك.',
    photoAvif: '/images/services/tutoring.avif',
    photoWebp: '/images/services/tutoring.webp',
    width: 800,
    height: 533,
  },
  {
    icon: <FileText size={24} />,
    title: 'المساعدة في الواجبات والأبحاث',
    description: 'توجيه أكاديمي متخصص في التقارير والأبحاث وحل المسائل، مع ضمان الالتزام بمعايير التقييم والتوثيق الأكاديمي في جامعتك.',
    photoAvif: '/images/services/assignment.avif',
    photoWebp: '/images/services/assignment.webp',
    width: 800,
    height: 533,
  },
  {
    icon: <Layers size={24} />,
    title: 'مشاريع التخرج (Capstone)',
    description: 'دعم متكامل من الفكرة والمقترح البحثي وحتى التسليم النهائي والعرض التقديمي، خاصة في تخصصات الهندسة وإدارة الأعمال والحاسب.',
    photoAvif: '/images/services/capstone.avif',
    photoWebp: '/images/services/capstone.webp',
    width: 800,
    height: 796,
  },
  {
    icon: <GraduationCap size={24} />,
    title: 'رسائل الماجستير والدراسات العليا',
    description: 'إشراف ومرافقة أكاديمية في رسائل الماجستير — منهجية البحث، التحليل الإحصائي، مراجعة الأدبيات، والكتابة الأكاديمية.',
    photoAvif: '/images/services/msc.avif',
    photoWebp: '/images/services/msc.webp',
    width: 800,
    height: 533,
  },
  {
    icon: <Target size={24} />,
    title: 'المراجعة النهائية والتحضير للاختبارات',
    description: 'خطط مراجعة مركزة، وتدريب عملي على اختبارات السنوات السابقة (Past Papers) لبناء الثقة وإتقان طريقة الحل.',
    photoAvif: '/images/services/exam.avif',
    photoWebp: '/images/services/exam.webp',
    width: 800,
    height: 533,
  },
]

const AR_FAQS = [
  {
    q: 'كيف يتم تحديد الأسعار؟',
    a: 'نوفر خيارات مرنة حسب احتياجك — حصص فردية بالساعة، أو باقات متابعة شهرية، أو دعم مخصص للمشاريع. تواصل معنا عبر واتساب أو أرسل طلبك لتحصل على عرض مناسب خلال أقل من 24 ساعة بدون أي رسوم خفية.',
  },
  {
    q: 'هل بياناتي وملفاتي سرية بالكامل؟',
    a: 'نعم بالتأكيد. الخصوصية والسرية التامة أساس عملنا؛ لا نشارك بياناتك أو ملفاتك الدراسية مع أي طرف، وجميع قنوات التواصل الخاصة بك محمية وسرية.',
  },
  {
    q: 'هل الشرح متاح باللغتين العربية والإنجليزية؟',
    a: 'نعم، فريقنا يضم نخبة من المتخصصين المتحدثين بالعربية والإنجليزية بطلاقة لخدمة الطلاب في قطر والكويت والإمارات والسعودية والبحرين وعُمان وبريطانيا، حيث نشرح المصطلحات باللغة الإنجليزية مع توضيح المفاهيم بالعربية حسب تفضيلك.',
  },
  {
    q: 'كم يستغرق البدء وتنسيق الحصة؟',
    a: 'يتم تنسيق الحصة مع المتخصص المناسب خلال أقل من 24 ساعة من تواصلك معنا، كما نوفر استجابة سريعة للحالات المستعجلة قبل الاختبارات والتسليمات.',
  },
  {
    q: 'هل تغطون منهج جامعتي تحديداً؟',
    a: 'نعم، نصمم كل حصة بناءً على ملفات المقرر (Syllabus & Slides) الخاصة بجامعتك في بريطانيا (مثل Imperial, UCL, KCL, Manchester, Edinburgh) أو دول الخليج (جامعة قطر، جامعة الكويت، جامعة خليفة، جامعة الملك فهد، وغيرها).',
  },
  {
    q: 'كيف تُعقد الحصص الأونلاين؟',
    a: 'تُعقد الحصص مباشرة عبر Zoom مع سبورة تفاعلية ومشاركة للشاشة، وتحصل بعد كل حصة على تسجيل الفيديو الكامل وملخص مكتوب للملاحظات.',
  },
]

export default function ArabicHomePage() {
  const waMsg = 'مرحباً أكسيوم أكاديمي، أود الاستفسار عن حجز حصة جامعية مباشرة (1-on-1).'

  return (
    <div dir="rtl" lang="ar" style={{ position: 'relative', minHeight: '100vh', background: '#1C1C1C', color: '#F2F2EC' }}>
      <Background />

      {/* Arabic Navbar */}
      <header
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 50,
          background: 'rgba(42,10,20,0.88)',
          backdropFilter: 'blur(18px)',
          borderBottom: '1px solid rgba(108,198,211,0.14)',
          padding: '14px 24px',
        }}
      >
        <div style={{ maxWidth: '1200px', margin: '0 auto', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '16px', flexWrap: 'wrap' }}>
          <Link href="/ar" style={{ display: 'flex', alignItems: 'center', gap: '12px', textDecoration: 'none' }} aria-label="أكسيوم أكاديمي">
            <svg width="36" height="36" viewBox="0 0 64 64" aria-hidden>
              <rect width="64" height="64" rx="8" fill="#F2F2EC" />
              <path d="M19.5 50V14H34a10.5 10.5 0 0 1 0 21H19.5" fill="none" stroke="#3A3A38" strokeWidth="7" />
              <path d="M36 46l7 7 13-16" fill="none" stroke="#3A3A38" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.1 }}>
              <span style={{ fontFamily: "'Cairo', sans-serif", fontWeight: 800, fontSize: '19px', color: '#F2F2EC' }}>أكسيوم أكاديمي</span>
              <span style={{ fontFamily: "'IBM Plex Mono', monospace", fontWeight: 500, fontSize: '9.5px', letterSpacing: '0.2em', color: '#C6F432' }}>ACADEMY ACADEMY</span>
            </span>
          </Link>

          <nav style={{ display: 'flex', alignItems: 'center', gap: '18px', flexWrap: 'wrap' }}>
            <a href="#services" style={{ color: '#DADAD2', textDecoration: 'none', fontWeight: 600, fontSize: '14px' }}>الخدمات</a>
            <a href="#subjects" style={{ color: '#DADAD2', textDecoration: 'none', fontWeight: 600, fontSize: '14px' }}>التخصصات</a>
            <a href="#faq" style={{ color: '#DADAD2', textDecoration: 'none', fontWeight: 600, fontSize: '14px' }}>الأسئلة الشائعة</a>
            <a href="#contact" style={{ color: '#DADAD2', textDecoration: 'none', fontWeight: 600, fontSize: '14px' }}>تواصل معنا</a>
            <Link href="/" style={{ color: '#C6F432', textDecoration: 'none', fontWeight: 700, fontSize: '14px', padding: '5px 12px', borderRadius: '999px', border: '1px solid rgba(108,198,211,0.3)' }}>
              English
            </Link>
            <a href="/app" style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', color: '#C6F432', textDecoration: 'none', fontWeight: 600, fontSize: '14px' }}>
              <Smartphone size={16} aria-hidden /> التطبيق
            </a>
            <a href="/login" style={{ color: '#F2F2EC', textDecoration: 'none', fontWeight: 600, fontSize: '14px' }}>دخول</a>
            <NeonButton variant="solid" href={CONTENT.nav.ctaHref}>
              احجز حصة
            </NeonButton>
          </nav>
        </div>
      </header>

      <main style={{ position: 'relative', zIndex: 2 }}>
        {/* Arabic Hero */}
        <section
          style={{
            position: 'relative',
            padding: 'clamp(56px, 8vw, 96px) 24px',
            background: '#3A3A38',
            backgroundImage: 'repeating-linear-gradient(to bottom, transparent 0 31px, rgba(246,244,245,0.09) 31px 32px)',
            borderBottom: '1px solid rgba(246,244,245,0.18)',
          }}
        >
          <div
            style={{
              maxWidth: '1240px',
              margin: '0 auto',
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 420px), 1fr))',
              alignItems: 'center',
              gap: '48px',
            }}
          >
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap', marginBottom: '20px' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', background: '#3A3A38', color: '#fff', fontWeight: 800, fontSize: '13px', padding: '8px 18px', borderRadius: '100px' }}>
                  حصص مباشرة · 1-ON-1
                </span>
                <span style={{ fontFamily: "'Cairo', sans-serif", fontWeight: 600, fontSize: '13px', color: '#C6F432' }}>
                  بريطانيا · قطر · الكويت · الإمارات · السعودية · أونلاين
                </span>
              </div>

              <h1
                style={{
                  fontFamily: "'Cairo', sans-serif",
                  fontWeight: 800,
                  fontSize: 'clamp(38px, 5.4vw, 68px)',
                  lineHeight: 1.15,
                  color: '#F2F2EC',
                  marginBottom: '18px',
                }}
              >
                تعلّم مباشرة، وأنجز بإتقان.
              </h1>

              <p
                style={{
                  fontFamily: "'Cairo', sans-serif",
                  fontSize: 'clamp(16px, 1.4vw, 19px)',
                  lineHeight: 1.8,
                  color: 'rgba(246,244,245,0.88)',
                  maxWidth: '580px',
                  marginBottom: '28px',
                }}
              >
                حصص جامعية فردية مباشرة (1-on-1) مع نخبة من المتخصصين المتحدثين بالعربية والإنجليزية، مصممة خصيصاً لمنهج جامعتك في بريطانيا ودول الخليج — مع تسجيل كامل وملخص مكتوب بعد كل حصة.
              </p>

              <div style={{ display: 'flex', gap: '14px', flexWrap: 'wrap', marginBottom: '26px' }}>
                <NeonButton variant="solid" href={CONTENT.hero.ctaPrimaryHref}>
                  <CalendarCheck size={17} />
                  احجز حصة الآن
                </NeonButton>
                <NeonButton variant="outline" href={whatsappUrl(WHATSAPP.QATAR, waMsg)}>
                  <MessageCircle size={17} />
                  تواصل عبر واتساب
                </NeonButton>
              </div>

              <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexWrap: 'wrap', gap: '12px 22px' }}>
                <li style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', fontSize: '14px', fontWeight: 600 }}>
                  <Check size={17} color="#C6F432" strokeWidth={3} />
                  تسجيل الفيديو وملخص مكتوب بعد كل حصة
                </li>
                <li style={{ fontSize: '13px', color: 'rgba(246,244,245,0.75)' }}>
                  UK · Qatar · Kuwait · UAE · KSA · Bahrain · Oman
                </li>
              </ul>
            </div>

            <div style={{ justifySelf: 'center', width: 'min(100%, 420px)' }}>
              <div style={{ background: '#fff', padding: '12px 12px 46px', borderRadius: '6px', boxShadow: '0 32px 64px rgba(25,4,10,0.5)' }}>
                <div style={{ position: 'relative', overflow: 'hidden', aspectRatio: '3 / 3.7', background: '#2A0A14' }}>
                  <picture style={{ display: 'block', width: '100%', height: '100%' }}>
                    <source srcSet="/images/hero/main.avif" type="image/avif" />
                    <source srcSet="/images/hero/main.webp" type="image/webp" />
                    <img
                      src="/images/hero/main.webp"
                      alt="طلاب جامعيون مع دفتر ملاحظات مشروح"
                      width={900}
                      height={1200}
                      loading="eager"
                      fetchPriority="high"
                      decoding="async"
                      style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: '50% 62%', display: 'block' }}
                    />
                  </picture>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Services Section */}
        <section id="services" style={{ padding: 'clamp(56px, 8vw, 96px) 24px', maxWidth: '1160px', margin: '0 auto' }}>
          <h2 style={{ textAlign: 'center', fontFamily: "'Cairo', sans-serif", fontWeight: 800, fontSize: 'clamp(26px, 4vw, 40px)', marginBottom: '12px' }}>
            خدماتنا الأكاديمية
          </h2>
          <p style={{ textAlign: 'center', color: '#DADAD2', maxWidth: '560px', margin: '0 auto 44px', lineHeight: 1.7 }}>
            دعم جامعي شامل لطلاب البكالوريوس والماجستير في جامعات بريطانيا ودول الخليج.
          </p>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))', gap: '20px' }}>
            {AR_SERVICES.map((svc) => (
              <div key={svc.title} className="glass-card" style={{ padding: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
                <div style={{ height: '160px', overflow: 'hidden', position: 'relative' }}>
                  <picture style={{ display: 'block', width: '100%', height: '100%' }}>
                    <source srcSet={svc.photoAvif} type="image/avif" />
                    <source srcSet={svc.photoWebp} type="image/webp" />
                    <img
                      src={svc.photoWebp}
                      alt={svc.title}
                      width={svc.width}
                      height={svc.height}
                      loading="lazy"
                      decoding="async"
                      style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                    />
                  </picture>
                </div>
                <div style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '12px', flex: 1 }}>
                  <div style={{ width: '44px', height: '44px', borderRadius: '12px', background: 'rgba(108,198,211,0.1)', border: '1px solid rgba(108,198,211,0.25)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#C6F432' }}>
                    {svc.icon}
                  </div>
                  <h3 style={{ fontFamily: "'Cairo', sans-serif", fontWeight: 700, fontSize: '19px', color: '#F2F2EC' }}>
                    {svc.title}
                  </h3>
                  <p style={{ fontFamily: "'Cairo', sans-serif", fontSize: '14.5px', lineHeight: 1.75, color: '#DADAD2', flex: 1 }}>
                    {svc.description}
                  </p>
                  <NeonButton variant="outline" href={whatsappUrl(WHATSAPP.QATAR, `${waMsg} (${svc.title})`)}>
                    ابدأ الآن
                  </NeonButton>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Academic Domains & Subjects */}
        <section id="subjects" style={{ padding: 'clamp(48px, 7vw, 88px) 24px', maxWidth: '1160px', margin: '0 auto' }}>
          <h2 style={{ textAlign: 'center', fontFamily: "'Cairo', sans-serif", fontWeight: 800, fontSize: 'clamp(26px, 4vw, 40px)', marginBottom: '12px' }}>
            التخصصات والمواد الجامعية
          </h2>
          <p style={{ textAlign: 'center', color: '#DADAD2', maxWidth: '580px', margin: '0 auto 44px', lineHeight: 1.7 }}>
            7 مجالات أكاديمية وأكثر من 120 مادة جامعية متخصصة. اضغط على أي تخصص أو مادة لعرض تفاصيلها وحجز حصتك.
          </p>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '20px' }}>
            {DISCIPLINES_DATA.map((d) => (
              <div key={d.id} className="glass-card" style={{ padding: '26px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
                  <Link href={`/ar/subjects/${d.slug}`} style={{ textDecoration: 'none', color: '#F2F2EC' }}>
                    <h3 style={{ fontFamily: "'Cairo', sans-serif", fontWeight: 800, fontSize: '21px' }}>{d.labelAr}</h3>
                  </Link>
                  <Link
                    href={`/ar/subjects/${d.slug}`}
                    style={{ color: '#C6F432', textDecoration: 'none', fontSize: '13px', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                  >
                    عرض القسم <ChevronRight size={14} style={{ transform: 'scaleX(-1)' }} />
                  </Link>
                </div>
                <p style={{ fontSize: '14px', color: '#DADAD2', lineHeight: 1.7 }}>{d.descriptionAr}</p>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '4px' }}>
                  {d.fields.map((field) => {
                    const fSlug = slugifySubject(field)
                    const fEntry = getSubjectBySlug(fSlug)
                    return (
                      <Link
                        key={fSlug}
                        href={`/ar/subjects/${fSlug}`}
                        style={{
                          padding: '5px 12px',
                          borderRadius: '100px',
                          border: '1px solid rgba(108,198,211,0.22)',
                          background: 'rgba(108,198,211,0.06)',
                          color: '#F2F2EC',
                          textDecoration: 'none',
                          fontSize: '12.5px',
                          fontWeight: 500,
                        }}
                      >
                        {fEntry ? fEntry.nameAr : field}
                      </Link>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Direct Contact */}
        <section id="contact" style={{ padding: 'clamp(44px, 6vw, 76px) 24px', maxWidth: '1000px', margin: '0 auto' }}>
          <div className="glass-card" style={{ padding: '32px', textAlign: 'center' }}>
            <h2 style={{ fontFamily: "'Cairo', sans-serif", fontWeight: 800, fontSize: 'clamp(22px, 3vw, 32px)', marginBottom: '10px' }}>
              تواصل مباشر عبر واتساب — اختر منطقتك
            </h2>
            <p style={{ color: '#DADAD2', marginBottom: '24px', fontSize: '15px' }}>
              فريقنا الأكاديمي متاح يومياً للرد على استفساراتك وتنسيق حصصك الجامعية.
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: '12px' }}>
              {CONTENT.contact.offices.map((office) => (
                <a
                  key={office.country}
                  href={whatsappUrl(WHATSAPP[office.whatsappKey], waMsg)}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: '8px',
                    padding: '12px 20px', borderRadius: '12px',
                    border: '1px solid rgba(108,198,211,0.3)',
                    background: 'rgba(108,198,211,0.08)',
                    color: '#F2F2EC', textDecoration: 'none', fontWeight: 700, fontSize: '14.5px',
                  }}
                >
                  <span>{office.flag}</span>
                  <span>{office.country}</span>
                  <MessageCircle size={16} color="#C6F432" />
                </a>
              ))}
            </div>
          </div>
        </section>

        {/* Arabic FAQ */}
        <section id="faq" style={{ padding: 'clamp(44px, 6vw, 88px) 24px', maxWidth: '860px', margin: '0 auto' }}>
          <h2 style={{ textAlign: 'center', fontFamily: "'Cairo', sans-serif", fontWeight: 800, fontSize: 'clamp(24px, 3.6vw, 36px)', marginBottom: '28px' }}>
            الأسئلة الشائعة
          </h2>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            {AR_FAQS.map((item) => (
              <div
                key={item.q}
                className="glass-card"
                style={{ padding: '20px 24px', borderRadius: '14px', border: '1px solid rgba(108,198,211,0.16)' }}
              >
                <h3 style={{ fontFamily: "'Cairo', sans-serif", fontWeight: 700, fontSize: '16.5px', color: '#F2F2EC', marginBottom: '8px' }}>
                  {item.q}
                </h3>
                <p style={{ fontFamily: "'Cairo', sans-serif", fontSize: '14.5px', lineHeight: 1.75, color: '#DADAD2', margin: 0 }}>
                  {item.a}
                </p>
              </div>
            ))}
          </div>
        </section>
      </main>

      <Footer />
      <FloatingWhatsApp />
    </div>
  )
}
