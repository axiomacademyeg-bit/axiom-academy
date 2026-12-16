import { motion, type HTMLMotionProps } from 'framer-motion'
import { type ReactNode } from 'react'

interface GlassCardProps extends Omit<HTMLMotionProps<'div'>, 'children'> {
  children: ReactNode
  tiltOnHover?: boolean
  className?: string
  noPadding?: boolean
}

export default function GlassCard({
  children,
  tiltOnHover = false,
  className = '',
  noPadding = false,
  ...motionProps
}: GlassCardProps) {
  return (
    <motion.div
      className={`glass-card ${noPadding ? '' : 'p-6'} ${className}`}
      whileHover={
        tiltOnHover
          ? { scale: 1.02, rotateY: 2, rotateX: -1 }
          : { scale: 1.01 }
      }
      transition={{ type: 'spring', stiffness: 300, damping: 20 }}
      {...motionProps}
    >
      {children}
    </motion.div>
  )
}
