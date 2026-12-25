import { Capacitor } from '@capacitor/core'
import { App } from '@capacitor/app'
import { Browser } from '@capacitor/browser'
import { StatusBar, Style } from '@capacitor/status-bar'
import { SplashScreen } from '@capacitor/splash-screen'
import { createElement, type AnchorHTMLAttributes, type MouseEvent, type ReactNode } from 'react'
import { navigate, safeNext } from './router'

/** True inside the Android/iOS app (Capacitor), false on the website. */
export const isNative = Capacitor.isNativePlatform()

// Must match appId in capacitor.config.ts, the Android intent-filter, the iOS URL type and Supabase's redirect allow-list.
const APP_SCHEME = 'com.axiomacademyeg.app'

/** Where Supabase sends the user back after Google or an email link. The app can't use a web origin. */
export function authRedirect(next: string | null) {
  const query = next ? `?next=${encodeURIComponent(next)}` : ''
  return isNative ? `${APP_SCHEME}://login${query}` : `${window.location.origin}/login${query}`
}

function safeUrl(value: string): URL | null {
  if (!value.trim()) return null
  try {
    const parsed = new URL(value)
    return ['http:', 'https:', 'mailto:', 'tel:'].includes(parsed.protocol) ? parsed : null
  } catch { return null }
}

/** Open a URL outside the app (Zoom, WhatsApp, downloads, Google sign-in). */
export async function openExternal(url: string) {
  const parsed = safeUrl(url)
  if (!parsed) return
  if (parsed.protocol === 'mailto:' || parsed.protocol === 'tel:') {
    window.location.href = parsed.href
    return
  }
  if (isNative) await Browser.open({ url: parsed.href })
  else window.open(parsed.href, '_blank', 'noopener,noreferrer')
}

/** External destinations must not navigate a native WebView away from the portal. */
export function ExternalLink({ href, children, onClick, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { children?: ReactNode }) {
  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event)
    if (event.defaultPrevented) return
    const parsed = safeUrl(href ?? '')
    if (!parsed) { event.preventDefault(); return }
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      event.preventDefault()
      void openExternal(parsed.href)
    }
  }
  const isHttp = /^https?:$/i.test(safeUrl(href ?? '')?.protocol ?? '')
  const props = !isNative && isHttp
    ? { ...rest, target: rest.target ?? '_blank', rel: rest.rel ?? 'noopener noreferrer' }
    : rest
  return createElement('a', { ...props, href, onClick: handleClick }, children)
}

export async function openFile(url: string) {
  await openExternal(url)
}

/** Download on web; in native apps write to cache and present the OS share sheet. */
export async function saveFile(content: Blob, filename: string) {
  if (isNative) {
    const [{ Filesystem, Directory }, { Share }] = await Promise.all([import('@capacitor/filesystem'), import('@capacitor/share')])
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
      reader.onerror = () => reject(reader.error)
      reader.readAsDataURL(content)
    })
    const cleaned = [...filename].map((c) => (c.charCodeAt(0) < 32 || '\\/:*?"<>|'.includes(c) ? '_' : c)).join('').trim()
    const match = cleaned.match(/^(.*?)(\.[A-Za-z0-9]{1,12})$/)
    const extension = match?.[2] ?? ''
    const stem = (match?.[1] ?? cleaned).replace(/^\.+/, '').replace(/\.+$/, '') || 'file'
    const name = `${stem.slice(0, Math.max(1, 120 - extension.length))}${extension}`
    const { uri } = await Filesystem.writeFile({ path: name, data, directory: Directory.Cache })
    await Share.share({ title: name, files: [uri] }).catch(() => {})
    return
  }
  const href = URL.createObjectURL(content)
  const a = Object.assign(document.createElement('a'), { href, download: filename })
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(href), 60000)
}

/** Native wiring, run once before React renders. No-op on the website. */
export function initNative() {
  if (!isNative) return
  document.documentElement.classList.add('native')
  // An app screen never zooms: iOS zooms into small inputs on focus and the page then scrolls sideways.
  document.querySelector('meta[name="viewport"]')?.setAttribute('content', 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover')

  // Sign-in callback: com.axiomacademyeg.app://login?code=…  (PKCE — the verifier is in this app's storage)
  App.addListener('appUrlOpen', async ({ url }) => {
    const link = new URL(url)
    if (link.host !== 'login') return
    const params = new URLSearchParams(link.search || link.hash.slice(1))
    await Browser.close().catch(() => {})
    const code = params.get('code')
    const next = safeNext(params.get('next'))
    if (code) {
      const { supabase } = await import('./supabase')
      const { error } = await supabase.auth.exchangeCodeForSession(code)
      navigate(error ? '/login?error=link_expired' : `/login${next ? `?next=${encodeURIComponent(next)}` : ''}`)
    } else if (params.get('error') || params.get('error_code')) {
      navigate(`/login?error=${encodeURIComponent(params.get('error_code') ?? params.get('error') ?? 'error')}`)
    }
  })

  // Android back button walks the in-app history, and leaves the app from the first screen.
  App.addListener('backButton', ({ canGoBack }) => {
    if (canGoBack) window.history.back()
    else App.exitApp()
  })

  StatusBar.setStyle({ style: Style.Dark }).catch(() => {})
  SplashScreen.hide().catch(() => {})
}
