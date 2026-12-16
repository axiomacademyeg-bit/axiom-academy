import { motion } from 'framer-motion'
import { BookOpen, FileText, Layers, GraduationCap, Target } from 'lucide-react'
import SectionHeading from '../components/SectionHeading'
import NeonButton from '../components/NeonButton'
import { type ReactNode } from 'react'

interface Service {
  icon: ReactNode
  title: string
  description: string
  tags: string[]
  photoAvif: string
  photoWebp: string
  width: number
  height: number
  featured?: boolean
  accentColor?: string
}

const SERVICES: Service[] = [
  {
    icon: <BookOpen size={28} />,
    title: 'Online Tutoring',
    description:
      '1-to-1 live sessions for undergraduate and master\'s modules. Covering weekly tutorials, concept deep-dives, and exam walkthroughs tailored to your university\'s syllabus.',
    tags: ['Undergraduate', 'Masters', 'Live Sessions', 'Weekly Support'],
    photoAvif: '/images/services/tutoring.avif',
    photoWebp: '/images/services/tutoring.webp',
    width: 800,
    height: 533,
    featured: true,
    accentColor: '#C6F432',
  },
  {
    icon: <FileText size={24} />,
    title: 'Assignment Help',
    description:
      'Expert guidance on coursework, essays, and problem sets. We ensure academic standards, proper citation, and marking-criteria alignment.',
    tags: ['Coursework', 'Essays', 'Problem Sets', 'Marking Criteria'],
    photoAvif: '/images/services/assignment.avif',
    photoWebp: '/images/services/assignment.webp',
    width: 800,
    height: 533,
    accentColor: '#F2F2EC',
  },
  {
    icon: <Layers size={24} />,
    title: 'Capstone Projects',
    description:
      'End-to-end support from proposal to final submission. Strong focus on engineering and business capstone disciplines.',
    tags: ['Final Year', 'Engineering', 'Business', 'Proposal to Submission'],
    photoAvif: '/images/services/capstone.avif',
    photoWebp: '/images/services/capstone.webp',
    width: 800,
    height: 796,
    accentColor: '#C6F432',
  },
  {
    icon: <GraduationCap size={24} />,
    title: 'MSc Projects',
    description:
      'Dedicated support for master\'s dissertations and research projects — data analysis, methodology, literature review, and write-up.',
    tags: ['Dissertation', 'Research', 'Data Analysis', 'Write-up'],
    photoAvif: '/images/services/msc.avif',
    photoWebp: '/images/services/msc.webp',
    width: 800,
    height: 533,
    accentColor: '#F2F2EC',
  },
  {
    icon: <Target size={24} />,
    title: 'Exam Preparation',
    description:
      'Structured revision plans, past-paper practice, and timed mock sessions. We build exam technique alongside subject knowledge.',
    tags: ['Revision Plans', 'Past Papers', 'Mock Exams', 'Exam Technique'],
    photoAvif: '/images/services/exam.avif',
    photoWebp: '/images/services/exam.webp',
    width: 800,
    height: 533,
    accentColor: '#C6F432',
  },
]

