import { useEffect, useRef, useState } from 'react'
import { motion, useInView } from 'framer-motion'

interface Stat {
  value: number
  suffix: string
  label: string
  sublabel: string
}

const STATS: Stat[] = [
  { value: 500, suffix: '+', label: 'Students Supported',   sublabel: 'Across 5 countries' },
  { value: 95,  suffix: '%', label: 'Pass Rate',            sublabel: 'Among supported students' },
  { value: 5,   suffix: '',  label: 'Countries Served',     sublabel: 'UK · Qatar · Kuwait · UAE · KSA' },
  { value: 8,   suffix: '+', label: 'Academic Disciplines', sublabel: 'And growing' },
]

function Counter({ value, suffix, duration = 1800 }: { value: number; suffix: string; duration?: number }) {
  const [count, setCount] = useState(0)
  const ref = useRef<HTMLSpanElement>(null)
  const inView = useInView(ref, { once: true, margin: '-60px' })

  useEffect(() => {
    if (!inView) return
    const start = performance.now()
    const tick = (now: number) => {
      const elapsed = now - start
      const progress = Math.min(elapsed / duration, 1)
      const eased = 1 - Math.pow(1 - progress, 3)
      setCount(Math.round(eased * value))
      if (progress < 1) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }, [inView, value, duration])

  return (
    <span ref={ref}>
      {count}{suffix}
    </span>
  )
}

export default function Stats() {
  return (
    <section
      style={{
        position: 'relative',
        zIndex: 2,
        padding: '0 24px clamp(48px, 8vw, 100px)',
      }}
    >
      <div style={{ maxWidth: '1160px', margin: '0 auto' }}>
        {/* Horizontal band — not a card, an inline strip */}
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: '-80px' }}
          transition={{ duration: 0.7, ease: 'easeOut' }}
          className="stats-strip"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(4, 1fr)',
            borderRadius: '24px',
            border: '1px solid rgba(108,198,211,0.1)',
            background: 'rgba(255,255,255,0.025)',
            backdropFilter: 'blur(24px)',
            overflow: 'hidden',
          }}
        >
          {STATS.map((stat, i) => (
            <div
              key={stat.label}
              className="stat-cell"
              style={{
                padding: 'clamp(28px, 4vw, 48px) clamp(20px, 3vw, 40px)',
                borderRight: i < STATS.length - 1 ? '1px solid rgba(108,198,211,0.07)' : 'none',
                textAlign: 'center',
                position: 'relative',
              }}
            >
              {/* Number */}
              <div style={{
                fontFamily: "'Cairo', sans-serif",
                fontWeight: 700,
                fontSize: 'clamp(36px, 4vw, 56px)',
                color: '#C6F432',
                letterSpacing: '-0.01em',
                lineHeight: 1,
                marginBottom: '10px',
                textShadow: '0 0 32px rgba(108,198,211,0.4)',
              }}>
                <Counter value={stat.value} suffix={stat.suffix} />
              </div>

              {/* Label */}
              <p style={{
                fontFamily: "'Cairo', sans-serif",
                fontWeight: 600,
                fontSize: 'clamp(13px, 1.5vw, 15px)',
                color: '#F2F2EC',
                marginBottom: '6px',
              }}>
                {stat.label}
              </p>

              {/* Sublabel */}
              <p style={{
                fontFamily: "'Cairo', sans-serif",
                fontSize: '12px',
                color: '#DADAD2',
                letterSpacing: '0.02em',
              }}>
                {stat.sublabel}
              </p>
            </div>
          ))}
        </motion.div>

        {/* Mobile: 2×2 */}
        <style>{`
          @media (max-width: 640px) {
            .stats-strip { grid-template-columns: repeat(2, 1fr) !important; }
            .stat-cell { border-right: none !important; border-bottom: 1px solid rgba(108,198,211,0.07) !important; }
            .stat-cell:nth-child(odd) { border-right: 1px solid rgba(108,198,211,0.07) !important; }
            .stat-cell:nth-last-child(-n+2) { border-bottom: none !important; }
          }
        `}</style>
      </div>
    </section>
  )
}
