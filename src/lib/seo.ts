import { useEffect } from 'react'
import { getSubjectBySlug, SUBJECT_CATALOG } from './subjects'

export const SITE_ORIGIN = 'https://axiomacademyeg.com'
export const DEFAULT_OG_IMAGE = `${SITE_ORIGIN}/images/og-cover.png`

export interface RouteMeta {
  path: string
  title: string
  description: string
  canonical: string
  ogTitle?: string
  ogDescription?: string
  ogImage?: string
  ogType?: 'website' | 'article'
  locale?: string
  lang?: 'en' | 'ar'
  dir?: 'ltr' | 'rtl'
  priority?: string
  changefreq?: string
  hreflangEn?: string
  hreflangAr?: string
}

const STATIC_ROUTE_META: Record<string, RouteMeta> = {
  '/': {
    path: '/',
    title: 'Axiom Academy — Live University Tutoring in Egypt',
    description:
      'Axiom Academy — Elite 1-on-1 live academic tutoring & mentorship for engineering, medicine, business, finance, computing, law & sciences students at Egyptian private and national universities.',
    ogDescription:
      'Live 1-on-1 sessions with Arabic- and English-speaking university specialists across Engineering, Medicine, Business, Finance, Computing, Law & Sciences. Recording and written notes after every class.',
    canonical: `${SITE_ORIGIN}/`,
    ogType: 'website',
    locale: 'en_GB',
    lang: 'en',
    dir: 'ltr',
    priority: '1.0',
    changefreq: 'weekly',
    hreflangEn: `${SITE_ORIGIN}/`,
    hreflangAr: `${SITE_ORIGIN}/ar`,
  },
  '/ar': {
    path: '/ar',
    title: 'أكسيوم أكاديمي — حصص جامعية مباشرة 1-on-1 | مصر',
    description:
      'أكسيوم أكاديمي — حصص جامعية فردية مباشرة (1-on-1) ومرافقة أكاديمية في الهندسة والطب وإدارة الأعمال والمالية والحاسب والقانون والعلوم لطلاب الجامعات الخاصة والأهلية في مصر.',
    canonical: `${SITE_ORIGIN}/ar`,
    ogType: 'website',
    locale: 'ar_AR',
    lang: 'ar',
    dir: 'rtl',
    priority: '0.9',
    changefreq: 'weekly',
    hreflangEn: `${SITE_ORIGIN}/`,
    hreflangAr: `${SITE_ORIGIN}/ar`,
  },
  '/privacy': {
    path: '/privacy',
    title: 'Privacy Policy | Axiom Academy',
    description:
      'Learn how Axiom Academy collects, uses, and protects your personal information across our website, mobile app, Zoom tutoring sessions, and WhatsApp.',
    canonical: `${SITE_ORIGIN}/privacy`,
    ogType: 'website',
    locale: 'en_GB',
    lang: 'en',
    dir: 'ltr',
    priority: '0.4',
    changefreq: 'monthly',
  },
  '/delete-account': {
    path: '/delete-account',
    title: 'Delete Your Account | Axiom Academy',
    description:
      'Instructions for permanently deleting your Axiom Academy student account and associated study data in the app or by email.',
    canonical: `${SITE_ORIGIN}/delete-account`,
    ogType: 'website',
    locale: 'en_GB',
    lang: 'en',
    dir: 'ltr',
    priority: '0.3',
    changefreq: 'monthly',
  },
}

function buildSubjectMeta(slug: string, lang: 'en' | 'ar' = 'en'): RouteMeta | null {
  const subject = getSubjectBySlug(slug)
  if (!subject) return null
  const enPath = `/subjects/${subject.slug}`
  const arPath = `/ar/subjects/${subject.slug}`
  const path = lang === 'ar' ? arPath : enPath
  return {
    path,
    title:
      lang === 'ar'
        ? `مدرس خصوصي ${subject.nameAr} (${subject.name}) | مصر | أكسيوم أكاديمي`
        : `${subject.name} Tutor | UK & Gulf | Axiom Academy`,
    description: lang === 'ar' ? subject.descriptionAr : subject.description,
    canonical: `${SITE_ORIGIN}${path}`,
    ogType: 'website',
    locale: lang === 'ar' ? 'ar_AR' : 'en_GB',
    lang,
    dir: lang === 'ar' ? 'rtl' : 'ltr',
    priority: subject.isDomain ? '0.8' : '0.7',
    changefreq: 'weekly',
    hreflangEn: `${SITE_ORIGIN}${enPath}`,
    hreflangAr: `${SITE_ORIGIN}${arPath}`,
  }
}

