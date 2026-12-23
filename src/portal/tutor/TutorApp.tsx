import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { BookOpen, CalendarDays, Globe, Home as HomeIcon, LogOut, MessageSquare, RefreshCw, User, Users } from 'lucide-react'
import { useAuth } from '../../lib/auth'
import { Link, navigate, usePath } from '../../lib/router'
import Guard from '../Guard'
import SupportChat from '../support/SupportChat'
import { LogoMark } from '../Shell'
import { NavMarker } from '../motion'
import { call, getExtKey, setExtKey, useT, type Item, type Notice } from './api'
import Enter from './Enter'
import Home from './Home'
import Schedule from './Schedule'
import SessionPage from './SessionPage'
import Students from './Students'
import Profile from './Profile'
import '../admin/crm.css'
import '../student/student.css'
import '../student/planner.css'
import '../axiom.css'
import '../student/axiom-student.css'
import './tutor.css'

import { COURSES_ENABLED } from '../../lib/features'
const CourseStudio = lazy(() => import('./CourseStudio'))

type Route = 'home' | 'schedule' | 'session' | 'students' | 'questions' | 'profile' | 'courses'

function parseRoute(path: string): { route: Route; id: string | null } {
  if (path === '/tutor/schedule') return { route: 'schedule', id: null }
  if (COURSES_ENABLED && path === '/tutor/courses') return { route: 'courses', id: null }
  const sm = path.match(/^\/tutor\/sessions\/((?:x:)?[0-9a-f-]{36})$/i)
  if (sm) return { route: 'session', id: sm[1] }
  const stm = path.match(/^\/tutor\/students\/([0-9a-f-]{36})$/i)
  if (stm) return { route: 'students', id: stm[1] }
  if (path === '/tutor/students') return { route: 'students', id: null }
  if (path === '/tutor/questions') return { route: 'questions', id: null }
  if (path === '/tutor/profile') return { route: 'profile', id: null }
  return { route: 'home', id: null }
}

