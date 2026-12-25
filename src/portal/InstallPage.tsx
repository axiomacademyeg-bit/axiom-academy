import { useEffect, useState } from 'react'
import { Download, Laptop, Smartphone } from 'lucide-react'
import { captureReferralFromUrl } from '../lib/analytics'
import Shell, { LogoMark } from './Shell'
import { useI18n } from './i18n'
import { ExternalLink } from '../lib/native'

const APK_URL = ''
const APP_STORE_URL = ''
const DESKTOP_BASE = 'https://media.axiomacademyeg.com/download/'

const T = {
  en: {
    title: 'Get the Axiom Academy app', sub: 'Book sessions, share your materials and follow your payments from your phone.',
    iphone: 'On iPhone', android: 'On Android',
    iBtn: 'Download on the App Store', iHint: 'Free on the App Store for iPhone and iPad.',
    aBtn: 'Download the app', aHint: 'If Android asks, allow “Install unknown apps” for your browser, then tap Install.',
    aWeb: 'Or install from Chrome: menu ⋮ → “Add to Home screen”.', installNow: 'Install now', installed: 'Already installed? Open it from your home screen.',
    computer: 'On your computer', win: 'Download for Windows', mac: 'Download for Mac', dHint: 'The desktop app opens the right Axiom portal for your signed-in role. Recorded courses can use its protected device bridge later.',
  },
  ar: {
    title: 'حمّل تطبيق أكسيوم أكاديمي', sub: 'احجز جلساتك وشارك ملفاتك وتابع مدفوعاتك من هاتفك.',
    iphone: 'على iPhone', android: 'على Android',
    iBtn: 'حمّله من App Store', iHint: 'مجاني على App Store للآيفون والآيباد.',
    aBtn: 'تحميل التطبيق', aHint: 'إذا طلب Android ذلك، اسمح «بتثبيت التطبيقات غير المعروفة» لمتصفحك ثم اضغط تثبيت.',
    aWeb: 'أو ثبّته من Chrome: القائمة ⋮ ← «إضافة إلى الشاشة الرئيسية».', installNow: 'ثبّت الآن', installed: 'مثبّت بالفعل؟ افتحه من شاشتك الرئيسية.',
    computer: 'على الكمبيوتر', win: 'تحميل لـ Windows', mac: 'تحميل لـ Mac', dHint: 'تطبيق الكمبيوتر يفتح بوابة أكسيوم الصحيحة حسب دورك. ويمكن للكورسات المسجلة استخدام جسر الجهاز المحمي لاحقًا.',
  },
}

type InstallPrompt = Event & { prompt: () => Promise<void> }

/** /app — one page for every phone: iPhone goes straight to the App Store, Android gets the APK. */
export default function InstallPage() {
  const { lang } = useI18n()
  const t = T[lang]
  const ua = navigator.userAgent
  const isIOS = /iPhone|iPad|iPod/.test(ua) || (ua.includes('Mac') && navigator.maxTouchPoints > 1)
  const isAndroid = /Android/.test(ua)
  const standalone = window.matchMedia('(display-mode: standalone)').matches

  // Chrome on Android offers a one-tap install for the web app; keep the event so our button can trigger it.
  const [prompt, setPrompt] = useState<InstallPrompt | null>(null)
  const [desktop, setDesktop] = useState<{ win?: string; mac?: string } | null>(null)
  const onComputer = !isIOS && !isAndroid
  useEffect(() => { if (onComputer) void fetch(`${DESKTOP_BASE}latest.json`).then((r) => r.ok ? r.json() : null).then(setDesktop).catch(() => {}) }, [onComputer])
  useEffect(() => {
    captureReferralFromUrl()
    // iPhone/iPad: open the App Store listing right away (the button below stays as a fallback).
    if (isIOS && APP_STORE_URL) window.location.href = APP_STORE_URL
    const keep = (e: Event) => { e.preventDefault(); setPrompt(e as InstallPrompt) }
    window.addEventListener('beforeinstallprompt', keep)
    return () => window.removeEventListener('beforeinstallprompt', keep)
  }, [isIOS])

  const showIOS = isIOS || !isAndroid
  const showAndroid = isAndroid || !isIOS

  return (
    <Shell>
      <div style={{ display: 'grid', placeItems: 'center', padding: '8px 0 48px' }}>
        <div className="glass-card install" style={{ width: 'min(100%, 520px)', padding: 'clamp(24px, 5vw, 36px)' }}>
          <div style={{ display: 'grid', justifyItems: 'center', textAlign: 'center', gap: 10, marginBottom: 22 }}>
            <LogoMark size={64} />
            <h1 style={{ fontSize: 'var(--fs-display)', fontWeight: 800, lineHeight: 1.15 }}>{t.title}</h1>
            <p className="muted">{t.sub}</p>
          </div>

          {standalone && <p className="muted" style={{ textAlign: 'center' }}>{t.installed}</p>}

          {!standalone && showIOS && (
            <section className="install-block">
              <h2><Smartphone size={18} aria-hidden /> {t.iphone}</h2>
              <ExternalLink className="portal-btn solid" href={APP_STORE_URL} style={{ justifyContent: 'center' }}><Download size={17} aria-hidden /> {t.iBtn}</ExternalLink>
              <p className="muted">{t.iHint}</p>
            </section>
          )}

          {!standalone && onComputer && desktop && (desktop.win || desktop.mac) && (
            <section className="install-block">
              <h2><Laptop size={18} aria-hidden /> {t.computer}</h2>
              {desktop.win && <ExternalLink className="portal-btn solid" href={DESKTOP_BASE + desktop.win} style={{ justifyContent: 'center' }}><Download size={17} aria-hidden /> {t.win}</ExternalLink>}
              {desktop.mac && <ExternalLink className="portal-btn ghost" href={DESKTOP_BASE + desktop.mac} style={{ justifyContent: 'center' }}><Download size={17} aria-hidden /> {t.mac}</ExternalLink>}
              <p className="muted">{t.dHint}</p>
            </section>
          )}

          {!standalone && showAndroid && (
            <section className="install-block">
              <h2><Smartphone size={18} aria-hidden /> {t.android}</h2>
              <ExternalLink className="portal-btn solid" href={APK_URL} style={{ justifyContent: 'center' }}><Download size={17} aria-hidden /> {t.aBtn}</ExternalLink>
              <p className="muted">{t.aHint}</p>
              {prompt
                ? <button type="button" className="portal-btn ghost" style={{ justifyContent: 'center' }} onClick={() => prompt.prompt()}>{t.installNow}</button>
                : <p className="muted">{t.aWeb}</p>}
            </section>
          )}
        </div>
      </div>
    </Shell>
  )
}
