import { Suspense, lazy } from 'react'
import App from './App'
import ArabicHomePage from './sections/ArabicHomePage'
import SubjectPage from './sections/SubjectPage'
import { AuthProvider } from './lib/auth'
import { usePath } from './lib/router'
import { usePageMeta } from './lib/seo'
import { isNative } from './lib/native'
import { I18nProvider } from './portal/i18n'

// Portal pages are split out so the landing page doesn't download the CRM.
const Login = lazy(() => import('./portal/Login'))
const Dashboard = lazy(() => import('./portal/student/StudentApp'))
const SharePage = lazy(() => import('./portal/SharePage'))
const Admin = lazy(() => import('./portal/admin/AdminApp'))
const InstallPage = lazy(() => import('./portal/InstallPage'))
const LegalPage = lazy(() => import('./portal/LegalPage'))

function Routes() {
  const path = usePath()
  usePageMeta(path)
  const share = path.match(/^\/share\/([0-9a-f-]{36})$/)
  if (share) return <Suspense fallback={null}><SharePage token={share[1]} /></Suspense>
  if (path === '/ar') return <ArabicHomePage />
  const subjectMatch = path.match(/^\/subjects\/([a-z0-9-]+)$/)
  if (subjectMatch) return <SubjectPage slug={subjectMatch[1]} locale="en" />
  const arSubjectMatch = path.match(/^\/ar\/subjects\/([a-z0-9-]+)$/)
  if (arSubjectMatch) return <SubjectPage slug={arSubjectMatch[1]} locale="ar" />
  const page = path === '/app' && !isNative ? <InstallPage /> : path === '/privacy' ? <LegalPage kind="privacy" /> : path === '/delete-account' ? <LegalPage kind="deletion" /> : path === '/login' ? <Login /> : path === '/dashboard' || path.startsWith('/dashboard/') ? <Dashboard /> : path === '/admin' || path.startsWith('/admin/') ? <Admin /> : null
  // The app opens on sign-in (which forwards signed-in users to their dashboard), not the marketing site.
  const home = isNative ? <Login /> : <App />
  return page ? <Suspense fallback={null}>{page}</Suspense> : isNative ? <Suspense fallback={null}>{home}</Suspense> : home
}

export default function Root() {
  return (
    <I18nProvider>
      <AuthProvider>
        <Routes />
      </AuthProvider>
    </I18nProvider>
  )
}
