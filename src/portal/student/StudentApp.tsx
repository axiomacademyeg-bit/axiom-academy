import { Suspense, lazy, useEffect, useState } from 'react'
import { CalendarPlus, CalendarDays, Cpu, CreditCard, ExternalLink, Globe, Library, MessageCircleQuestion, Home as HomeIcon, LogOut, Menu, UserRound, BookOpen, Users } from 'lucide-react'
import { Link, usePath } from '../../lib/router'
import { useAuth } from '../../lib/auth'
import { isNative } from '../../lib/native'
import Guard from '../Guard'
import { LogoMark } from '../Shell'
import { NavMarker } from '../motion'
import { Avatar } from '../admin/ui'
import { StudentProvider, useStudent, useT } from './data'
import Home from './Home'
import Book from './Book'
import Sessions from './Sessions'
import Materials from './Materials'
import Payments from './Payments'
import ProfilePage from './Profile'
import Ask from './Ask'
import { ProfileSetup, StartTour, needsProfile, tourDone } from './Onboarding'
import '../admin/crm.css'
import './student.css'
import './planner.css'
import '../axiom.css'
import './axiom-student.css'
import { COURSES_ENABLED } from '../../lib/features'

import { FRIENDS_UPDATED_EVENT, listFriendRequests } from './friendsApi'

const Learning = lazy(() => import('./Learning'))
const JoinGroup = lazy(() => import('./JoinGroup'))
const Friends = lazy(() => import('./Friends'))
const Capstone = lazy(() => import('./Capstone'))

const NAV = [
  { href: '/dashboard', key: 'home', icon: HomeIcon, Page: Home },
  { href: '/dashboard/book', key: 'book', icon: CalendarPlus, Page: Book },
  { href: '/dashboard/sessions', key: 'sessions', icon: CalendarDays, Page: Sessions },
  { href: '/dashboard/learning', key: 'myCourses', icon: BookOpen, Page: Learning },
  { href: '/dashboard/ask', key: 'ask', icon: MessageCircleQuestion, Page: Ask },
  { href: '/dashboard/capstone', key: 'capstoneNav', icon: Cpu, Page: Capstone },
  { href: '/dashboard/materials', key: 'materials', icon: Library, Page: Materials },
  { href: '/dashboard/friends', key: 'friendsNav', icon: Users, Page: Friends },
  { href: '/dashboard/payments', key: 'payments', icon: CreditCard, Page: Payments },
  { href: '/dashboard/profile', key: 'profile', icon: UserRound, Page: ProfilePage },
] as const

const VISIBLE_NAV = COURSES_ENABLED ? NAV : NAV.filter((n) => n.key !== 'myCourses')

export default function StudentApp() {
  const { lang } = useT()
  return (
    <div className="crm student" dir={lang === 'ar' ? 'rtl' : 'ltr'} lang={lang}>
      <Guard roles={['student', 'tutor', 'admin']}>
        <StudentProvider>
          <Layout />
        </StudentProvider>
      </Guard>
    </div>
  )
}

function Layout() {
  const { s, toggle, lang } = useT()
  const { signOut } = useAuth()
  const { me, data, waiting } = useStudent()
  const path = usePath()
  const [menuOpen, setMenuOpen] = useState(false)
  const [tour, setTour] = useState(() => !tourDone())
  const [incomingFriendsCount, setIncomingFriendsCount] = useState(0)

  useEffect(() => {
    let active = true
    const refresh = () => {
      void listFriendRequests()
        .then((rows) => {
          if (active) setIncomingFriendsCount(rows.filter((r) => r.direction === 'incoming').length)
        })
        .catch(() => {})
    }
    refresh()
    window.addEventListener(FRIENDS_UPDATED_EVENT, refresh)
    return () => {
      active = false
      window.removeEventListener(FRIENDS_UPDATED_EVENT, refresh)
    }
  }, [])

  const current = VISIBLE_NAV.find((n) => n.href !== '/dashboard' && path.startsWith(n.href)) ?? VISIBLE_NAV[0]
  const Page = current.Page
  const joinCode = path.match(/^\/dashboard\/join\/([a-z0-9]{10,16})\/?$/)?.[1] ?? null
  const pending = data.sessions.filter((x) => x.status === 'requested').length

  if (me.role === 'student' && needsProfile(me)) return <ProfileSetup />

  return (
    <div className={`crm-layout ${menuOpen ? 'menu-open' : ''}`}>
      <aside className="sidebar">
        <Link href="/dashboard" className="brand" onClick={() => setMenuOpen(false)}>
          <LogoMark size={32} />
          <span><b>Axiom</b><small>{s.portal.toUpperCase()}</small></span>
        </Link>
        <Link href="/dashboard/book" className="side-cta" onClick={() => setMenuOpen(false)}>
          <CalendarPlus size={17} aria-hidden /> {s.book}
        </Link>
        <nav>
          {VISIBLE_NAV.filter((n) => n.key !== 'book').map(({ href, key, icon: Icon }) => (
            <Link key={href} href={href} className={current.href === href ? 'active' : ''} onClick={() => setMenuOpen(false)}
              aria-current={current.href === href ? 'page' : undefined}>
              {current.href === href && <NavMarker group="side" />}
              <Icon size={18} aria-hidden />
              <span>{s[key]}</span>
              {key === 'sessions' && (waiting.length || pending) > 0 && <em>{waiting.length || pending}</em>}
              {key === 'friendsNav' && incomingFriendsCount > 0 && <em>{incomingFriendsCount}</em>}
            </Link>
          ))}
        </nav>
        <div className="sidebar-foot">
          {!isNative && <a href="/" className="side-link"><ExternalLink size={16} aria-hidden /> {s.site}</a>}
          <button className="side-link" onClick={toggle}><Globe size={16} aria-hidden /> {lang === 'ar' ? 'English' : 'العربية'}</button>
          <div className="me">
            <Avatar name={me.full_name || me.email || '?'} />
            <div style={{ minWidth: 0 }}>
              <b className="truncate" dir="auto">{me.full_name || me.email}</b>
              <small className="truncate">{[me.university, me.major].filter(Boolean).join(' · ') || me.email}</small>
            </div>
            <button className="icon" onClick={signOut} aria-label={s.signOut} title={s.signOut}>
              <LogOut size={16} style={{ transform: lang === 'ar' ? 'scaleX(-1)' : undefined }} />
            </button>
          </div>
        </div>
      </aside>
      <div className="scrim" onClick={() => setMenuOpen(false)} />

      <div className="main">
        <div className="mobile-bar">
          <button className="icon menu-btn" onClick={() => setMenuOpen(true)} aria-label="Menu"><Menu size={20} />{incomingFriendsCount > 0 && <i className="menu-dot" aria-hidden />}</button>
          <b>{s[current.key]}</b>
          <Link href="/dashboard/book" className="btn sm primary" aria-label={s.book}><CalendarPlus size={15} /></Link>
        </div>
        <main className="content">
          <Suspense fallback={null}>{joinCode ? <JoinGroup code={joinCode} /> : <Page />}</Suspense>
        </main>
        {tour && me.role === 'student' && <StartTour onDone={() => setTour(false)} />}
      </div>
    </div>
  )
}
