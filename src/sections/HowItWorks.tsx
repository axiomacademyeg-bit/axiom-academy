import { motion } from 'framer-motion'
import { MessageSquare, Users, Video, Trophy } from 'lucide-react'
import { type ReactNode } from 'react'
import SectionHeading from '../components/SectionHeading'

interface Step {
  n: string
  icon: ReactNode
  title: string
  body: string
  time: string
}

const STEPS: Step[] = [
  {
    n: '01',
    icon: <MessageSquare size={22} />,
    title: 'Tell Us Your Goal',
    body: 'Submit a quick inquiry or message us on WhatsApp. Share your subject, university, and what you need help with.',
    time: '2 minutes',
  },
  {
    n: '02',
    icon: <Users size={22} />,
    title: 'Meet Your Expert',
    body: "We pair you with a subject specialist who knows your university's syllabus and grading style. Verified PhDs and senior tutors only.",
    time: 'Within 24 hours',
  },
  {
    n: '03',
    icon: <Video size={22} />,
    title: 'Work Together',
    body: 'Live 1-to-1 sessions, async support, or project-based collaboration. Flexible scheduling across UK and Gulf time zones.',
    time: 'Ongoing',
  },
  {
    n: '04',
    icon: <Trophy size={22} />,
    title: 'Achieve & Advance',
    body: 'Submit confidently, ace exams, defend your dissertation. Most students see grade improvements within 3 sessions.',
    time: 'Measurable outcomes',
  },
]

