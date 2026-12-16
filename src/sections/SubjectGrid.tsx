import { useState, useEffect } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Cpu, Heart, Briefcase, TrendingUp, Code, Scale, Atom,
  ChevronRight, X, ArrowUpRight,
} from 'lucide-react'
import { type ReactNode } from 'react'
import SectionHeading from '../components/SectionHeading'
import NeonButton from '../components/NeonButton'
import { DISCIPLINES_DATA, slugifySubject } from '../lib/subjects'
import { Link } from '../lib/router'

interface Discipline {
  id: string
  slug: string
  label: string
  icon: ReactNode
  color: 'lime' | 'cyan'
  tagline: string
  description: string
  fields: string[]
}

const DOMAIN_ICONS: Record<string, ReactNode> = {
  engineering: <Cpu size={40} />,
  medicine: <Heart size={40} />,
  business: <Briefcase size={40} />,
  finance: <TrendingUp size={40} />,
  computing: <Code size={40} />,
  sciences: <Atom size={40} />,
  humanities: <Scale size={40} />,
}

const DISCIPLINES: Discipline[] = DISCIPLINES_DATA.map((d) => ({
  id: d.id,
  slug: d.slug,
  label: d.label,
  icon: DOMAIN_ICONS[d.id] ?? <Cpu size={40} />,
  color: d.color,
  tagline: d.tagline,
  description: d.description,
  fields: d.fields,
}))

const COLORS = {
  lime: { border: 'rgba(108,198,211,0.3)', bg: 'rgba(108,198,211,0.07)', text: '#C6F432', glow: '0 0 24px rgba(108,198,211,0.15)' },
  cyan: { border: 'rgba(246,244,245,0.3)', bg: 'rgba(246,244,245,0.07)', text: '#F2F2EC', glow: '0 0 24px rgba(246,244,245,0.15)' },
}

function prefillAndNavigate(subject: string, closeDrawer: () => void) {
  window.dispatchEvent(new CustomEvent('prefill-subject', { detail: subject }))
  closeDrawer()
  setTimeout(() => {
    document.getElementById('inquiry')?.scrollIntoView({ behavior: 'smooth' })
  }, 350)
}

function Drawer({ discipline, onClose }: { discipline: Discipline; onClose: () => void }) {
  const c = COLORS[discipline.color]

  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [onClose])

  return (
    <>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
        style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.65)', zIndex: 100, backdropFilter: 'blur(4px)' }}
      />

      <motion.div
        initial={{ x: '100%' }}
        animate={{ x: 0 }}
        exit={{ x: '100%' }}
        transition={{ type: 'spring', stiffness: 300, damping: 30 }}
        className="subject-drawer"
        style={{
          position: 'fixed', right: 0, top: 0, bottom: 0, width: '500px', zIndex: 101,
          background: 'rgba(42,10,20,0.98)', backdropFilter: 'blur(28px)',
          borderLeft: `4px solid ${c.text}`,
          overflowY: 'auto', padding: '40px 32px 60px',
          display: 'flex', flexDirection: 'column', gap: '24px',
        }}
      >
        {/* Close */}
        <button
          onClick={onClose}
          aria-label="Close drawer"
          style={{
            position: 'absolute', top: '20px', right: '20px',
            background: 'none', border: `1px solid ${c.border}`,
            borderRadius: '8px', padding: '8px', cursor: 'pointer',
            color: c.text, display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}
        >
          <X size={18} />
        </button>

        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '16px', paddingTop: '8px' }}>
          <div style={{
            width: '64px', height: '64px', borderRadius: '50%',
            background: c.bg, border: `1px solid ${c.border}`,
            boxShadow: c.glow, display: 'flex', alignItems: 'center',
            justifyContent: 'center', color: c.text, flexShrink: 0,
          }}>
            {discipline.icon}
          </div>
          <div>
            <h2 style={{
              fontFamily: "'Cairo', sans-serif", fontWeight: 700,
              fontSize: '24px', letterSpacing: '0.03em', textTransform: 'uppercase', color: '#F2F2EC',
            }}>
              {discipline.label}
            </h2>
            <p style={{ fontFamily: "'Cairo', sans-serif", fontSize: '13px', color: '#8A8A85', marginTop: '4px' }}>
              {discipline.tagline}
            </p>
          </div>
        </div>

        {/* Description */}
        <p style={{ fontFamily: "'Cairo', sans-serif", fontSize: '14px', color: '#DADAD2', lineHeight: 1.7 }}>
          {discipline.description}
        </p>

        {/* Fields — clickable */}
        <div>
          <p style={{
            fontFamily: "'Cairo', sans-serif", fontWeight: 600, fontSize: '11px',
            letterSpacing: '0.12em', textTransform: 'uppercase', color: '#8A8A85', marginBottom: '14px',
          }}>
            Click a field to pre-fill your inquiry or open its subject page
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
            {discipline.fields.map((field) => (
              <FieldPill
                key={field}
                label={field}
                slug={slugifySubject(field)}
                color={discipline.color}
                onClick={() => prefillAndNavigate(field, onClose)}
              />
            ))}
          </div>
          <div style={{ marginTop: '14px' }}>
            <Link
              href={`/subjects/${discipline.slug}`}
              style={{
                display: 'inline-flex', alignItems: 'center', gap: '6px',
                fontFamily: "'Cairo', sans-serif", fontSize: '13px', fontWeight: 600,
                color: c.text, textDecoration: 'none',
              }}
            >
              View {discipline.label} overview page <ArrowUpRight size={14} />
            </Link>
          </div>
        </div>

        {/* Divider */}
        <div style={{ height: '1px', background: 'rgba(255,255,255,0.06)' }} />

        {/* Generic CTA */}
        <div>
          <p style={{
            fontFamily: "'Cairo', sans-serif", fontSize: '13px', color: '#8A8A85', marginBottom: '14px',
          }}>
            Not sure which to pick? Submit a general inquiry and we'll guide you.
          </p>
          <NeonButton
            variant="solid"
            onClick={() => {
              onClose()
              setTimeout(() => document.getElementById('inquiry')?.scrollIntoView({ behavior: 'smooth' }), 50)
            }}
          >
            Start Your Journey
          </NeonButton>
        </div>
      </motion.div>

      <style>{`
        @media (max-width: 540px) {
          .subject-drawer { width: 100% !important; border-left: none !important; border-top: 4px solid ${c.text} !important; }
        }
      `}</style>
    </>
  )
}

