import { useCallback, useState } from 'react'
import { BarChart3, BookOpen, CalendarDays, Cpu, Star, Inbox as InboxIcon, BrainCircuit, CreditCard, ExternalLink, Globe, LayoutDashboard, ListChecks, LogOut, Megaphone, Menu, MessagesSquare, Send, Target, Users, UserCog } from 'lucide-react'
import { Link, usePath } from '../../lib/router'
import { useAuth } from '../../lib/auth'
import Guard from '../Guard'
import { LogoMark } from '../Shell'
import { NavMarker } from '../motion'
import { CrmProvider, useCrm, useS } from './data'
import { Avatar } from './ui'
import Overview from './Overview'
import Leads from './Leads'
import FormLeads, { FormLeadAlerts } from './FormLeads'
import Students from './Students'
import Sessions from './Sessions'
import Payments from './Payments'
import Courses from './Courses'
import { COURSES_ENABLED } from '../../lib/features'
import FollowUps from './FollowUps'
import Team from './Team'
import Chats from './Chats'
import Inbox from './Inbox'
import Support from './Support'
import Growth from './Growth'
import Posting from './Posting'
import Capstone from './Capstone'
import Feedback from './Feedback'
import { useFeedbackAttention } from '../feedback/shared'
import { useCapstoneNew } from '../capstone/shared'
import Assistant from './Assistant'
import WhatsAppStop from './WhatsAppStop'
import { support, usePoll } from '../support/api'
import { isNative } from '../../lib/native'
import './crm.css'
import '../axiom.css'

const GROUPS = [
  { title: null, items: [
    { href: '/admin', key: 'overview', icon: LayoutDashboard, Page: Overview },
  ] },
  { title: 'navTeach', items: [
    { href: '/admin/sessions', key: 'sessions', icon: CalendarDays, Page: Sessions },
    { href: '/admin/students', key: 'students', icon: Users, Page: Students },
    { href: '/admin/feedback', key: 'feedbackNav', icon: Star, Page: Feedback },
    { href: '/admin/capstone', key: 'capstoneNav', icon: Cpu, Page: Capstone },
    { href: '/admin/support', key: 'supportNav', icon: MessagesSquare, Page: Support },
    { href: '/admin/inbox', key: 'inbox', icon: InboxIcon, Page: Inbox },
  ] },
  { title: 'navSales', items: [
    { href: '/admin/leads', key: 'leads', icon: Target, Page: Leads },
    { href: '/admin/form-leads', key: 'formLeadsNav', icon: Megaphone, Page: FormLeads },
    { href: '/admin/follow-ups', key: 'followUps', icon: ListChecks, Page: FollowUps },
  ] },
  { title: 'navManage', items: [
    ...(COURSES_ENABLED ? [{ href: '/admin/courses', key: 'courses' as const, icon: BookOpen, Page: Courses }] : []),
    { href: '/admin/payments', key: 'payments', icon: CreditCard, Page: Payments },
    { href: '/admin/team', key: 'team', icon: UserCog, Page: Team },
    { href: '/admin/posting', key: 'postingNav', icon: Send, Page: Posting },
    { href: '/admin/growth', key: 'growthNav', icon: BarChart3, Page: Growth },
    { href: '/admin/chats', key: 'chats', icon: BrainCircuit, Page: Chats },
  ] },
] as const
const NAV = GROUPS.flatMap((g) => [...g.items])

export default function AdminApp() {
  const { lang } = useS()
  return (
    <div className="crm" dir={lang === 'ar' ? 'rtl' : 'ltr'} lang={lang}>
      <Guard roles={['admin']}>
        <CrmProvider>
          <Layout />
        </CrmProvider>
      </Guard>
    </div>
  )
}

function Layout() {
  const { s, toggle, lang } = useS()
  const { profile, signOut } = useAuth()
  const { data } = useCrm()
  const path = usePath()
  const [menuOpen, setMenuOpen] = useState(false)
  const [waiting, setWaiting] = useState({ inbox: 0, support: 0 })
  const loadWaiting = useCallback(async () => {
    const { data: n } = await support<{ inbox: number; support: number }>({ action: 'counts' })
    if (n) setWaiting({ inbox: n.inbox ?? 0, support: n.support ?? 0 })
  }, [])
  usePoll(loadWaiting, 60000)

  const current = NAV.find((n) => n.href !== '/admin' && path.startsWith(n.href)) ?? NAV[0]
  const Page = current.Page

  // Small counters in the sidebar: what needs action.
  const newLeads = data.leads.filter((l) => l.status === 'new').length
  const [now] = useState(() => Date.now())
  const overdue = data.followUps.filter((f) => !f.done && new Date(f.due_at).getTime() < now).length
  const requests = data.sessions.filter((x) => x.status === 'requested').length
  const capNew = useCapstoneNew()
  const fbOpen = useFeedbackAttention()
  const badges: Partial<Record<string, number>> = { feedbackNav: fbOpen, capstoneNav: capNew, leads: newLeads, followUps: overdue, sessions: requests, inbox: waiting.inbox, supportNav: waiting.support }

  const name = profile?.full_name || profile?.email || ''

  return (
    <div className={`crm-layout ${menuOpen ? 'menu-open' : ''}`}>
      <aside className="sidebar">
        <Link href="/admin" className="brand" onClick={() => setMenuOpen(false)}>
          <LogoMark size={32} />
          <span><b>Axiom</b><small>CRM</small></span>
        </Link>
        <nav>
          {GROUPS.map((g) => (
            <div key={g.title ?? 'top'} className="nav-group" role={g.title ? 'group' : undefined} aria-label={g.title ? s[g.title] : undefined}>
              {g.title && <small aria-hidden>{s[g.title]}</small>}
              {g.items.map(({ href, key, icon: Icon }) => (
                <Link key={href} href={href} className={current.href === href ? 'active' : ''} onClick={() => setMenuOpen(false)}
                  aria-current={current.href === href ? 'page' : undefined}>
                  {current.href === href && <NavMarker group="side" />}
                  <Icon size={18} aria-hidden />
                  <span>{s[key]}</span>
                  {!!badges[key] && <em className={key === 'followUps' ? 'warn' : ''}>{badges[key]}</em>}
                </Link>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-foot">
          {!isNative && <a href="/" className="side-link"><ExternalLink size={16} aria-hidden /> {s.site}</a>}
          <button className="side-link" onClick={toggle}><Globe size={16} aria-hidden /> {lang === 'ar' ? 'English' : 'العربية'}</button>
          <div className="me">
            <Avatar name={name} />
            <div style={{ minWidth: 0 }}>
              <b className="truncate" dir="auto">{profile?.full_name || 'Admin'}</b>
              <small className="truncate">{profile?.email}</small>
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
          <LogoMark size={26} />
        </div>
        <main className="content">
          <WhatsAppStop />
          <Page />
        </main>
      </div>
      {/* Its floating button would cover the send button in the two chat pages. */}
      {current.key !== 'inbox' && current.key !== 'supportNav' && <Assistant />}
      <FormLeadAlerts />
    </div>
  )
}