export default function TutorApp() {
  const { lang } = useT()
  const path = usePath()
  // Read the per-device key from #k= during the first render, before any redirect can drop the fragment.
  useState(() => {
    const m = window.location.hash.match(/^#k=([^&]+)/)
    if (m && window.location.pathname !== '/tutor/enter') {
      setExtKey(decodeURIComponent(m[1]))
      window.history.replaceState(null, '', window.location.pathname + window.location.search)
    }
    return null
  })
  return (
    <div className="crm student tutor" dir={lang === 'ar' ? 'rtl' : 'ltr'} lang={lang}>
      {path === '/tutor/enter' ? <Enter /> : <Guard roles={['tutor']}><Dashboard path={path} /></Guard>}
    </div>
  )
}

function Dashboard({ path }: { path: string }) {
  const { s, toggle, locale } = useT()
  const { profile, signOut } = useAuth()
  const [own, setOwn] = useState<Item[] | null>(null)
  const [extItems, setExtItems] = useState<Item[]>([])
  // External items stay on screen until the next answer arrives, so a slow or failed reload never makes them flicker.
  const items = useMemo(() => (own === null ? null : extItems.length ? [...own, ...extItems].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)) : own), [own, extItems])
  const [failed, setFailed] = useState(false)
  const [unread, setUnread] = useState(0)
  const [notice, setNotice] = useState<Notice | null>(null)
  const jumped = useRef(false)

  // Preserve ?open=<threadId> links from WhatsApp alerts on any /tutor URL.
  useEffect(() => {
    if (path === '/tutor' && new URLSearchParams(window.location.search).has('open')) {
      jumped.current = true
      navigate(`/tutor/questions${window.location.search}`)
    }
  }, [path])

  // If the tutor lands on bare /tutor with an unread question waiting, jump to Questions once.
  const onUnread = useCallback((n: number) => {
    setUnread(n)
    if (!jumped.current) {
      jumped.current = true
      if (n && window.location.pathname.replace(/\/+$/, '') === '/tutor') navigate('/tutor/questions')
    }
  }, [])

  const loadSeq = useRef(0)

  const load = useCallback(async () => {
    const seq = ++loadSeq.current
    const extKey = getExtKey()
    const mainP = call<{ sessions: Item[] }>({ action: 'list' })
    const extP = extKey ? call<{ items: Item[] }>({ action: 'ext_list', key: extKey }).catch(() => ({ data: null, error: 'unavailable' })) : null

    const { data } = await mainP
    if (seq !== loadSeq.current) return
    if (!data) {
      setFailed(true)
      return
    }
    setFailed(false)
    setOwn(data.sessions)

    if (extP) {
      const extRes = await extP
      if (seq !== loadSeq.current) return
      const list = extRes.data?.items
      if (Array.isArray(list)) setExtItems(list)
    } else setExtItems([])
  }, [])

  useEffect(() => {
    const tick = () => { if (document.visibilityState === 'visible') void load() }
    const first = setTimeout(tick, 0), id = setInterval(tick, 60000)
    document.addEventListener('visibilitychange', tick)
    return () => { clearTimeout(first); clearInterval(id); document.removeEventListener('visibilitychange', tick) }
  }, [load])

  const { route, id } = parseRoute(path)
  const needsCount = (items ?? []).filter((x) => x.state === 'respond' || x.state === 'suggest').length
  const waiting = needsCount + unread
  useEffect(() => {
    const pageTitle = route === 'home' ? s.homeTitle : route === 'schedule' || route === 'session' ? s.title : route === 'courses' ? s.nav.courses : route === 'students' ? s.studentsTitle : route === 'questions' ? s.questions : s.profileTitle
    document.title = `${waiting ? `(${waiting}) ` : ''}${pageTitle}`
  }, [waiting, route, s])

  const navItems: { key: 'home' | 'schedule' | 'courses' | 'students' | 'questions' | 'profile'; href: string; icon: typeof HomeIcon; badge?: number }[] = [
    { key: 'home', href: '/tutor', icon: HomeIcon },
    { key: 'schedule', href: '/tutor/schedule', icon: CalendarDays, badge: needsCount || undefined },
    ...(COURSES_ENABLED ? [{ key: 'courses' as const, href: '/tutor/courses', icon: BookOpen }] : []),
    { key: 'students', href: '/tutor/students', icon: Users },
    { key: 'questions', href: '/tutor/questions', icon: MessageSquare, badge: unread || undefined },
    { key: 'profile', href: '/tutor/profile', icon: User },
  ]
  const activeKey = route === 'session' ? 'schedule' : route
  const onDone = async (n: Notice) => { setNotice(n); await load() }

  return (
    <div className="tutor-layout">
      <aside className="tutor-side">
        <div className="tutor-brand">
          <LogoMark size={32} />
          <div className="grow">
            <small>{s.eyebrow}</small>
            <b className="truncate" dir="auto">{profile?.full_name}</b>
          </div>
        </div>
        <nav className="tutor-nav" aria-label={s.eyebrow}>
          {navItems.map(({ key, href, icon: Icon, badge }) => (
            <Link key={key} href={href} className={activeKey === key ? 'on' : ''} aria-current={activeKey === key ? 'page' : undefined}>
              {activeKey === key && <NavMarker group="tutor-side" />}
              <Icon size={18} aria-hidden />
              <span>{s.nav[key]}</span>
              {badge ? <b className="badge">{badge}</b> : null}
            </Link>
          ))}
        </nav>
        <div className="tutor-side-foot">
          <button className="btn sm" onClick={toggle}><Globe size={15} aria-hidden /> {s.lang}</button>
          <button className="btn sm" onClick={signOut}><LogOut size={15} className="flip" aria-hidden /> {s.signOut}</button>
        </div>
      </aside>

      <div className="tutor-shell">
        <header className="tutor-bar">
          <LogoMark size={30} />
          <div className="grow">
            <small>{s.eyebrow}</small>
            <b className="truncate" dir="auto">{profile?.full_name}</b>
          </div>
          <button className="btn sm" onClick={toggle}><Globe size={15} aria-hidden /> {s.lang}</button>
          <button className="icon" onClick={signOut} aria-label={s.signOut} title={s.signOut}><LogOut size={17} className="flip" /></button>
        </header>

        <main className="tutor-main">
          {route !== 'questions' && route !== 'session' && (
            <div className="page-head">
              <div>
                <h1>{route === 'home' ? s.homeTitle : route === 'schedule' ? s.title : route === 'courses' ? s.nav.courses : route === 'students' ? s.studentsTitle : s.profileTitle}</h1>
                <p>{new Date().toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })} · {s.yourTime}</p>
              </div>
              <button className="icon" onClick={() => void load()} aria-label={s.refresh} title={s.refresh}><RefreshCw size={17} /></button>
            </div>
          )}

          {notice && route !== 'questions' && (
            <p className={`tutor-notice ${notice.ok ? '' : 'bad'}`} role="status">{notice.text}</p>
          )}
          {failed && route !== 'questions' && (
            <p className="tutor-notice bad" role="alert">{s.loadError} <button className="btn sm" onClick={() => void load()}>{s.retry}</button></p>
          )}

          <div hidden={route !== 'questions'}>
            <SupportChat role="tutor" onUnread={onUnread} />
          </div>

          {route !== 'questions' && (
            route === 'profile' ? <Profile />
              : route === 'courses' ? <Suspense fallback={null}><CourseStudio /></Suspense>
              : route === 'students' ? <Students studentId={id} />
                : items === null ? (!failed && <p className="tutor-empty">{s.loading}</p>)
                  : route === 'home' ? <Home items={items} unread={unread} onDone={onDone} />
                    : route === 'schedule' ? <Schedule items={items} onDone={onDone} />
                      : <SessionPage items={items} id={id!} onDone={onDone} />
          )}
        </main>
      </div>

      <nav className="tutor-bottom" aria-label={s.eyebrow}>
        {navItems.map(({ key, href, icon: Icon, badge }) => (
          <Link key={key} href={href} className={activeKey === key ? 'on' : ''} aria-current={activeKey === key ? 'page' : undefined}>
            {activeKey === key && <NavMarker group="tutor-bottom" />}
            <Icon size={20} aria-hidden />
            <span>{s.nav[key]}</span>
            {badge ? <b className="badge">{badge}</b> : null}
          </Link>
        ))}
      </nav>
    </div>
  )
}
