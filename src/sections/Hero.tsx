import { useRef } from 'react'
import { motion, useMotionValue, useReducedMotion, useScroll, useSpring, useTransform, type Variants } from 'framer-motion'
import { CalendarCheck, Check, MessageCircle } from 'lucide-react'
import NeonButton from '../components/NeonButton'
import PenStroke from '../components/hero/PenStroke'
import { CONTENT } from '../content'

const HERO_PHOTO_AVIF = '/images/hero/main.avif'
const HERO_PHOTO_WEBP = '/images/hero/main.webp'
const EASE = [0.22, 1, 0.36, 1] as const
const INK = '#3A3A38'
const PEN = '#3A3A38'
const PEN_L = '#C6F432'
const PAPER = '#F2F2EC'

const stack: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.09, delayChildren: 0.15 } },
}
const rise: Variants = {
  hidden: { y: '115%' },
  show: { y: 0, transition: { duration: 0.9, ease: EASE } },
}
const fadeUp: Variants = {
  hidden: { opacity: 0, y: 24 },
  show: { opacity: 1, y: 0, transition: { duration: 0.8, ease: EASE } },
}

function Line({ children }: { children: React.ReactNode }) {
  return (
    <span style={{ display: 'block', overflow: 'hidden', paddingBottom: '0.08em' }}>
      <motion.span variants={rise} style={{ display: 'block' }}>
        {children}
      </motion.span>
    </span>
  )
}