function FieldPill({ label, slug, color, onClick }: { label: string; slug: string; color: 'lime' | 'cyan'; onClick: () => void }) {
  const [hovered, setHovered] = useState(false)
  const c = COLORS[color]
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
      <button
        onClick={onClick}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        style={{
          display: 'inline-flex', alignItems: 'center', gap: '6px',
          padding: '7px 14px', borderRadius: '100px',
          border: `1px solid ${hovered ? c.text : c.border}`,
          background: hovered ? c.bg : 'transparent',
          color: hovered ? c.text : '#DADAD2',
          fontFamily: "'Cairo', sans-serif", fontWeight: 500, fontSize: '13px',
          cursor: 'pointer', transition: 'all 0.18s ease',
          boxShadow: hovered ? c.glow : 'none',
        }}
      >
        {label}
        <ChevronRight size={12} style={{ opacity: hovered ? 1 : 0, transition: 'opacity 0.18s ease' }} />
      </button>
      <Link
        href={`/subjects/${slug}`}
        title={`${label} Tutor Page`}
        aria-label={`${label} Tutor Page`}
        style={{
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
          width: '28px', height: '28px', borderRadius: '50%',
          border: `1px solid ${c.border}`, color: c.text, textDecoration: 'none',
        }}
      >
        <ArrowUpRight size={13} />
      </Link>
    </span>
  )
}

