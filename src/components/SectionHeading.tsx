import { motion } from 'framer-motion'

interface SectionHeadingProps {
  children: string
  accent?: boolean
  className?: string
}

export default function SectionHeading({
  children,
  accent = true,
  className = '',
}: SectionHeadingProps) {
  return (
    <motion.div
      className={`text-center mb-12 ${className}`}
      initial={{ opacity: 0, y: 24 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-100px' }}
      transition={{ duration: 0.6, ease: 'easeOut' }}
    >
      <h2
        style={{
          fontFamily: "'Cairo', sans-serif",
          fontWeight: 800,
          fontSize: 'clamp(24px, 4vw, 40px)',
          letterSpacing: '0.02em',
          textTransform: 'uppercase',
          color: '#F2F2EC',
        }}
      >
        {children}
      </h2>
      {accent && (
        <svg width="120" height="14" viewBox="0 0 120 14" aria-hidden style={{ display: 'block', margin: '10px auto 0' }}>
          <path d="M4 8C24 3 52 11 78 6S106 6 116 4" fill="none" stroke="#C6F432" strokeWidth="4" strokeLinecap="round" />
        </svg>
      )}
    </motion.div>
  )
}
