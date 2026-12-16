import { motion } from 'framer-motion'

interface FloatingOrbProps {
  color?: 'lime' | 'cyan'
  size?: number
  x?: string
  y?: string
  opacity?: number
  duration?: number
}

export default function FloatingOrb({
  color = 'lime',
  size = 400,
  x = '0%',
  y = '0%',
  opacity = 0.12,
  duration = 20,
}: FloatingOrbProps) {
  const gradient =
    color === 'lime'
      ? 'radial-gradient(circle, rgba(108,198,211,0.8) 0%, rgba(108,198,211,0) 70%)'
      : 'radial-gradient(circle, rgba(246,244,245,0.8) 0%, rgba(246,244,245,0) 70%)'

  return (
    <motion.div
      style={{
        position: 'absolute',
        left: x,
        top: y,
        width: size,
        height: size,
        background: gradient,
        borderRadius: '50%',
        filter: 'blur(60px)',
        opacity,
        pointerEvents: 'none',
        transform: 'translate(-50%, -50%)',
      }}
      animate={{
        x: [0, 30, -20, 15, 0],
        y: [0, -25, 20, -10, 0],
        scale: [1, 1.1, 0.95, 1.05, 1],
      }}
      transition={{
        duration,
        repeat: Infinity,
        ease: 'easeInOut',
        times: [0, 0.25, 0.5, 0.75, 1],
      }}
    />
  )
}
