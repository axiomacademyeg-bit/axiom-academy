import { motion } from 'framer-motion'
import { Link2 } from 'lucide-react'
import InstagramIcon from '../components/InstagramIcon'
import TwitterIcon from '../components/TwitterIcon'
import GlassCard from '../components/GlassCard'
import SectionHeading from '../components/SectionHeading'
import { CONTENT } from '../content'
import { SOCIAL } from '../config'

interface SocialTileProps {
  icon: React.ReactNode
  label: string
  sub: string
  handle?: string
  href: string
  color?: string
  delay?: number
}

function SocialTile({ icon, label, sub, handle, href, color = '#C6F432', delay = 0 }: SocialTileProps) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 40 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-80px' }}
      transition={{ duration: 0.6, ease: 'easeOut', delay }}
    >
      <GlassCard
        noPadding
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          textAlign: 'center',
          padding: 'clamp(32px, 6vw, 56px) clamp(24px, 5vw, 40px)',
          cursor: 'pointer',
        }}
        onClick={() => window.open(href, '_blank', 'noopener,noreferrer')}
        whileHover={{ scale: 1.02 }}
      >
        {/* Icon badge */}
        <motion.div
          whileHover={{ scale: 1.1 }}
          transition={{ type: 'spring', stiffness: 400, damping: 15 }}
          style={{
            width: '80px',
            height: '80px',
            borderRadius: '50%',
            background: 'rgba(255,255,255,0.04)',
            border: `2px solid ${color}33`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            marginBottom: '24px',
            transition: 'border-color 0.3s ease, box-shadow 0.3s ease',
          }}
          className={`social-badge-${color === '#C6F432' ? 'lime' : 'cyan'}`}
        >
          <div style={{ color }}>{icon}</div>
        </motion.div>

        <style>{`
          .social-badge-lime:hover {
            border-color: #C6F432 !important;
            box-shadow: 0 0 24px rgba(108,198,211,0.4), 0 0 48px rgba(108,198,211,0.2);
          }
          .social-badge-cyan:hover {
            border-color: #F2F2EC !important;
            box-shadow: 0 0 24px rgba(246,244,245,0.4), 0 0 48px rgba(246,244,245,0.2);
          }
        `}</style>

        <h3
          style={{
            fontFamily: "'Cairo', sans-serif",
            fontWeight: 700,
            fontSize: '20px',
            letterSpacing: '0.05em',
            textTransform: 'uppercase',
            color: '#F2F2EC',
            marginBottom: '8px',
          }}
        >
          {label}
        </h3>

        {handle && (
          <p
            style={{
              fontFamily: "'Cairo', sans-serif",
              fontSize: '15px',
              color,
              fontWeight: 600,
              marginBottom: '8px',
            }}
          >
            {handle}
          </p>
        )}

        <p
          style={{
            fontFamily: "'Cairo', sans-serif",
            fontSize: '14px',
            color: '#DADAD2',
          }}
        >
          {sub}
        </p>
      </GlassCard>
    </motion.div>
  )
}

export default function SocialEcosystem() {
  const c = CONTENT.social
  return (
    <section
      id="social"
      style={{
        position: 'relative',
        zIndex: 2,
        padding: 'clamp(48px, 8vw, 120px) 24px',
      }}
    >
      <SectionHeading>{c.heading}</SectionHeading>

      <div
        style={{
          maxWidth: '1100px',
          margin: '0 auto',
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(280px, 100%), 1fr))',
          gap: '24px',
        }}
      >
        <SocialTile
          icon={<InstagramIcon size={36} />}
          label={c.instagram.label}
          handle={c.instagram.handle}
          sub={c.instagram.sub}
          href={SOCIAL.INSTAGRAM}
          color="#C6F432"
          delay={0}
        />
        <SocialTile
          icon={<TwitterIcon size={32} />}
          label={c.twitter.label}
          handle={c.twitter.handle}
          sub={c.twitter.sub}
          href={SOCIAL.TWITTER}
          color="#F2F2EC"
          delay={0.1}
        />
        <SocialTile
          icon={<Link2 size={36} />}
          label={c.linktree.label}
          sub={c.linktree.sub}
          href={SOCIAL.LINKTREE}
          color="#C6F432"
          delay={0.2}
        />
      </div>
    </section>
  )
}
