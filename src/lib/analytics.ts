import { Capacitor } from '@capacitor/core'
import { isNative } from './native'
import { supabase } from './supabase'

// Meta App ID & Client Token come strictly from env/config — never hardcoded.
export const META_APP_ID = import.meta.env.VITE_META_APP_ID ?? ''
export const META_CLIENT_TOKEN = import.meta.env.VITE_META_CLIENT_TOKEN ?? ''

const ATT_PROMPTED_KEY = 'pa_ios_att_prompted_v1'
const REF_CODE_KEY = 'pa_pending_referral_code'

export type AllowedEvent =
  | { name: 'CompleteRegistration'; params?: { method?: string } }
  | { name: 'AddSubject'; params: { subject_name: string; course_code?: string | null; university?: string | null } }
  | { name: 'UploadMaterial'; params: { subject_name: string } }
  | { name: 'SubmitAssignmentRequest'; params: { type: 'assignment' | 'capstone' } }
  | { name: 'Schedule'; params: { subject_name: string } }
  | { name: 'Purchase'; params: { value: number; currency: 'AED' } }

type FbqWindow = Window & {
  fbq?: (...args: unknown[]) => void
  Capacitor?: {
    Plugins?: {
      AppTrackingTransparency?: {
        getStatus?: () => Promise<{ status: string }>
        requestPermission?: () => Promise<{ status: string }>
      }
      FacebookLogin?: {
        logEvent?: (opts: { eventName: string; parameters?: Record<string, unknown> }) => Promise<void>
      }
    }
  }
}

let attAuthorized: boolean | null = null
let optedOut = false

export function setAnalyticsOptOut(flag: boolean) {
  optedOut = flag
}

/**
 * iOS App Tracking Transparency (ATT):
 * Called only AFTER signup/login, never on cold first launch.
 * If declined, events are sent in limited mode without device advertising ID.
 */
export async function requestTrackingAfterAuth(): Promise<'authorized' | 'limited'> {
  if (!isNative || Capacitor.getPlatform() !== 'ios') {
    attAuthorized = true
    return 'authorized'
  }
  try {
    const win = window as FbqWindow
    const att = win.Capacitor?.Plugins?.AppTrackingTransparency
    if (!att?.requestPermission) {
      attAuthorized = false
      return 'limited'
    }
    const already = localStorage.getItem(ATT_PROMPTED_KEY)
    const res = already && att.getStatus ? await att.getStatus() : await att.requestPermission()
    localStorage.setItem(ATT_PROMPTED_KEY, '1')
    attAuthorized = res?.status === 'authorized'
    return attAuthorized ? 'authorized' : 'limited'
  } catch {
    attAuthorized = false
    return 'limited'
  }
}

const STANDARD_EVENTS = new Set(['CompleteRegistration', 'Schedule', 'Purchase'])

/**
 * Log one of the 6 privacy-safe funnel events.
 * Never includes file contents, grades, or message text.
 */
export function trackGrowthEvent(event: AllowedEvent) {
  if (optedOut) return
  const cleanParams: Record<string, string | number> = {
    ...(event.params ?? {}),
    ...(isNative ? { tracking_mode: attAuthorized ? 'full' : 'limited' } : {}),
  }

  try {
    const win = window as FbqWindow
    // Native Meta SDK bridge if installed & configured via env
    if (isNative && META_APP_ID && META_CLIENT_TOKEN && win.Capacitor?.Plugins?.FacebookLogin?.logEvent) {
      void win.Capacitor.Plugins.FacebookLogin.logEvent({
        eventName: event.name,
        parameters: cleanParams,
      }).catch(() => {})
    }
    // Web Meta Pixel bridge (only on website where fbq is present)
    if (!isNative && typeof win.fbq === 'function') {
      const cmd = STANDARD_EVENTS.has(event.name) ? 'track' : 'trackCustom'
      win.fbq(cmd, event.name, cleanParams)
    }
  } catch {
    // Analytics never interrupts user actions
  }
}

/** Save a `?ref=PA-XXXXXX` referral code from URL so it attaches after login/signup. */
export function captureReferralFromUrl() {
  try {
    const params = new URLSearchParams(window.location.search)
    const ref = params.get('ref')?.trim().toUpperCase()
    if (ref && /^PA-[A-Z0-9]{4,10}$/.test(ref)) {
      localStorage.setItem(REF_CODE_KEY, ref)
    }
  } catch {
    // ignore storage errors
  }
}

export function getPendingReferralCode(): string | null {
  try {
    return localStorage.getItem(REF_CODE_KEY)
  } catch {
    return null
  }
}

export async function consumePendingReferralCode(): Promise<void> {
  const code = getPendingReferralCode()
  if (!code) return
  try {
    const { data } = await supabase.rpc('claim_referral_code', { p_code: code })
    if (data?.ok || data?.error === 'self_referral' || data?.error === 'already_paid_student' || data?.error === 'invalid_code') {
      localStorage.removeItem(REF_CODE_KEY)
    }
  } catch {
    // keep for next load if transient network error
  }
}
