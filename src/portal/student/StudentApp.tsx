import { useState } from 'react'
import { CalendarPlus, CalendarDays, ClipboardList, CreditCard, ExternalLink, FolderOpen, Globe, Home as HomeIcon, LogOut, Menu, UserRound } from 'lucide-react'
import { Link, usePath } from '../../lib/router'
import { useAuth } from '../../lib/auth'
import { Capacitor } from '@capacitor/core'
import { isNative } from '../../lib/native'
import Guard from '../Guard'
import { LogoMark } from '../Shell'
import { Avatar } from '../admin/ui'
import { StudentProvider, useStudent, useT } from './data'
import Home from './Home'
import Book from './Book'
import Sessions from './Sessions'
import Materials from './Materials'
import Assignments from './Assignments'
import Payments from './Payments'
import ProfilePage from './Profile'
import '../admin/crm.css'
import './student.css'
import './planner.css'
import '../axiom.css'
import './axiom-student.css'

const NAV = [
  { href: '/dashboard', key: 'home', icon: HomeIcon, Page: Home },
  { href: '/dashboard/book', key: 'book', icon: CalendarPlus, Page: Book },
  { href: '/dashboard/sessions', key: 'sessions', icon: CalendarDays, Page: Sessions },
  { href: '/dashboard/assignments', key: 'assignments', icon: ClipboardList, Page: Assignments },
  { href: '/dashboard/materials', key: 'materials', icon: FolderOpen, Page: Materials },
  { href: '/dashboard/payments', key: 'payments', icon: CreditCard, Page: Payments },
  { href: '/dashboard/profile', key: 'profile', icon: UserRound, Page: ProfilePage },
] as const

// The iOS app offers live sessions only: assignments are requested and paid on the website or WhatsApp (App Store rule 3.1.1).
const IOS_APP = isNative && Capacitor.getPlatform() === 'ios'
const VISIBLE_NAV = IOS_APP ? NAV.filter((n) => n.key !== 'assignments') : NAV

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
  const { me, data } = useStudent()
  const path = usePath()
  const [menuOpen, setMenuOpen] = useState(false)

  const current = VISIBLE_NAV.find((n) => n.href !== '/dashboard' && path.startsWith(n.href)) ?? VISIBLE_NAV[0]
  const Page = current.Page
  const pending = data.sessions.filter((x) => x.status === 'requested').length
  // Open assignments whose last message is from the tutor or the team: waiting for the student.
  const unread = data.tasks.filter((a) => ['assigned', 'in_progress'].includes(a.status)
    && data.messages.filter((m) => m.assignment_id === a.id).at(-1)?.sender !== 'student'
    && data.messages.some((m) => m.assignment_id === a.id)).length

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
              <Icon size={18} aria-hidden />
              <span>{s[key]}</span>
              {key === 'sessions' && pending > 0 && <em>{pending}</em>}
              {key === 'assignments' && unread > 0 && <em>{unread}</em>}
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
          <button className="icon" onClick={() => setMenuOpen(true)} aria-label="Menu"><Menu size={20} /></button>
          <b>{s[current.key]}</b>
          <Link href="/dashboard/book" className="btn sm primary" aria-label={s.book}><CalendarPlus size={15} /></Link>
        </div>
        <main className="content">
          <Page />
        </main>
      </div>
    </div>
  )
}
