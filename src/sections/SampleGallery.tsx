import { useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Lock, X } from 'lucide-react'
import SectionHeading from '../components/SectionHeading'
import NeonButton from '../components/NeonButton'

interface Sample {
  category: string
  title: string
  meta: string
  highlightRow: number
}

const SAMPLES: Sample[] = [
  {
    category: 'MSC DISSERTATION',
    title: 'CFD Analysis of Heat Exchanger Performance',
    meta: 'Mechanical Engineering · 18,000 words · Distinction',
    highlightRow: 2,
  },
  {
    category: 'CAPSTONE PROJECT',
    title: 'Smart Grid Load Balancing with ML',
    meta: 'Electrical Engineering · 25,000 words · First Class',
    highlightRow: 4,
  },
  {
    category: 'COURSEWORK',
    title: 'Pharmacokinetic Modeling Case Study',
    meta: 'Medicine · 6,500 words · Grade A',
    highlightRow: 1,
  },
  {
    category: 'FINANCIAL MODEL',
    title: 'DCF Valuation of Energy Sector M&A',
    meta: 'Finance · Excel + Report · 92/100',
    highlightRow: 3,
  },
  {
    category: 'BUSINESS STRATEGY',
    title: 'Market Entry Analysis: GCC Retail',
    meta: 'Business · 12,000 words · Distinction',
    highlightRow: 5,
  },
  {
    category: 'EXAM PREP',
    title: 'Thermodynamics Final Revision Pack',
    meta: 'Engineering · 80-page guide · Top 10% cohort',
    highlightRow: 2,
  },
]

const LINE_WIDTHS = ['88%', '72%', '95%', '60%', '80%', '48%', '91%']

function DocumentPreview({ highlightRow, isHovered }: { highlightRow: number; isHovered: boolean }) {
  return (
    <div style={{
      position: 'relative',
      flex: '0 0 60%',
      background: '#1C1C1C',
      overflow: 'hidden',
    }}>
      {/* Text lines */}
      <div style={{
        padding: '24px 20px',
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
        filter: `blur(${isHovered ? '2px' : '3.5px'})`,
        transition: 'filter 0.35s ease',
      }}>
        {LINE_WIDTHS.map((w, i) => (
          <div
            key={i}
            style={{
              height: i === highlightRow ? '8px' : '6px',
              width: w,
              borderRadius: '3px',
              background: i === highlightRow
                ? 'rgba(108,198,211,0.3)'
                : 'rgba(255,255,255,0.1)',
            }}
          />
        ))}
      </div>

      {/* Fade overlay */}
      <div style={{
        position: 'absolute',
        bottom: 0,
        left: 0,
        right: 0,
        height: '60px',
        background: 'linear-gradient(transparent, rgba(42,10,20,0.97))',
      }} />
    </div>
  )
}

function SampleCard({ sample, onClickOpen }: { sample: Sample; onClickOpen: () => void }) {
  const [hovered, setHovered] = useState(false)

  return (
    <motion.div
      initial={{ opacity: 0, y: 24 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-60px' }}
      transition={{ duration: 0.5, ease: 'easeOut' }}
      onClick={onClickOpen}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        cursor: 'pointer',
        display: 'flex',
        flexDirection: 'column',
        borderRadius: '16px',
        overflow: 'hidden',
        border: `1px solid ${hovered ? 'rgba(108,198,211,0.28)' : 'rgba(108,198,211,0.1)'}`,
        background: 'rgba(255,255,255,0.02)',
        backdropFilter: 'blur(16px)',
        transition: 'border-color 0.25s ease, box-shadow 0.25s ease, transform 0.25s ease',
        boxShadow: hovered ? '0 0 28px rgba(108,198,211,0.08)' : 'none',
        transform: hovered ? 'translateY(-4px)' : 'translateY(0)',
        aspectRatio: '4/5',
      }}
    >
      <DocumentPreview highlightRow={sample.highlightRow} isHovered={hovered} />

      {/* Bottom content */}
      <div style={{
        flex: 1,
        padding: '16px 18px 20px',
        display: 'flex',
        flexDirection: 'column',
        gap: '8px',
      }}>
        {/* Category badge */}
        <span style={{
          display: 'inline-block',
          padding: '3px 10px',
          borderRadius: '100px',
          border: '1px solid rgba(108,198,211,0.3)',
          background: 'rgba(108,198,211,0.06)',
          fontFamily: "'Cairo', sans-serif",
          fontSize: '10px',
          fontWeight: 600,
          letterSpacing: '0.08em',
          color: '#C6F432',
          alignSelf: 'flex-start',
        }}>
          {sample.category}
        </span>

        <h3 style={{
          fontFamily: "'Cairo', sans-serif",
          fontWeight: 700,
          fontSize: '15px',
          color: '#F2F2EC',
          lineHeight: 1.35,
          letterSpacing: '0.02em',
        }}>
          {sample.title}
        </h3>

        <p style={{
          fontFamily: "'Cairo', sans-serif",
          fontSize: '12px',
          color: '#DADAD2',
          lineHeight: 1.5,
        }}>
          {sample.meta}
        </p>

        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: '6px',
          marginTop: 'auto',
          paddingTop: '6px',
          borderTop: '1px solid rgba(255,255,255,0.05)',
        }}>
          <Lock size={11} color="#8A8A85" />
          <span style={{
            fontFamily: "'Cairo', sans-serif",
            fontSize: '11px',
            color: '#8A8A85',
          }}>
            Preview locked · Inquire for samples
          </span>
        </div>
      </div>
    </motion.div>
  )
}

