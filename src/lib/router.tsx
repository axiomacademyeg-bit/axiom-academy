/* eslint-disable react-refresh/only-export-components -- provider + hook live together */
import { useEffect, useState, type AnchorHTMLAttributes } from 'react'

// Minimal client-side router: four routes don't need a library. Cloudflare's SPA fallback serves index.html for them.
let ssrPath = '/'

export function setSsrPath(to: string) {
  ssrPath = to.replace(/\/+$/, '') || '/'
}

export function navigate(to: string) {
  window.history.pushState({}, '', to)
  window.dispatchEvent(new PopStateEvent('popstate'))
  window.scrollTo(0, 0)
}

export function usePath() {
  const [path, setPath] = useState(() => (typeof window !== 'undefined' ? window.location.pathname : ssrPath))
  useEffect(() => {
    const onPop = () => setPath(window.location.pathname)
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])
  return path.replace(/\/+$/, '') || '/'
}

export function Link({ href = '/', onClick, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement>) {
  return (
    <a
      href={href}
      onClick={(e) => {
        onClick?.(e)
        if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || !href.startsWith('/')) return
        e.preventDefault()
        navigate(href)
      }}
      {...rest}
    />
  )
}

/** Where to go after sign-in. Same-site portal paths only — never an open redirect. Pure. */
export function safeNext(raw: string | null | undefined): string | null {
  if (!raw || raw.length > 512) return null
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\') || [...raw].some((c) => c.charCodeAt(0) < 0x20)) return null
  return /^\/(?:dashboard|admin|tutor|courses)(?:[/?#]|$)/.test(raw) ? raw : null
}

/** Default landing page for a role. */
export function homeFor(role: 'student' | 'tutor' | 'admin') {
  return role === 'admin' ? '/admin' : role === 'tutor' ? '/tutor' : '/dashboard'
}
