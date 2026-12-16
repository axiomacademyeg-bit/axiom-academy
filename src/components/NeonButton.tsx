import { motion } from 'framer-motion'
import { type ReactNode, type MouseEventHandler } from 'react'

interface NeonButtonProps {
  children: ReactNode
  variant?: 'solid' | 'outline'
  onClick?: MouseEventHandler<HTMLElement>
  href?: string
  target?: string
  rel?: string
  type?: 'button' | 'submit'
  className?: string
  disabled?: boolean
  fullWidth?: boolean
}

const baseStyle: React.CSSProperties = {
  fontFamily: "'Cairo', sans-serif",
  fontWeight: 600,
  fontSize: '15px',
  letterSpacing: '0.02em',
  borderRadius: '4px',
  padding: '14px 28px',
  cursor: 'pointer',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: '8px',
  textDecoration: 'none',
  border: 'none',
  transition: 'box-shadow 0.2s ease, background 0.2s ease',
  whiteSpace: 'nowrap',
}

const solidStyle: React.CSSProperties = {
  ...baseStyle,
  background: '#3A3A38',
  color: '#FFFFFF',
}

const outlineStyle: React.CSSProperties = {
  ...baseStyle,
  background: 'transparent',
  color: '#F2F2EC',
  border: '1.5px solid rgba(246,244,245,0.55)',
}

export default function NeonButton({
  children,
  variant = 'solid',
  onClick,
  href,
  target,
  rel,
  type = 'button',
  className = '',
  disabled = false,
  fullWidth = false,
}: NeonButtonProps) {
  const style = variant === 'solid' ? solidStyle : outlineStyle
  const widthStyle: React.CSSProperties = fullWidth ? { width: '100%' } : {}

  const hoverAnim =
    variant === 'solid'
      ? { backgroundColor: '#146A78', y: -2 }
      : { borderColor: '#C6F432', color: '#C6F432', y: -2 }

  if (href) {
    return (
      <motion.a
        href={href}
        target={target}
        rel={rel}
        onClick={onClick as MouseEventHandler<HTMLAnchorElement>}
        style={{ ...style, ...widthStyle }}
        whileHover={hoverAnim}
        whileTap={{ scale: 0.97 }}
        className={className}
      >
        {children}
      </motion.a>
    )
  }

  return (
    <motion.button
      type={type}
      onClick={onClick}
      disabled={disabled}
      style={{ ...style, ...widthStyle, opacity: disabled ? 0.6 : 1 }}
      whileHover={disabled ? {} : hoverAnim}
      whileTap={disabled ? {} : { scale: 0.97 }}
      className={className}
    >
      {children}
    </motion.button>
  )
}