export default function SampleGallery() {
  const [modalOpen, setModalOpen] = useState(false)

  return (
    <section
      id="samples"
      style={{ position: 'relative', zIndex: 2, padding: 'clamp(60px, 8vw, 100px) 24px' }}
    >
      <div style={{ maxWidth: '1160px', margin: '0 auto' }}>
        {/* Eyebrow */}
        <motion.p
          initial={{ opacity: 0, y: 12 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: '-80px' }}
          transition={{ duration: 0.5, ease: 'easeOut' }}
          style={{
            textAlign: 'center',
            fontFamily: "'Cairo', sans-serif",
            fontWeight: 600,
            fontSize: '11px',
            letterSpacing: '0.14em',
            textTransform: 'uppercase',
            color: '#C6F432',
            marginBottom: '12px',
          }}
        >
          Anonymized · Client-Approved
        </motion.p>

        <SectionHeading>Sample Work</SectionHeading>

        <motion.p
          initial={{ opacity: 0, y: 12 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: '-80px' }}
          transition={{ duration: 0.5, ease: 'easeOut', delay: 0.1 }}
          style={{
            textAlign: 'center',
            fontFamily: "'Cairo', sans-serif",
            fontSize: '15px',
            color: '#DADAD2',
            maxWidth: '540px',
            margin: '-8px auto 8px',
            lineHeight: 1.65,
          }}
        >
          A glimpse into the quality and rigor of our deliverables. All client details removed.
        </motion.p>

        <motion.p
          initial={{ opacity: 0 }}
          whileInView={{ opacity: 1 }}
          viewport={{ once: true }}
          transition={{ duration: 0.5, delay: 0.15 }}
          style={{
            textAlign: 'center',
            fontFamily: "'Cairo', sans-serif",
            fontSize: '12px',
            color: '#8A8A85',
            marginBottom: '48px',
          }}
        >
          Identifying information has been redacted to protect client confidentiality.
        </motion.p>

        {/* Grid */}
        <div className="sample-grid" style={{ marginBottom: '40px' }}>
          {SAMPLES.map((s) => (
            <SampleCard key={s.title} sample={s} onClickOpen={() => setModalOpen(true)} />
          ))}
        </div>

        {/* CTA strip */}
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: '-40px' }}
          transition={{ duration: 0.5, ease: 'easeOut' }}
          style={{
            background: 'rgba(255,255,255,0.025)',
            backdropFilter: 'blur(16px)',
            border: '1px solid rgba(108,198,211,0.1)',
            borderRadius: '16px',
            padding: 'clamp(20px, 4vw, 28px) clamp(16px, 3vw, 32px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '16px',
            flexWrap: 'wrap',
          }}
        >
          <p style={{
            fontFamily: "'Cairo', sans-serif",
            fontSize: '15px',
            color: '#E3CCD3',
            fontWeight: 500,
          }}>
            Want to see full samples relevant to your subject?
          </p>
          <NeonButton variant="outline" href="#inquiry">
            Request Samples
          </NeonButton>
        </motion.div>
      </div>

      {/* Modal */}
      <AnimatePresence>
        {modalOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setModalOpen(false)}
              style={{
                position: 'fixed',
                inset: 0,
                background: 'rgba(0,0,0,0.7)',
                backdropFilter: 'blur(6px)',
                zIndex: 200,
              }}
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.92, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.92, y: 20 }}
              transition={{ type: 'spring', stiffness: 280, damping: 26 }}
              style={{
                position: 'fixed',
                top: '50%',
                left: '50%',
                transform: 'translate(-50%, -50%)',
                zIndex: 201,
                width: 'min(480px, 90vw)',
                background: 'rgba(42,10,20,0.97)',
                backdropFilter: 'blur(24px)',
                border: '1px solid rgba(108,198,211,0.2)',
                borderRadius: '20px',
                padding: '40px 36px',
                textAlign: 'center',
              }}
            >
              <button
                onClick={() => setModalOpen(false)}
                aria-label="Close modal"
                style={{
                  position: 'absolute',
                  top: '16px',
                  right: '16px',
                  background: 'none',
                  border: '1px solid rgba(108,198,211,0.2)',
                  borderRadius: '8px',
                  padding: '6px',
                  cursor: 'pointer',
                  color: '#C6F432',
                  display: 'flex',
                  alignItems: 'center',
                }}
              >
                <X size={16} />
              </button>

              <div style={{
                width: '56px',
                height: '56px',
                borderRadius: '50%',
                background: 'rgba(108,198,211,0.08)',
                border: '1px solid rgba(108,198,211,0.3)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                margin: '0 auto 20px',
                color: '#C6F432',
              }}>
                <Lock size={22} />
              </div>

              <h3 style={{
                fontFamily: "'Cairo', sans-serif",
                fontWeight: 700,
                fontSize: '20px',
                letterSpacing: '0.03em',
                color: '#F2F2EC',
                marginBottom: '12px',
              }}>
                Full Samples Available
              </h3>

              <p style={{
                fontFamily: "'Cairo', sans-serif",
                fontSize: '15px',
                color: '#DADAD2',
                lineHeight: 1.65,
                marginBottom: '28px',
              }}>
                Full samples available after inquiry. Contact us to view work relevant to your subject and academic level.
              </p>

              <NeonButton variant="solid" href="#inquiry" onClick={() => setModalOpen(false)}>
                Submit Inquiry
              </NeonButton>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      <style>{`
        .sample-grid {
          display: grid;
          grid-template-columns: repeat(3, 1fr);
          gap: 20px;
        }
        @media (max-width: 900px) {
          .sample-grid { grid-template-columns: repeat(2, 1fr); }
        }
        @media (max-width: 600px) {
          .sample-grid { grid-template-columns: 1fr; }
        }
      `}</style>
    </section>
  )
}
