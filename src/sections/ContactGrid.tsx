import { motion } from 'framer-motion'
import { MessageCircle } from 'lucide-react'
import GlassCard from '../components/GlassCard'
import NeonButton from '../components/NeonButton'
import SectionHeading from '../components/SectionHeading'
import { CONTENT } from '../content'
import { WHATSAPP, whatsappUrl } from '../config'

export default function ContactGrid() {
  const offices = CONTENT.contact.offices

  return (
    <section
      id="contact"
      style={{
        position: 'relative',
        zIndex: 2,
        padding: 'clamp(48px, 8vw, 120px) 24px',
      }}
    >
      <SectionHeading>{CONTENT.contact.heading}</SectionHeading>

      <div
        style={{
          maxWidth: '1100px',
          margin: '0 auto',
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(280px, 100%), 1fr))',
          gap: '24px',
        }}
      >
        {offices.map((office, i) => (
          <motion.div
            key={office.country}
            initial={{ opacity: 0, y: 40 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, margin: '-80px' }}
            transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1], delay: i * 0.1 }}
          >
            <GlassCard
              tiltOnHover
              noPadding
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                textAlign: 'center',
                padding: '40px 32px',
                height: '100%',
                gap: '0',
              }}
            >
              {/* Flag */}
              <span style={{ fontSize: '52px', marginBottom: '20px', lineHeight: 1 }}>
                {office.flag}
              </span>

              {/* Country name */}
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
                {office.country}
              </h3>

              {/* Office label */}
              <p
                style={{
                  fontFamily: "'Cairo', sans-serif",
                  fontSize: '13px',
                  fontWeight: 600,
                  color: '#C6F432',
                  letterSpacing: '0.08em',
                  textTransform: 'uppercase',
                  marginBottom: '12px',
                }}
              >
                {office.label}
              </p>

              {/* Tagline */}
              <p
                style={{
                  fontFamily: "'Cairo', sans-serif",
                  fontSize: '14px',
                  color: '#DADAD2',
                  marginBottom: '32px',
                  flexGrow: 1,
                }}
              >
                {office.tagline}
              </p>

              {/* Divider */}
              <div
                style={{
                  width: '40px',
                  height: '1px',
                  background: 'rgba(108,198,211,0.2)',
                  marginBottom: '24px',
                }}
              />

              {/* WhatsApp CTA */}
              <NeonButton
                variant="solid"
                href={whatsappUrl(WHATSAPP[office.whatsappKey], 'Hello, I found you through Axiom Academy website.')}
                target="_blank"
                rel="noopener noreferrer"
              >
                <MessageCircle size={16} />
                WhatsApp
              </NeonButton>
            </GlassCard>
          </motion.div>
        ))}
      </div>
    </section>
  )
}
