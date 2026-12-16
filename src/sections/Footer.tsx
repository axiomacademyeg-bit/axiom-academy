import { Link2, MessageCircle } from 'lucide-react'
import InstagramIcon from '../components/InstagramIcon'
import TwitterIcon from '../components/TwitterIcon'
import { CONTENT } from '../content'
import { SOCIAL, WHATSAPP, whatsappUrl } from '../config'

export default function Footer() {
  return (
    <footer
      style={{
        position: 'relative',
        zIndex: 2,
        background: 'rgba(255,255,255,0.02)',
        backdropFilter: 'blur(12px)',
        borderTop: '1px solid rgba(108,198,211,0.1)',
        padding: '28px 24px',
      }}
    >
      <div
        style={{
          maxWidth: '1100px',
          margin: '0 auto',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '16px',
        }}
      >
        {/* Logo */}
        <span
          className="logo-glow-static"
          style={{ fontSize: '13px', color: '#C6F432' }}
        >
          {CONTENT.brand}
        </span>

        {/* Copy */}
        <p
          style={{
            fontFamily: "'Cairo', sans-serif",
            fontSize: '12px',
            color: '#DADAD2',
            textAlign: 'center',
          }}
        >
          {CONTENT.footer.copy}
          {' · '}<a href="/privacy" style={{ color: 'inherit' }}>Privacy</a>
          {' · '}<a href="/delete-account" style={{ color: 'inherit' }}>Delete account</a>
        </p>

        {/* Social icons */}
        <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
          <a
            href={SOCIAL.INSTAGRAM}
            target="_blank"
            rel="noopener noreferrer"
            style={iconBtnStyle}
            title="Instagram"
          >
            <InstagramIcon size={18} color="#C6F432" />
          </a>
          <a
            href={SOCIAL.TWITTER}
            target="_blank"
            rel="noopener noreferrer"
            style={iconBtnStyle}
            title="X (Twitter)"
          >
            <TwitterIcon size={17} color="#F2F2EC" />
          </a>
          <a
            href={SOCIAL.LINKTREE}
            target="_blank"
            rel="noopener noreferrer"
            style={iconBtnStyle}
            title="Linktree"
          >
            <Link2 size={18} color="#F2F2EC" />
          </a>
          <a
            href={whatsappUrl(WHATSAPP.UK)}
            target="_blank"
            rel="noopener noreferrer"
            style={iconBtnStyle}
            title="WhatsApp"
          >
            <MessageCircle size={18} color="#C6F432" />
          </a>
        </div>
      </div>
    </footer>
  )
}

const iconBtnStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: '36px',
  height: '36px',
  borderRadius: '50%',
  background: 'rgba(255,255,255,0.04)',
  border: '1px solid rgba(108,198,211,0.15)',
  transition: 'border-color 0.2s ease, box-shadow 0.2s ease',
  textDecoration: 'none',
}