function ServiceCard({ service, index }: { service: Service; index: number }) {
  const isLime = service.accentColor === '#C6F432'
  const borderHover = isLime ? 'rgba(108,198,211,0.38)' : 'rgba(246,244,245,0.38)'
  const glowHover   = isLime ? 'rgba(108,198,211,0.1)'  : 'rgba(246,244,245,0.1)'
  const tagBg       = isLime ? 'rgba(108,198,211,0.07)'  : 'rgba(246,244,245,0.07)'
  const tagBorder   = isLime ? 'rgba(108,198,211,0.2)'   : 'rgba(246,244,245,0.2)'
  const tagColor    = isLime ? 'rgba(108,198,211,0.85)'  : 'rgba(246,244,245,0.85)'
  const iconBg      = isLime ? 'rgba(108,198,211,0.1)'   : 'rgba(246,244,245,0.1)'
  const iconBorder  = isLime ? 'rgba(108,198,211,0.25)'  : 'rgba(246,244,245,0.25)'
  const iconGlow    = isLime ? '0 0 20px rgba(108,198,211,0.3)' : '0 0 20px rgba(246,244,245,0.3)'
  const photoH      = service.featured ? 200 : 160

  return (
    <motion.div
      initial={{ opacity: 0, y: 36 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-80px' }}
      transition={{ duration: 0.65, ease: 'easeOut', delay: index * 0.08 }}
      whileHover={{ y: -4 }}
      style={{ height: '100%' }}
    >
      <div
        className="glass-card"
        style={{
          padding: 0,
          display: 'flex',
          flexDirection: 'column',
          height: '100%',
          position: 'relative',
          overflow: 'hidden',
        }}
        onMouseEnter={(e) => {
          const el = e.currentTarget
          el.style.borderColor = borderHover
          el.style.boxShadow = `0 16px 48px rgba(0,0,0,0.5), 0 0 48px ${glowHover}, inset 0 1px 0 rgba(255,255,255,0.06)`
        }}
        onMouseLeave={(e) => {
          const el = e.currentTarget
          el.style.borderColor = 'rgba(108,198,211,0.13)'
          el.style.boxShadow = '0 8px 40px rgba(0,0,0,0.5), inset 0 1px 0 rgba(255,255,255,0.06)'
        }}
      >
        {/* Photo banner */}
        <div style={{ position: 'relative', height: photoH, overflow: 'hidden', flexShrink: 0 }}>
          <picture style={{ display: 'block', width: '100%', height: '100%' }}>
            <source srcSet={service.photoAvif} type="image/avif" />
            <source srcSet={service.photoWebp} type="image/webp" />
            <img
              src={service.photoWebp}
              alt={service.title}
              width={service.width}
              height={service.height}
              loading="lazy"
              decoding="async"
              style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
            />
          </picture>
          {/* Dark gradient so content below remains readable */}
          <div style={{
            position: 'absolute',
            inset: 0,
            background: 'linear-gradient(to bottom, rgba(42,10,20,0.2) 0%, rgba(42,10,20,0.85) 100%)',
          }} />
          {/* Featured shimmer line at top */}
          {service.featured && (
            <div style={{
              position: 'absolute',
              top: 0, left: 0, right: 0,
              height: '2px',
              background: 'linear-gradient(90deg, transparent, #C6F432, transparent)',
              opacity: 0.8,
            }} />
          )}
        </div>

        {/* Content */}
        <div style={{
          padding: service.featured ? '28px 36px 36px' : '24px 28px 28px',
          display: 'flex',
          flexDirection: 'column',
          gap: '16px',
          flex: 1,
        }}>
          {/* Icon */}
          <div style={{
            width: service.featured ? '56px' : '48px',
            height: service.featured ? '56px' : '48px',
            borderRadius: '14px',
            background: iconBg,
            border: `1px solid ${iconBorder}`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: service.accentColor,
            boxShadow: iconGlow,
            flexShrink: 0,
          }}>
            {service.icon}
          </div>

          {/* Title + description */}
          <div style={{ flex: 1 }}>
            <h3 style={{
              fontFamily: "'Cairo', sans-serif",
              fontWeight: 700,
              fontSize: service.featured ? '22px' : '18px',
              letterSpacing: '0.04em',
              textTransform: 'uppercase',
              color: '#F2F2EC',
              marginBottom: '10px',
              lineHeight: 1.2,
            }}>
              {service.title}
            </h3>
            <p style={{
              fontFamily: "'Cairo', sans-serif",
              fontSize: service.featured ? '15px' : '14px',
              lineHeight: 1.7,
              color: '#DADAD2',
            }}>
              {service.description}
            </p>
          </div>

          {/* Tags */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
            {service.tags.map(tag => (
              <span key={tag} style={{
                padding: '4px 11px',
                borderRadius: '100px',
                border: `1px solid ${tagBorder}`,
                background: tagBg,
                fontFamily: "'Cairo', sans-serif",
                fontSize: '11px',
                fontWeight: 500,
                color: tagColor,
                letterSpacing: '0.02em',
              }}>
                {tag}
              </span>
            ))}
          </div>

          {/* CTA */}
          <NeonButton variant="outline" href="#inquiry">
            Get Started
          </NeonButton>
        </div>
      </div>
    </motion.div>
  )
}

export default function Services() {
  const featured = SERVICES[0]
  const rest     = SERVICES.slice(1)

  return (
    <section
      id="services"
      style={{ position: 'relative', zIndex: 2, padding: 'clamp(48px, 8vw, 120px) 24px' }}
    >
      <div style={{ maxWidth: '1160px', margin: '0 auto' }}>
        <SectionHeading>What We Offer</SectionHeading>

        <div className="svs-grid" style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, 1fr)',
          gridTemplateRows: 'auto auto',
          gap: '20px',
        }}>
          <div style={{ gridColumn: '1 / 2', gridRow: '1 / 3' }}>
            <ServiceCard service={featured} index={0} />
          </div>

          {rest.slice(0, 2).map((s, i) => (
            <ServiceCard key={s.title} service={s} index={i + 1} />
          ))}

          {rest.slice(2).map((s, i) => (
            <ServiceCard key={s.title} service={s} index={i + 3} />
          ))}
        </div>
      </div>

      <div
        className="svs-mobile"
        style={{
          display: 'none',
          maxWidth: '560px',
          margin: '0 auto',
          flexDirection: 'column',
          gap: '16px',
        }}
      >
        {SERVICES.map((s, i) => (
          <ServiceCard key={s.title} service={s} index={i} />
        ))}
      </div>

      <style>{`
        @media (max-width: 860px) {
          .svs-grid   { display: none !important; }
          .svs-mobile { display: flex !important; }
        }
      `}</style>
    </section>
  )
}