export function getRouteMeta(rawPath: string): RouteMeta | null {
  const clean = rawPath.replace(/\/+$/, '') || '/'
  if (STATIC_ROUTE_META[clean]) return STATIC_ROUTE_META[clean]
  const enSubject = clean.match(/^\/subjects\/([a-z0-9-]+)$/)
  if (enSubject) return buildSubjectMeta(enSubject[1], 'en')
  const arSubject = clean.match(/^\/ar\/subjects\/([a-z0-9-]+)$/)
  if (arSubject) return buildSubjectMeta(arSubject[1], 'ar')
  return null
}

export function getPrerenderRoutes(): RouteMeta[] {
  const enSubjectRoutes = SUBJECT_CATALOG
    .map((s) => buildSubjectMeta(s.slug, 'en'))
    .filter((m): m is RouteMeta => Boolean(m))
  const arSubjectRoutes = SUBJECT_CATALOG
    .map((s) => buildSubjectMeta(s.slug, 'ar'))
    .filter((m): m is RouteMeta => Boolean(m))
  // Axiom: the public site is design/motion/index.html. Only the portal's own legal pages are prerendered;
  // never '/', '/ar' or '/subjects/*' (the inherited marketing pages must not ship).
  void enSubjectRoutes; void arSubjectRoutes
  return [STATIC_ROUTE_META['/privacy'], STATIC_ROUTE_META['/delete-account']].filter(Boolean) as RouteMeta[]
}

function setMetaTag(attr: 'name' | 'property', key: string, value: string) {
  let el = document.head.querySelector(`meta[${attr}="${key}"]`) as HTMLMetaElement | null
  if (!el) {
    el = document.createElement('meta')
    el.setAttribute(attr, key)
    document.head.appendChild(el)
  }
  el.setAttribute('content', value)
}

function setLinkTag(rel: string, hreflang: string | null, href: string) {
  const selector = hreflang
    ? `link[rel="${rel}"][hreflang="${hreflang}"]`
    : `link[rel="${rel}"]:not([hreflang])`
  let el = document.head.querySelector(selector) as HTMLLinkElement | null
  if (!el) {
    el = document.createElement('link')
    el.setAttribute('rel', rel)
    if (hreflang) el.setAttribute('hreflang', hreflang)
    document.head.appendChild(el)
  }
  el.setAttribute('href', href)
}

export function usePageMeta(path: string) {
  useEffect(() => {
    const meta = getRouteMeta(path)
    if (!meta) return
    document.title = meta.title
    document.documentElement.lang = meta.lang ?? 'en'
    document.documentElement.dir = meta.dir ?? 'ltr'
    setMetaTag('name', 'description', meta.description)
    setMetaTag('property', 'og:title', meta.ogTitle ?? meta.title)
    setMetaTag('property', 'og:description', meta.ogDescription ?? meta.description)
    setMetaTag('property', 'og:url', meta.canonical)
    setMetaTag('property', 'og:type', meta.ogType ?? 'website')
    setMetaTag('property', 'og:locale', meta.locale ?? 'en_GB')
    setMetaTag('name', 'twitter:title', meta.ogTitle ?? meta.title)
    setMetaTag('name', 'twitter:description', meta.ogDescription ?? meta.description)
    setLinkTag('canonical', null, meta.canonical)
    if (meta.hreflangEn && meta.hreflangAr) {
      setLinkTag('alternate', 'en', meta.hreflangEn)
      setLinkTag('alternate', 'ar', meta.hreflangAr)
      setLinkTag('alternate', 'x-default', meta.hreflangEn)
    }
  }, [path])
}