export default function SubjectGrid() {
  const [active, setActive] = useState<Discipline | null>(null)

  useEffect(() => {
    document.body.style.overflow = active ? 'hidden' : ''
    return () => { document.body.style.overflow = '' }
  }, [active])

  const handleClose = () => setActive(null)

  return (
    <section
      id="subjects"
      style={{ position: 'relative', zIndex: 2, padding: 'clamp(60px, 8vw, 100px) 24px' }}
    >
      <div style={{ maxWidth: '1200px', margin: '0 auto' }}>
        {/* Eyebrow */}
        <motion.p
          initial={{ opacity: 0, y: 12 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: '-80px' }}
          transition={{ duration: 0.5, ease: 'easeOut' }}
          style={{
            textAlign: 'center', fontFamily: "'Cairo', sans-serif", fontWeight: 600,
            fontSize: '11px', letterSpacing: '0.14em', textTransform: 'uppercase',
            color: '#C6F432', marginBottom: '12px',
          }}
        >
          Academic Domains
        </motion.p>

        <SectionHeading>Fields of Excellence</SectionHeading>

        <motion.p
          initial={{ opacity: 0, y: 12 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: '-80px' }}
          transition={{ duration: 0.5, ease: 'easeOut', delay: 0.1 }}
          style={{
            textAlign: 'center', fontFamily: "'Cairo', sans-serif",
            fontSize: '15px', color: '#DADAD2', maxWidth: '520px',
            margin: '-8px auto 48px', lineHeight: 1.65,
          }}
        >
          7 academic domains, 100+ disciplines. Click any field to explore and pre-fill your inquiry.
        </motion.p>

        {/* Grid */}
        <div className="subject-grid">
          {DISCIPLINES.map((d, i) => (
            <motion.div
              key={d.id}
              initial={{ opacity: 0, y: 28 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: '-60px' }}
              transition={{ duration: 0.5, ease: 'easeOut', delay: i * 0.07 }}
            >
              <DisciplineCard discipline={d} onClick={() => setActive(d)} />
            </motion.div>
          ))}
        </div>

        {/* Crawlable directory of subjects for search engines & quick navigation */}
        <nav aria-label="Popular university tutoring subjects" style={{ marginTop: '36px', textAlign: 'center' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: '8px 14px' }}>
            {DISCIPLINES.map((d) => (
              <Link
                key={d.slug}
                href={`/subjects/${d.slug}`}
                style={{
                  fontFamily: "'Cairo', sans-serif", fontSize: '13px', fontWeight: 600,
                  color: '#C6F432', textDecoration: 'none', padding: '4px 10px',
                  borderRadius: '999px', border: '1px solid rgba(108,198,211,0.2)',
                  background: 'rgba(108,198,211,0.05)',
                }}
              >
                {d.label} Tutors
              </Link>
            ))}
          </div>
        </nav>
      </div>

      <AnimatePresence>
        {active && <Drawer discipline={active} onClose={handleClose} />}
      </AnimatePresence>

      <style>{`
        .subject-grid {
          display: grid;
          grid-template-columns: repeat(4, 1fr);
          gap: 18px;
        }
        @media (max-width: 1024px) {
          .subject-grid { grid-template-columns: repeat(3, 1fr); }
        }
        @media (max-width: 700px) {
          .subject-grid { grid-template-columns: repeat(2, 1fr); }
        }
        @media (max-width: 440px) {
          .subject-grid { grid-template-columns: 1fr; }
        }
      `}</style>
    </section>
  )
}

function DisciplineCard({ discipline, onClick }: { discipline: Discipline; onClick: () => void }) {
  const [hovered, setHovered] = useState(false)
  const c = COLORS[discipline.color]

  return (
    <motion.div
      onClick={onClick}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      whileHover={{ y: -6, scale: 1.02 }}
      transition={{ type: 'spring', stiffness: 300, damping: 22 }}
      style={{
        cursor: 'pointer',
        background: hovered ? c.bg : 'rgba(255,255,255,0.02)',
        backdropFilter: 'blur(20px)',
        border: `1px solid ${hovered ? c.border : 'rgba(255,255,255,0.07)'}`,
        borderRadius: '18px',
        padding: 'clamp(20px, 3vw, 32px) clamp(16px, 2.5vw, 28px)',
        display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '14px',
        position: 'relative', minHeight: '220px',
        transition: 'background 0.22s ease, border-color 0.22s ease, box-shadow 0.22s ease',
        boxShadow: hovered ? c.glow : 'none',
      }}
    >
      {/* Icon badge */}
      <div style={{
        width: '68px', height: '68px', borderRadius: '50%',
        background: c.bg, border: `1px solid ${c.border}`,
        boxShadow: hovered ? c.glow : 'none',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        color: c.text, flexShrink: 0,
        transition: 'box-shadow 0.22s ease',
      }}>
        {discipline.icon}
      </div>

      <div style={{ flex: 1 }}>
        <h3 style={{
          fontFamily: "'Cairo', sans-serif", fontWeight: 700,
          fontSize: 'clamp(14px, 1.8vw, 18px)', letterSpacing: '0.03em',
          textTransform: 'uppercase', color: '#F2F2EC', marginBottom: '6px',
        }}>
          {discipline.label}
        </h3>
        <p style={{ fontFamily: "'Cairo', sans-serif", fontSize: '12px', color: '#8A8A85', lineHeight: 1.5 }}>
          {discipline.tagline}
        </p>
      </div>

      {/* Field count badge */}
      <div style={{
        fontFamily: "'Cairo', sans-serif", fontSize: '11px',
        color: c.text, opacity: 0.7, letterSpacing: '0.04em',
      }}>
        {discipline.fields.length} disciplines
      </div>

      {/* Arrow */}
      <div style={{ position: 'absolute', bottom: '18px', right: '18px', color: c.text, opacity: hovered ? 1 : 0.3, transition: 'opacity 0.2s ease' }}>
        <ChevronRight size={16} />
      </div>
    </motion.div>
  )
}
