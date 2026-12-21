import { Capacitor } from '@capacitor/core'
import { App } from '@capacitor/app'
import { Browser } from '@capacitor/browser'
import { StatusBar, Style } from '@capacitor/status-bar'
import { SplashScreen } from '@capacitor/splash-screen'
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

/** Open a URL outside the app (Zoom, WhatsApp, downloads, Google sign-in). */
export async function openExternal(url: string) {
  if (isNative) await Browser.open({ url })
  else window.open(url, '_blank', 'noopener')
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
