import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import Root from './Root'
import { initNative } from './lib/native'

// After a new deploy, an open tab may ask for old chunk files that no longer exist.
// Reload once to pick up the new build instead of showing a blank page.
window.addEventListener('vite:preloadError', (e) => {
  e.preventDefault()
  const key = 'axiom-chunk-reload'
  if (sessionStorage.getItem(key) === location.pathname) return
  sessionStorage.setItem(key, location.pathname)
  location.reload()
})


initNative()

// Sheen follows the pointer on glass cards and on dashboard surfaces (styled in portal/motion.css)
const SPOT = '.glass-card, .crm .panel, .crm .kpi, .tutor-kpi, .tutor-hero, .tutor-card'
window.addEventListener('pointermove', (e) => {
  const card = (e.target as Element | null)?.closest?.(SPOT) as HTMLElement | null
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
