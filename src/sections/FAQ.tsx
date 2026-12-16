import { useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Plus } from 'lucide-react'
import SectionHeading from '../components/SectionHeading'

interface FAQItem {
  q: string
  a: string
}

const FAQS: FAQItem[] = [
  {
    q: 'How does pricing work?',
    a: "We offer flexible pricing based on your needs — hourly tutoring sessions, monthly mentorship packages, or fixed-price project support. Rates vary by discipline level (undergraduate, master's, professional certification) and region. Submit an inquiry to receive a tailored quote within 24 hours. No hidden fees, no surprise charges.",
  },
  {
    q: 'Is my work kept confidential?',
    a: 'Absolutely. Confidentiality is foundational to our service. We sign NDAs on request, never share or republish your work, and all communication channels are private. Our tutors operate under strict confidentiality agreements, and we never use client work as marketing material without explicit written consent.',
  },
  {
    q: 'Do you offer support in Arabic?',
    a: 'Yes. Our team includes bilingual tutors fluent in both English and Arabic, serving students across Qatar, Kuwait, UAE, and Saudi Arabia. Whether you prefer sessions conducted in Arabic, mixed-language explanations, or written support in either language, we accommodate your preference.',
  },
  {
    q: "What's your refund policy?",
    a: "If you're unsatisfied with your first session, we offer a full refund — no questions asked. For ongoing packages, unused hours are refundable on a pro-rata basis. For project work, milestones are agreed upfront, and refunds apply if deliverables fall short of the agreed scope.",
  },
  {
    q: 'How quickly can I get started?',
    a: 'Most students are matched with a tutor within 24 hours of inquiry. Urgent requests (within 12 hours) are often possible depending on subject and tutor availability. For time-sensitive deadlines, mention "urgent" in your inquiry and we will prioritize your match.',
  },
  {
    q: 'Who are your tutors?',
    a: "Our tutors are verified PhDs, senior postgraduates, and industry professionals — all subject specialists with proven academic and professional credentials. Many hold positions at top-tier universities worldwide and have years of one-to-one tutoring experience. We verify credentials, conduct teaching assessments, and continuously monitor quality.",
  },
  {
    q: "Can you help with my specific university's curriculum?",
    a: "Yes. We tailor support to your university's specific syllabus, marking criteria, and academic style. We work extensively with students from Imperial College, KCL, UCL, Manchester, Edinburgh, Qatar University, Kuwait University, Khalifa University, KFUPM, and many more institutions across the UK and Gulf.",
  },
  {
    q: 'Do you guarantee grades?',
    a: "We don't guarantee specific grades — no ethical academic service can. What we guarantee is rigorous, high-quality support that consistently produces measurable improvement. Our track record shows the overwhelming majority of clients see their grades improve, often substantially, when they engage with our process seriously.",
  },
  {
    q: 'How do online sessions work?',
    a: 'Sessions run on Zoom, Google Meet, or Microsoft Teams — your preference. We use interactive whiteboards, screen sharing, and collaborative documents. Sessions are optionally recorded for your review. Scheduling is flexible across UK and Gulf time zones, including evenings and weekends.',
  },
  {
    q: 'Is this academic dishonesty?',
    a: "No. We provide tutoring, mentorship, and learning support — the same as any qualified tutor or supervisor would. We do not write exams for students, do not submit work on your behalf, and do not engage in plagiarism. Our role is to help you understand material deeply, develop your skills, and produce your own best work.",
  },
]

