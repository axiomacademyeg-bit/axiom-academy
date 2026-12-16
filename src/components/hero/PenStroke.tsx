import { motion, useReducedMotion } from 'framer-motion'

interface PenStrokeProps {
  d: string
  viewBox: string
  color?: string
  width?: number
  delay?: number
  duration?: number
  style?: React.CSSProperties
}

/* A hand-drawn pen mark that draws itself in. */
export default function PenStroke({ d, viewBox, color = '#C6F432', width = 6, delay = 0, duration = 0.9, style }: PenStrokeProps) {
  const reduce = useReducedMotion()
  return (
    <svg viewBox={viewBox} preserveAspectRatio="none" aria-hidden style={{ display: 'block', overflow: 'visible', ...style }}>
      <motion.path
        d={d}
        fill="none"
        stroke={color}
        strokeWidth={width}
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
        initial={reduce ? false : { pathLength: 0, opacity: 0 }}
        animate={{ pathLength: 1, opacity: 1 }}
        transition={{ delay, duration, ease: [0.65, 0, 0.35, 1] }}
      />
    </svg>
  )
}
