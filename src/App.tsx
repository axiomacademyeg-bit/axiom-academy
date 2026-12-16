import { useCallback, useState } from 'react'
import IntroLoader from './components/IntroLoader'
import Background from './components/Background'
import Navbar from './sections/Navbar'
import Hero from './sections/Hero'
import Services from './sections/Services'
import Stats from './sections/Stats'
import SubjectGrid from './sections/SubjectGrid'
import HowItWorks from './sections/HowItWorks'
import InquiryForm from './sections/InquiryForm'
import ContactGrid from './sections/ContactGrid'
import SocialEcosystem from './sections/SocialEcosystem'
import FAQ from './sections/FAQ'
import Footer from './sections/Footer'
import FloatingWhatsApp from './sections/FloatingWhatsApp'
import GetAppBar from './sections/GetAppBar'

export default function App() {
  const [revealed, setRevealed] = useState(() => typeof window === 'undefined')
  const handleReveal = useCallback(() => setRevealed(true), [])

  return (
    <div style={{ position: 'relative', minHeight: '100vh' }}>
      <IntroLoader onReveal={handleReveal} />
      <Background />
      <Navbar />
      <main style={{ position: 'relative', zIndex: 2 }}>
        <Hero />
        <div className="section-divider" style={{ margin: '0 5%' }} />
        <Services />
        <div className="section-divider" style={{ margin: '0 5%' }} />
        <Stats />
        <div className="section-divider" style={{ margin: '0 5%' }} />
        <SubjectGrid />
        <div className="section-divider" style={{ margin: '0 5%' }} />
        <HowItWorks />
        <div className="section-divider" style={{ margin: '0 5%' }} />
        <InquiryForm />
        <div className="section-divider" style={{ margin: '0 5%' }} />
        <ContactGrid />
        <div className="section-divider" style={{ margin: '0 5%' }} />
        <SocialEcosystem />
        <div className="section-divider" style={{ margin: '0 5%' }} />
        <FAQ />
      </main>
      <Footer />
      <FloatingWhatsApp />
      {revealed && <GetAppBar />}
    </div>
  )
}
