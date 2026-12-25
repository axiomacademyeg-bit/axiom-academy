import { Capacitor } from '@capacitor/core'
import { registerPlugin } from '@capacitor/core'
import { isNative } from './native'

export type CoursePlatform = 'ios' | 'android' | 'windows' | 'mac'
export interface CourseDevice { device_id: string; platform: CoursePlatform; label: string }
interface DesktopBridge { platform: 'windows' | 'mac'; label: string; deviceId(): Promise<string> }
declare global { interface Window { academyDesktop?: DesktopBridge } }

const desktop = (): DesktopBridge | undefined => typeof window === 'undefined' ? undefined : window.academyDesktop
const Device = registerPlugin<{ getId(): Promise<{ identifier: string }> }>('Device')
export const isDesktopApp = () => Boolean(desktop())
export const canWatchCourses = () => isNative || isDesktopApp()

/** Supplies the stable app/device identity used by a future protected course player. */
export async function courseDevice(): Promise<CourseDevice | null> {
  const d = desktop()
  if (d) return { device_id: await d.deviceId(), platform: d.platform, label: d.label.slice(0, 80) }
  if (!isNative) return null
  const platform = Capacitor.getPlatform() === 'ios' ? 'ios' : 'android'
  const label = Capacitor.getPlatform() === 'ios' ? 'iPhone or iPad' : 'Android device'
  let id: string
  if (platform === 'android') {
    try { id = (await Device.getId()).identifier } catch { return null }
  } else {
    // iOS needs a Keychain-backed plugin before protected courses are enabled.
    return null
  }
  return { device_id: `${platform}-${id}`.slice(0, 128), platform, label }
}