export default function Hero() {
  const reduce = useReducedMotion()
  const ref = useRef<HTMLElement>(null)
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start start', 'end start'] })
  const textY = useTransform(scrollYProgress, [0, 1], [0, reduce ? 0 : -70])
  const photoY = useTransform(scrollYProgress, [0, 1], [0, reduce ? 0 : 90])
  const fade = useTransform(scrollYProgress, [0, 0.75], [1, 0.15])

  const mx = useMotionValue(0)
  const my = useMotionValue(0)
  const sx = useSpring(mx, { stiffness: 55, damping: 16 })
  const sy = useSpring(my, { stiffness: 55, damping: 16 })
  const photoX = useTransform(sx, [-1, 1], reduce ? [0, 0] : [-10, 10])
  const photoMY = useTransform(sy, [-1, 1], reduce ? [0, 0] : [-8, 8])
  const frontX = useTransform(sx, [-1, 1], reduce ? [0, 0] : [-26, 26])
  const frontY = useTransform(sy, [-1, 1], reduce ? [0, 0] : [-18, 18])
  const backX = useTransform(sx, [-1, 1], reduce ? [0, 0] : [14, -14])

  const onMove = (e: React.MouseEvent) => {
    const r = e.currentTarget.getBoundingClientRect()
    mx.set(((e.clientX - r.left) / r.width - 0.5) * 2)
    my.set(((e.clientY - r.top) / r.height - 0.5) * 2)
  }

  return (
    <section
      id="hero"
      ref={ref}
      onMouseMove={onMove}
      style={{
        position: 'relative',
        minHeight: '100svh',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        background: INK,
        backgroundImage: 'repeating-linear-gradient(to bottom, transparent 0 31px, rgba(246,244,245,0.09) 31px 32px)',
      }}
    >
      {/* margin line + vignette */}
      <div aria-hidden style={{ position: 'absolute', top: 0, bottom: 0, left: 'clamp(16px, 5vw, 72px)', width: 2, background: PEN_L, opacity: 0.75, zIndex: 1 }} />
      <div aria-hidden style={{ position: 'absolute', inset: 0, background: 'radial-gradient(ellipse 80% 90% at 70% 45%, rgba(246,244,245,0.07) 0%, transparent 55%), radial-gradient(ellipse 120% 100% at 50% 50%, transparent 45%, rgba(40,8,18,0.55) 100%)', zIndex: 1, pointerEvents: 'none' }} />

      <div
        className="hero-grid"
        style={{
          position: 'relative',
          zIndex: 3,
          flex: 1,
          width: '100%',
          maxWidth: 1320,
          margin: '0 auto',
          padding: '104px clamp(24px, 4vw, 56px) 64px clamp(36px, 9vw, 132px)',
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 1.12fr) minmax(0, 0.88fr)',
          alignItems: 'center',
          gap: 'clamp(32px, 5vw, 80px)',
        }}
      >
        {/* ── Left: copy ── */}
        <motion.div className="hero-copy" style={{ y: textY, opacity: fade, minWidth: 0 }}>
          <motion.div variants={stack} initial="hidden" animate="show">
            <motion.div variants={fadeUp} style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', marginBottom: 'clamp(18px, 3vh, 30px)' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10, background: PEN, color: '#fff', fontWeight: 800, fontSize: 13, letterSpacing: '0.14em', padding: '9px 18px', borderRadius: 100 }}>
                <span className="live-dot" style={{ width: 8, height: 8, borderRadius: '50%', background: '#fff', display: 'inline-block' }} />
                {CONTENT.hero.eyebrow}
              </span>
              <span style={{ fontFamily: "'IBM Plex Mono', monospace", fontWeight: 500, fontSize: 12, letterSpacing: '0.16em', color: 'rgba(246,244,245,0.78)' }}>
                {CONTENT.hero.eyebrowSub}
              </span>
            </motion.div>

            <h1
              style={{
                fontFamily: "'Cairo', sans-serif",
                fontWeight: 800,
                color: PAPER,
                fontSize: 'clamp(46px, 6.1vw, 94px)',
                lineHeight: 1.02,
                letterSpacing: '-0.025em',
                margin: 0,
              }}
            >
              <Line>{CONTENT.hero.line1}</Line>
              <Line>{CONTENT.hero.line2}</Line>
              <span style={{ display: 'block', paddingBottom: '0.08em' }}>
                <span style={{ position: 'relative', display: 'inline-block' }}>
                  <span style={{ display: 'block', overflow: 'hidden', paddingBottom: '0.08em' }}>
                    <motion.span variants={rise} style={{ display: 'block' }}>
                      {CONTENT.hero.line3}
                    </motion.span>
                  </span>
                  <span style={{ position: 'absolute', left: '-14%', right: '-10%', top: '-20%', bottom: '-14%', pointerEvents: 'none' }}>
                    <PenStroke
                      viewBox="0 0 260 130"
                      d="M214 26C160 -2 46 8 24 56 8 100 92 120 168 110 232 100 252 52 208 28 196 22 176 18 152 16"
                      width={5}
                      delay={1.05}
                      duration={1.1}
                      style={{ width: '100%', height: '100%' }}
                    />
                  </span>
                </span>
              </span>
            </h1>

            <motion.div
              variants={fadeUp}
              dir="rtl"
              lang="ar"
              style={{ width: 'fit-content', marginTop: 'clamp(14px, 2.4vh, 26px)', fontFamily: "'Cairo', sans-serif", fontWeight: 800, fontSize: 'clamp(24px, 2.9vw, 42px)', lineHeight: 1.5, color: PEN_L }}
            >
              {CONTENT.hero.arabic}
            </motion.div>

            <motion.p variants={fadeUp} style={{ maxWidth: 540, marginTop: 'clamp(10px, 2vh, 20px)', fontSize: 'clamp(15px, 1.35vw, 18px)', lineHeight: 1.7, color: 'rgba(246,244,245,0.86)' }}>
              {CONTENT.hero.subheadline}
            </motion.p>

            <motion.div variants={fadeUp} className="hero-ctas" style={{ display: 'flex', gap: 14, flexWrap: 'wrap', marginTop: 'clamp(22px, 3.6vh, 34px)' }}>
              <NeonButton variant="solid" href={CONTENT.hero.ctaPrimaryHref}>
                <CalendarCheck size={17} />
                {CONTENT.hero.ctaPrimary}
              </NeonButton>
              <NeonButton variant="outline" href="#contact">
                <MessageCircle size={17} />
                {CONTENT.hero.ctaSecondary}
              </NeonButton>
            </motion.div>

            <motion.ul variants={fadeUp} className="hero-proof" style={{ listStyle: 'none', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '10px 22px', marginTop: 'clamp(20px, 3.2vh, 30px)' }}>
              <li style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, fontWeight: 600, color: 'rgba(246,244,245,0.9)' }}>
                <Check size={17} color={PEN_L} strokeWidth={3} />
                {CONTENT.hero.proof}
              </li>
              <li style={{ fontFamily: "'IBM Plex Mono', monospace", fontWeight: 500, fontSize: 12, letterSpacing: '0.14em', color: 'rgba(246,244,245,0.7)', textTransform: 'uppercase' }}>
                {CONTENT.hero.trustSignals.join(' · ')}
              </li>
            </motion.ul>
          </motion.div>
        </motion.div>

        {/* ── Right: the marked script ── */}
        <motion.div className="hero-visual" style={{ y: photoY, position: 'relative', minWidth: 0, justifySelf: 'center', width: 'min(100%, 500px)' }}>
          <motion.div style={{ x: photoX, y: photoMY, position: 'relative' }}>
            {/* back sheet */}
            <motion.div
              aria-hidden
              initial={reduce ? false : { opacity: 0, rotate: 0, x: 0 }}
              animate={{ opacity: 1, rotate: 6, x: 0 }}
              transition={{ duration: 1.1, ease: EASE, delay: 0.55 }}
              style={{
                x: backX,
                position: 'absolute',
                inset: '4% -8% -4% 8%',
                background: PAPER,
                backgroundImage: 'repeating-linear-gradient(to bottom, transparent 0 27px, #E3CCD3 27px 28px)',
                borderRadius: 4,
                boxShadow: '0 30px 60px rgba(25,4,10,0.4)',
                transformOrigin: 'bottom left',
              }}
            />

            {/* photo frame */}
            <motion.div
              initial={reduce ? false : { opacity: 0, y: 60, rotate: -1 }}
              animate={{ opacity: 1, y: 0, rotate: -3 }}
              transition={{ duration: 1.1, ease: EASE, delay: 0.4 }}
              style={{
                position: 'relative',
                background: '#fff',
                padding: '12px 12px 54px',
                borderRadius: 4,
                boxShadow: '0 40px 80px rgba(25,4,10,0.55), 0 8px 20px rgba(25,4,10,0.3)',
              }}
            >
              <div style={{ position: 'relative', overflow: 'hidden', aspectRatio: '3 / 3.7', background: '#2A0A14' }}>
                <picture style={{ display: 'block', width: '100%', height: '100%' }}>
                  <source srcSet={HERO_PHOTO_AVIF} type="image/avif" />
                  <source srcSet={HERO_PHOTO_WEBP} type="image/webp" />
                  <motion.img
                    src={HERO_PHOTO_WEBP}
                    alt="Students in an exam room with a marked exam booklet in the foreground"
                    width={900}
                    height={1200}
                    loading="eager"
                    fetchPriority="high"
                    decoding="async"
                    initial={{ scale: 1.12 }}
                    animate={{ scale: 1.02 }}
                    transition={{ duration: 6, ease: 'easeOut' }}
                    style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: '50% 62%', display: 'block' }}
                  />
                </picture>
                <div aria-hidden style={{ position: 'absolute', inset: 0, background: 'linear-gradient(165deg, rgba(147, 181, 30,0.22) 0%, transparent 45%, rgba(58, 58, 56,0.55) 100%)', mixBlendMode: 'soft-light' }} />
                <div aria-hidden style={{ position: 'absolute', inset: 0, background: 'linear-gradient(to top, rgba(74,18,32,0.5), transparent 40%)' }} />
                {/* pen circle on the exam page */}
                <div aria-hidden style={{ position: 'absolute', left: '6%', top: '60%', width: '58%', height: '34%' }}>
                  <PenStroke
                    viewBox="0 0 260 130"
                    d="M214 26C160 -2 46 8 24 56 8 100 92 120 168 110 232 100 252 52 208 28 196 22 176 18 152 16"
                    color={PEN_L}
                    width={4}
                    delay={1.7}
                    duration={1}
                    style={{ width: '100%', height: '100%' }}
                  />
                </div>
              </div>
              <div style={{ position: 'absolute', left: 18, right: 18, bottom: 10, fontFamily: "'Caveat', cursive", fontWeight: 600, fontSize: 28, color: INK, lineHeight: 1 }}>
                Session notes ✓
              </div>

              {/* tape */}
              <svg aria-hidden width="130" height="40" viewBox="0 0 140 44" style={{ position: 'absolute', top: -18, left: '50%', marginLeft: -65, transform: 'rotate(-4deg)' }}>
                <path d="M0 0H140L134 11 140 22 134 33 140 44H0L6 33 0 22 6 11Z" fill={PEN} fillOpacity=".92" />
              </svg>
            </motion.div>

            {/* score sticker */}
            <motion.div
              className="hero-sticker"
              initial={reduce ? false : { scale: 2.6, opacity: 0, rotate: -24 }}
              animate={{ scale: 1, opacity: 1, rotate: 9 }}
              transition={{ type: 'spring', stiffness: 260, damping: 15, delay: 2.0 }}
              style={{ x: frontX, y: frontY, position: 'absolute', top: '-7%', right: '-9%', width: 'clamp(96px, 9.4vw, 138px)', aspectRatio: '1', zIndex: 4 }}
            >
              <svg viewBox="0 0 150 150" width="100%" height="100%" role="img" aria-label="Score 20 out of 20">
                <circle cx="75" cy="75" r="70" fill={PAPER} />
                <circle cx="75" cy="75" r="62" fill="none" stroke={INK} strokeWidth="3" strokeDasharray="2 7" strokeLinecap="round" />
                <text x="75" y="84" textAnchor="middle" fontFamily="Cairo, sans-serif" fontWeight="800" fontSize="56" fill={INK}>20</text>
                <path d="M46 94H104" stroke={INK} strokeWidth="4" strokeLinecap="round" />
                <text x="75" y="130" textAnchor="middle" fontFamily="Cairo, sans-serif" fontWeight="800" fontSize="34" fill={INK}>20</text>
                <path d="M96 40l8 8 16-20" fill="none" stroke={PEN} strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </motion.div>

            {/* live pill */}
            <motion.div
              className="hero-float"
              initial={reduce ? false : { opacity: 0, x: -30 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.8, ease: EASE, delay: 1.5 }}
              style={{ x: frontX, position: 'absolute', left: '-11%', top: '16%', zIndex: 4 }}
            >
              <div style={{ background: PAPER, color: INK, borderRadius: 100, padding: '9px 18px', fontWeight: 800, fontSize: 13, letterSpacing: '0.1em', display: 'flex', alignItems: 'center', gap: 9, boxShadow: '0 12px 30px rgba(25,4,10,0.4)' }}>
                <span className="live-dot" style={{ width: 8, height: 8, borderRadius: '50%', background: PEN, display: 'inline-block' }} />
                ZOOM · 1-ON-1
              </div>
            </motion.div>

            {/* notes sticky */}
            <motion.div
              className="hero-float"
              initial={reduce ? false : { opacity: 0, y: 30, rotate: 0 }}
              animate={{ opacity: 1, y: 0, rotate: -5 }}
              transition={{ duration: 0.9, ease: EASE, delay: 2.3 }}
              style={{ x: frontX, position: 'absolute', right: '-7%', bottom: '-6%', width: 'clamp(180px, 16vw, 220px)', zIndex: 4 }}
            >
              <div style={{ background: '#F0E3E7', color: INK, borderRadius: 3, padding: '16px 16px 18px', boxShadow: '0 20px 40px rgba(25,4,10,0.45)', borderBottomRightRadius: 28 }}>
                <div style={{ fontFamily: "'IBM Plex Mono', monospace", fontWeight: 500, fontSize: 10.5, letterSpacing: '0.14em', color: '#146A78', marginBottom: 8 }}>AFTER EVERY CLASS</div>
                {['Recording attached', 'Written notes', 'Next steps'].map((t) => (
                  <div key={t} style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800, fontSize: 14.5, lineHeight: 1.9 }}>
                    <Check size={15} color={PEN} strokeWidth={3.5} />
                    {t}
                  </div>
                ))}
              </div>
            </motion.div>

            {/* handwritten note */}
            <motion.div
              className="hero-float"
              initial={reduce ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.8, delay: 2.5 }}
              style={{ position: 'absolute', left: '-20%', bottom: '14%', transform: 'rotate(-7deg)', fontFamily: "'Caveat', cursive", fontWeight: 600, fontSize: 36, color: PEN_L, lineHeight: 1, zIndex: 4, pointerEvents: 'none' }}
            >
              Nice work!
              <svg aria-hidden width="70" height="46" viewBox="0 0 170 110" style={{ display: 'block', marginLeft: 70, marginTop: 4 }}>
                <path d="M10 90C40 24 104 12 148 44M124 22L150 46 116 58" fill="none" stroke={PEN_L} strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </motion.div>
          </motion.div>
        </motion.div>
      </div>

      {/* ── Ticker ── */}
      <div
        aria-hidden
        style={{ position: 'relative', zIndex: 3, borderTop: '1px solid rgba(246,244,245,0.22)', background: 'rgba(28, 28, 28,0.72)', overflow: 'hidden', maskImage: 'linear-gradient(90deg, transparent, #000 8%, #000 92%, transparent)', WebkitMaskImage: 'linear-gradient(90deg, transparent, #000 8%, #000 92%, transparent)' }}
      >
        <div className="ticker-track" style={{ display: 'flex', width: 'max-content', padding: '15px 0' }}>
          {[0, 1].map((k) => (
            <div key={k} style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>
              {CONTENT.hero.ticker.map((t) => (
                <span key={t + k} style={{ display: 'inline-flex', alignItems: 'center', fontFamily: "'IBM Plex Mono', monospace", fontWeight: 500, fontSize: 12.5, letterSpacing: '0.18em', textTransform: 'uppercase', color: 'rgba(246,244,245,0.82)' }}>
                  {t}
                  <svg width="18" height="18" viewBox="0 0 64 64" style={{ margin: '0 26px' }}>
                    <path d="M10 34L26 50 56 12" fill="none" stroke={PEN_L} strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </span>
              ))}
            </div>
          ))}
        </div>
      </div>

      <style>{`
        .live-dot { animation: livePulse 1.8s ease-in-out infinite; }
        @keyframes livePulse { 0%,100% { opacity: 1; transform: scale(1); } 50% { opacity: .45; transform: scale(.7); } }
        .ticker-track { animation: tickerMove 38s linear infinite; }
        @keyframes tickerMove { from { transform: translateX(0); } to { transform: translateX(-50%); } }
        @media (max-width: 980px) {
          .hero-grid { grid-template-columns: minmax(0, 1fr) !important; padding-top: 96px !important; padding-bottom: 48px !important; }
          .hero-visual { width: min(86%, 400px) !important; margin-top: 18px; }
          .hero-float { display: none !important; }
        }
        @media (max-width: 520px) {
          .hero-sticker { right: -4% !important; }
          .hero-ctas a { width: 100%; }
        }
      `}</style>
    </section>
  )
}
