import { motion } from 'framer-motion'
import {
  Cpu, Heart, Briefcase, TrendingUp, Calculator, Code, Scale, BarChart2,
  FlaskConical, Atom, Dna, Pill, Building2, Globe, Sigma, Database,
  Brain, Shield, Microscope, Leaf, BookOpen, Landmark, Activity,
  Server, FileText, Languages, PenTool, Stethoscope, Wrench, GraduationCap,
} from 'lucide-react'
import { type ReactNode } from 'react'
import SectionHeading from '../components/SectionHeading'

interface Field {
  label: string
  icon: ReactNode
  color: 'lime' | 'cyan'
}

const FIELDS: Field[] = [
  // Engineering
  { label: 'Engineering',           icon: <Cpu size={14} />,          color: 'lime' },
  { label: 'Mechanical Eng.',       icon: <Wrench size={14} />,        color: 'cyan' },
  { label: 'Civil Engineering',     icon: <Building2 size={14} />,     color: 'lime' },
  { label: 'Electrical Eng.',       icon: <Activity size={14} />,      color: 'cyan' },
  { label: 'Chemical Engineering',  icon: <FlaskConical size={14} />,  color: 'lime' },
  { label: 'Aerospace Eng.',        icon: <Globe size={14} />,         color: 'cyan' },
  { label: 'Biomedical Eng.',       icon: <Microscope size={14} />,    color: 'lime' },
  { label: 'Environmental Eng.',    icon: <Leaf size={14} />,          color: 'cyan' },

  // Medicine & Health
  { label: 'Medicine',              icon: <Heart size={14} />,         color: 'lime' },
  { label: 'Pharmacy',              icon: <Pill size={14} />,          color: 'cyan' },
  { label: 'Dentistry',             icon: <Stethoscope size={14} />,   color: 'lime' },
  { label: 'Nursing',               icon: <Activity size={14} />,      color: 'cyan' },
  { label: 'Biomedical Science',    icon: <Dna size={14} />,           color: 'lime' },
  { label: 'Public Health',         icon: <Shield size={14} />,        color: 'cyan' },
  { label: 'Physiology',            icon: <Brain size={14} />,         color: 'lime' },
  { label: 'Anatomy',               icon: <Microscope size={14} />,    color: 'cyan' },

  // Business & Management
  { label: 'Business',              icon: <Briefcase size={14} />,     color: 'lime' },
  { label: 'Management',            icon: <GraduationCap size={14} />, color: 'cyan' },
  { label: 'Marketing',             icon: <TrendingUp size={14} />,    color: 'lime' },
  { label: 'Human Resources',       icon: <FileText size={14} />,      color: 'cyan' },
  { label: 'Operations Mgmt.',      icon: <Server size={14} />,        color: 'lime' },
  { label: 'Entrepreneurship',      icon: <Landmark size={14} />,      color: 'cyan' },
  { label: 'MBA Programmes',        icon: <BookOpen size={14} />,      color: 'lime' },
  { label: 'Supply Chain',          icon: <Briefcase size={14} />,     color: 'cyan' },

  // Finance & Economics
  { label: 'Finance',               icon: <TrendingUp size={14} />,    color: 'lime' },
  { label: 'Economics',             icon: <BarChart2 size={14} />,     color: 'cyan' },
  { label: 'Accounting',            icon: <Calculator size={14} />,    color: 'lime' },
  { label: 'Investment Analysis',   icon: <TrendingUp size={14} />,    color: 'cyan' },
  { label: 'Financial Modeling',    icon: <Sigma size={14} />,         color: 'lime' },
  { label: 'CFA Preparation',       icon: <BookOpen size={14} />,      color: 'cyan' },
  { label: 'Risk Management',       icon: <Shield size={14} />,        color: 'lime' },
  { label: 'Econometrics',          icon: <BarChart2 size={14} />,     color: 'cyan' },

  // Computing & Technology
  { label: 'Computer Science',      icon: <Code size={14} />,          color: 'lime' },
  { label: 'Data Science',          icon: <Database size={14} />,      color: 'cyan' },
  { label: 'Artificial Intelligence', icon: <Brain size={14} />,       color: 'lime' },
  { label: 'Cybersecurity',         icon: <Shield size={14} />,        color: 'cyan' },
  { label: 'Software Engineering',  icon: <Code size={14} />,          color: 'lime' },
  { label: 'Cloud Computing',       icon: <Server size={14} />,        color: 'cyan' },
  { label: 'Information Systems',   icon: <Database size={14} />,      color: 'lime' },
  { label: 'Machine Learning',      icon: <Atom size={14} />,          color: 'cyan' },

  // Sciences
  { label: 'Mathematics',           icon: <Calculator size={14} />,    color: 'lime' },
  { label: 'Statistics',            icon: <Sigma size={14} />,         color: 'cyan' },
  { label: 'Physics',               icon: <Atom size={14} />,          color: 'lime' },
  { label: 'Chemistry',             icon: <FlaskConical size={14} />,  color: 'cyan' },
  { label: 'Biology',               icon: <Dna size={14} />,           color: 'lime' },
  { label: 'Biochemistry',          icon: <Microscope size={14} />,    color: 'cyan' },
  { label: 'Environmental Science', icon: <Leaf size={14} />,          color: 'lime' },
  { label: 'Neuroscience',          icon: <Brain size={14} />,         color: 'cyan' },

  // Law & Humanities
  { label: 'Law',                   icon: <Scale size={14} />,         color: 'lime' },
  { label: 'International Law',     icon: <Landmark size={14} />,      color: 'cyan' },
  { label: 'Psychology',            icon: <Brain size={14} />,         color: 'lime' },
  { label: 'Sociology',             icon: <Globe size={14} />,         color: 'cyan' },
  { label: 'Political Science',     icon: <Landmark size={14} />,      color: 'lime' },
  { label: 'Linguistics',           icon: <Languages size={14} />,     color: 'cyan' },
  { label: 'Architecture',          icon: <PenTool size={14} />,       color: 'lime' },
  { label: 'Urban Planning',        icon: <Building2 size={14} />,     color: 'cyan' },
]