function AccordionItem({ item, isOpen, onToggle }: { item: FAQItem; isOpen: boolean; onToggle: () => void }) {
  return (
    <div
      onClick={onToggle}
      style={{
        background: 'rgba(255,255,255,0.025)',
        backdropFilter: 'blur(16px)',
        border: `1px solid ${isOpen ? 'rgba(108,198,211,0.28)' : 'rgba(108,198,211,0.08)'}`,
        borderRadius: '14px',
        padding: '20px 24px',
        cursor: 'pointer',
        transition: 'border-color 0.2s ease',
        userSelect: 'none',
      }}
      onMouseEnter={(e) => {
        if (!isOpen) e.currentTarget.style.borderColor = 'rgba(108,198,211,0.18)'
      }}
      onMouseLeave={(e) => {
        if (!isOpen) e.currentTarget.style.borderColor = 'rgba(108,198,211,0.08)'
      }}
    >
      {/* Question row */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '16px' }}>
        <div style={{ flex: 1 }}>
          <p style={{
            fontFamily: "'Cairo', sans-serif",
            fontWeight: 500,
            fontSize: '16px',
            color: isOpen ? '#F2F2EC' : '#E3CCD3',
            lineHeight: 1.45,
            transition: 'color 0.2s ease',
          }}>
            {item.q}
          </p>
          {/* Lime underline on open */}
          <AnimatePresence>
            {isOpen && (
              <motion.div
                initial={{ width: 0 }}
                animate={{ width: '100%' }}
                exit={{ width: 0 }}
                transition={{ duration: 0.28, ease: 'easeOut' }}
                style={{ height: '1.5px', background: '#C6F432', marginTop: '8px', borderRadius: '1px' }}
              />
            )}
          </AnimatePresence>
        </div>

        <motion.div
          animate={{ rotate: isOpen ? 45 : 0 }}
          transition={{ duration: 0.22, ease: 'easeOut' }}
          style={{ flexShrink: 0, color: '#C6F432', display: 'flex' }}
        >
          <Plus size={20} />
        </motion.div>
      </div>

      {/* Answer */}
      <AnimatePresence initial={false}>
        {isOpen && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.32, ease: 'easeOut' }}
            style={{ overflow: 'hidden' }}
          >
            <p style={{
              fontFamily: "'Cairo', sans-serif",
              fontSize: '15px',
              color: '#DADAD2',
              lineHeight: 1.75,
              paddingTop: '16px',
            }}>
              {item.a}
            </p>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

export default function FAQ() {
  const [openIdx, setOpenIdx] = useState<number | null>(null)

  return (
    <section
      id="faq"
      style={{ position: 'relative', zIndex: 2, padding: 'clamp(60px, 8vw, 100px) 24px' }}
    >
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
        Everything You Need to Know
      </motion.p>

      <SectionHeading>Frequently Asked</SectionHeading>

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
          maxWidth: '500px',
          margin: '-8px auto 48px',
          lineHeight: 1.65,
        }}
      >
        Straight answers to the questions students ask us most.
      </motion.p>

      <div style={{ maxWidth: '800px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '12px' }}>
        {FAQS.map((item, i) => (
          <motion.div
            key={item.q}
            initial={{ opacity: 0, y: 16 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, margin: '-40px' }}
            transition={{ duration: 0.45, ease: 'easeOut', delay: i * 0.04 }}
          >
            <AccordionItem
              item={item}
              isOpen={openIdx === i}
              onToggle={() => setOpenIdx(openIdx === i ? null : i)}
            />
          </motion.div>
        ))}
      </div>

      {/* Below CTA */}
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, margin: '-40px' }}
        transition={{ duration: 0.5, ease: 'easeOut', delay: 0.2 }}
        style={{
          maxWidth: '800px',
          margin: '32px auto 0',
          background: 'rgba(255,255,255,0.02)',
          border: '1px solid rgba(108,198,211,0.1)',
          borderRadius: '14px',
          padding: '24px 28px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '20px',
          flexWrap: 'wrap',
        }}
      >
        <p style={{
          fontFamily: "'Cairo', sans-serif",
          fontSize: '15px',
          color: '#DADAD2',
          fontWeight: 500,
        }}>
          Still have a question?
        </p>
        <a
          href="#contact"
          style={{
            fontFamily: "'Cairo', sans-serif",
            fontWeight: 600,
            fontSize: '14px',
            color: '#C6F432',
            textDecoration: 'none',
            padding: '10px 20px',
            border: '1px solid rgba(108,198,211,0.3)',
            borderRadius: '10px',
            background: 'rgba(108,198,211,0.06)',
            transition: 'background 0.2s ease',
          }}
          onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(108,198,211,0.12)' }}
          onMouseLeave={(e) => { e.currentTarget.style.background = 'rgba(108,198,211,0.06)' }}
        >
          Ask Us Directly
        </a>
      </motion.div>
    </section>
  )
}
