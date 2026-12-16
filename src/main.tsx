import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import Root from './Root'
import { initNative } from './lib/native'

initNative()

// Liquid-glass sheen follows the pointer on any .glass-card
window.addEventListener('pointermove', (e) => {
  const card = (e.target as Element | null)?.closest?.('.glass-card') as HTMLElement | null
  if (!card) return
  const r = card.getBoundingClientRect()
  card.style.setProperty('--mx', `${e.clientX - r.left}px`)
  card.style.setProperty('--my', `${e.clientY - r.top}px`)
}, { passive: true })

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
)