const ACCENT = {
  lime: {
    border: 'rgba(108,198,211,0.22)',
    bg: 'rgba(108,198,211,0.07)',
    color: '#C6F432',
    glow: '0 0 12px rgba(108,198,211,0.07)',
  },
  cyan: {
    border: 'rgba(246,244,245,0.22)',
    bg: 'rgba(246,244,245,0.07)',
    color: '#F2F2EC',
    glow: '0 0 12px rgba(246,244,245,0.07)',
  },
}

const GROUPS = [
  { label: 'Engineering', start: 0,  count: 8 },
  { label: 'Medicine & Health', start: 8,  count: 8 },
  { label: 'Business & Management', start: 16, count: 8 },
  { label: 'Finance & Economics', start: 24, count: 8 },
  { label: 'Computing & Technology', start: 32, count: 8 },
  { label: 'Sciences', start: 40, count: 8 },
  { label: 'Law & Humanities', start: 48, count: 8 },
]

export default function Fields() {
  return (
    <section
      id="fields"
      style={{ position: 'relative', zIndex: 2, padding: 'clamp(60px, 8vw, 100px) 24px' }}
    >
      <div style={{ maxWidth: '1060px', margin: '0 auto', textAlign: 'center' }}>
        <SectionHeading>Fields We Cover</SectionHeading>

        <motion.p
          initial={{ opacity: 0, y: 12 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: '-80px' }}
          transition={{ duration: 0.5, ease: 'easeOut', delay: 0.05 }}
          style={{
            fontFamily: "'Cairo', sans-serif",
            fontSize: '15px',
            color: '#DADAD2',
            maxWidth: '520px',
            margin: '-8px auto 52px',
            lineHeight: 1.65,
          }}
        >
          56 disciplines across 7 academic domains. Undergraduate, master's, and doctoral levels.
        </motion.p>

        {/* Grouped fields */}
        {GROUPS.map((group) => {
          const slice = FIELDS.slice(group.start, group.start + group.count)
          return (
            <div key={group.label} style={{ marginBottom: '40px' }}>
              {/* Group label */}
              <motion.p
                initial={{ opacity: 0, y: 8 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: '-60px' }}
                transition={{ duration: 0.4, ease: 'easeOut' }}
                style={{
                  fontFamily: "'Cairo', sans-serif",
                  fontWeight: 600,
                  fontSize: '11px',
                  letterSpacing: '0.12em',
                  textTransform: 'uppercase',
                  color: '#8A8A85',
                  marginBottom: '14px',
                }}
              >
                {group.label}
              </motion.p>

              {/* Pills */}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', justifyContent: 'center' }}>
                {slice.map((field, i) => {
                  const a = ACCENT[field.color]
                  return (
                    <motion.div
                      key={field.label}
                      initial={{ opacity: 0, scale: 0.88, y: 10 }}
                      whileInView={{ opacity: 1, scale: 1, y: 0 }}
                      viewport={{ once: true, margin: '-60px' }}
                      transition={{ duration: 0.38, ease: 'easeOut', delay: i * 0.04 }}
                      whileHover={{ scale: 1.06, y: -2 }}
                    >
                      <div style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '7px',
                        padding: '8px 16px',
                        borderRadius: '100px',
                        background: a.bg,
                        border: `1px solid ${a.border}`,
                        color: a.color,
                        fontFamily: "'Cairo', sans-serif",
                        fontWeight: 500,
                        fontSize: '13px',
                        letterSpacing: '0.01em',
                        cursor: 'default',
                        boxShadow: a.glow,
                      }}>
                        {field.icon}
                        {field.label}
                      </div>
                    </motion.div>
                  )
                })}
              </div>
            </div>
          )
        })}

        {/* Footnote */}
        <motion.p
          initial={{ opacity: 0 }}
          whileInView={{ opacity: 1 }}
          viewport={{ once: true }}
          transition={{ duration: 0.6, delay: 0.3 }}
          style={{
            fontFamily: "'Cairo', sans-serif",
            fontSize: '13px',
            color: '#DADAD2',
            letterSpacing: '0.02em',
            marginTop: '8px',
          }}
        >
          Don't see your subject?{' '}
          <a
            href="#inquiry"
            style={{ color: '#C6F432', textDecoration: 'none', fontWeight: 500 }}
          >
            Reach out
          </a>
          {' '}— we likely cover it.
        </motion.p>
      </div>
    </section>
  )
}
