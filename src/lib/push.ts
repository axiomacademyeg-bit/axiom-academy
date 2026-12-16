import { Capacitor } from '@capacitor/core'
import { PushNotifications } from '@capacitor/push-notifications'
import { supabase } from './supabase'
import { navigate, safeNext } from './router'
import { openExternal } from './native'

const native = Capacitor.isNativePlatform()
const platform = Capacitor.getPlatform() as 'ios' | 'android'
let token: string | null = null
let wired = false

const lang = () => { try { return localStorage.getItem('pa-lang') === 'ar' ? 'ar' : 'en' } catch { return 'en' } }

/** Ask once for permission and save this phone's token for the signed-in user. Safe to call on every sign-in. */
export async function enablePush() {
  if (!native) return
  if (!wired) {
    wired = true
    await PushNotifications.addListener('registration', async ({ value }) => {
      token = value
      const { error } = await supabase.rpc('register_push_token', { p_token: value, p_platform: platform, p_lang: lang() })
      if (error) console.error('[push] register', error.message)
    })
    await PushNotifications.addListener('registrationError', (e) => console.error('[push] registration', e.error))
    // Tapping a notification opens the screen it is about.
    await PushNotifications.addListener('pushNotificationActionPerformed', ({ notification }) => {
      const url = safeNext(typeof notification.data?.url === 'string' ? notification.data.url : null)
      if (url) navigate(url)
      // A payment notification opens the Ziina page itself (only Ziina links are accepted).
      const open = notification.data?.open
      if (typeof open === 'string' && open.startsWith('https://pay.ziina.com/')) openExternal(open).catch(() => {})
    })
  }
  let perm = await PushNotifications.checkPermissions()
  if (perm.receive === 'prompt' || perm.receive === 'prompt-with-rationale') perm = await PushNotifications.requestPermissions()
  if (perm.receive === 'granted') await PushNotifications.register()
}

/** Before signing out: this phone stops receiving the account's notifications. */
export async function disablePush() {
  if (!native || !token) return
  await supabase.rpc('unregister_push_token', { p_token: token })
}