export default function HowItWorks() {
  return (
    <section
      id="how-it-works"
      style={{ position: 'relative', zIndex: 2, padding: 'clamp(48px, 8vw, 120px) 24px' }}
    >
      {/* Eyebrow */}
      <motion.p
        initial={{ opacity: 0, y: 12 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, margin: '-80px' }}
        transition={{ duration: 0.5, ease: 'easeOut' }}
        style={{
          textAlign: 'center',
          fontFamily: "'Cairo', sans-serif",
          fontWeight: 600,
          fontSize: '11px',
          letterSpacing: '0.14em',
          textTransform: 'uppercase',
          color: '#C6F432',
          marginBottom: '12px',
        }}
      >
        Your Path to Results
      </motion.p>

      <SectionHeading>How It Works</SectionHeading>

      {/* Desktop: horizontal row */}
      <div
        className="hiw-desktop"
        style={{ maxWidth: '1060px', margin: '0 auto', display: 'flex', alignItems: 'flex-start' }}
      >
        {STEPS.map((step, i) => (
          <div
            key={step.n}
            style={{ display: 'flex', alignItems: 'flex-start', flex: i < STEPS.length - 1 ? 1 : 'none', minWidth: 0 }}
          >
            {/* Step card */}
            <motion.div
              initial={{ opacity: 0, y: 32 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: '-80px' }}
              transition={{ duration: 0.6, ease: 'easeOut', delay: i * 0.12 }}
              style={{ flex: '0 0 200px', textAlign: 'center', position: 'relative' }}
            >
              {/* Ghost step number behind icon */}
              <div style={{
                position: 'absolute',
                top: '-8px',
                left: '50%',
                transform: 'translateX(-50%)',
                fontFamily: "'Cairo', sans-serif",
                fontWeight: 700,
                fontSize: '72px',
                color: '#C6F432',
                opacity: 0.12,
                lineHeight: 1,
                pointerEvents: 'none',
                userSelect: 'none',
              }}>
                {step.n}
              </div>

              {/* Step label */}
              <div style={{
                fontFamily: "'Cairo', sans-serif",
                fontWeight: 700,
                fontSize: '10px',
                letterSpacing: '0.12em',
                textTransform: 'uppercase',
                color: 'rgba(108,198,211,0.5)',
                marginBottom: '10px',
                position: 'relative',
              }}>
                STEP {step.n}
              </div>

              {/* Icon circle */}
              <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '18px' }}>
                <div style={{
                  width: '60px',
                  height: '60px',
                  borderRadius: '50%',
                  background: 'rgba(246,244,245,0.07)',
                  border: '1px solid rgba(246,244,245,0.3)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#F2F2EC',
                  position: 'relative',
                  boxShadow: '0 0 20px rgba(246,244,245,0.12)',
                }}>
                  {step.icon}
                </div>
              </div>

              <h3 style={{
                fontFamily: "'Cairo', sans-serif",
                fontWeight: 700,
                fontSize: '15px',
                letterSpacing: '0.04em',
                textTransform: 'uppercase',
                color: '#F2F2EC',
                marginBottom: '10px',
              }}>
                {step.title}
              </h3>

              <p style={{
                fontFamily: "'Cairo', sans-serif",
                fontSize: '13px',
                color: '#DADAD2',
                lineHeight: 1.65,
                maxWidth: '170px',
                margin: '0 auto 14px',
              }}>
                {step.body}
              </p>

              {/* Time badge */}
              <div style={{
                display: 'inline-block',
                padding: '4px 12px',
                borderRadius: '100px',
                border: '1px solid rgba(108,198,211,0.28)',
                background: 'rgba(108,198,211,0.06)',
                fontFamily: "'Cairo', sans-serif",
                fontSize: '11px',
                fontWeight: 500,
                color: '#C6F432',
                letterSpacing: '0.02em',
              }}>
                {step.time}
              </div>
            </motion.div>

            {/* Connector line */}
            {i < STEPS.length - 1 && (
              <motion.div
                initial={{ scaleX: 0, opacity: 0 }}
                whileInView={{ scaleX: 1, opacity: 1 }}
                viewport={{ once: true, margin: '-80px' }}
                transition={{ duration: 0.8, ease: 'easeOut', delay: 0.25 + i * 0.12 }}
                style={{
                  flex: 1,
                  height: '1px',
                  borderTop: '1px dashed rgba(108,198,211,0.25)',
                  marginTop: '52px',
                  transformOrigin: 'left',
                }}
              />
            )}
          </div>
        ))}
      </div>

      {/* Mobile: vertical stack */}
      <div
        className="hiw-mobile"
        style={{
          display: 'none',
          maxWidth: '420px',
          margin: '0 auto',
          flexDirection: 'column',
          gap: '0',
        }}
      >
        {STEPS.map((step, i) => (
          <motion.div
            key={step.n}
            initial={{ opacity: 0, x: -20 }}
            whileInView={{ opacity: 1, x: 0 }}
            viewport={{ once: true, margin: '-60px' }}
            transition={{ duration: 0.5, ease: 'easeOut', delay: i * 0.08 }}
            style={{ display: 'flex', gap: '20px', alignItems: 'flex-start' }}
          >
            {/* Left: badge + vertical line */}
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', flexShrink: 0 }}>
              <div style={{
                width: '52px',
                height: '52px',
                borderRadius: '50%',
                background: 'rgba(246,244,245,0.07)',
                border: '1px solid rgba(246,244,245,0.3)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#F2F2EC',
              }}>
                {step.icon}
              </div>
              {i < STEPS.length - 1 && (
                <div style={{
                  width: '1px',
                  height: '52px',
                  background: 'linear-gradient(180deg, rgba(108,198,211,0.3), rgba(108,198,211,0.04))',
                  margin: '8px 0',
                }} />
              )}
            </div>

            {/* Right: content */}
            <div style={{ paddingTop: '10px', paddingBottom: i < STEPS.length - 1 ? '32px' : '0' }}>
              <div style={{
                fontFamily: "'Cairo', sans-serif",
                fontSize: '10px',
                letterSpacing: '0.1em',
                color: 'rgba(108,198,211,0.5)',
                marginBottom: '4px',
                textTransform: 'uppercase',
              }}>
                STEP {step.n}
              </div>
              <h3 style={{
                fontFamily: "'Cairo', sans-serif",
                fontWeight: 700,
                fontSize: '15px',
                letterSpacing: '0.04em',
                textTransform: 'uppercase',
                color: '#F2F2EC',
                marginBottom: '8px',
              }}>
                {step.title}
              </h3>
              <p style={{
                fontFamily: "'Cairo', sans-serif",
                fontSize: '13px',
                color: '#DADAD2',
                lineHeight: 1.65,
                marginBottom: '8px',
              }}>
                {step.body}
              </p>
              <span style={{
                display: 'inline-block',
                padding: '3px 10px',
                borderRadius: '100px',
                border: '1px solid rgba(108,198,211,0.28)',
                background: 'rgba(108,198,211,0.06)',
                fontFamily: "'Cairo', sans-serif",
                fontSize: '11px',
                color: '#C6F432',
              }}>
                {step.time}
              </span>
            </div>
          </motion.div>
        ))}
      </div>

      <style>{`
        @media (max-width: 700px) {
          .hiw-desktop { display: none !important; }
          .hiw-mobile  { display: flex !important; }
        }
      `}</style>
    </section>
  )
}
