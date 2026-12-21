import { Suspense, lazy } from 'react'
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
const Tutor = lazy(() => import('./portal/tutor/TutorApp'))
const InstallPage = lazy(() => import('./portal/InstallPage'))
const LegalPage = lazy(() => import('./portal/LegalPage'))
const CoursesApp = lazy(() => import('./portal/courses/CoursesApp'))
const VerifyCertificate = lazy(() => import('./portal/courses/VerifyCertificate'))

function Routes() {
  const rawPath = usePath()
  const path = rawPath.replace(/\/+$/, '') || '/'
  usePageMeta(path)
  const share = path.match(/^\/share\/([0-9a-f-]{36})$/)
  if (share) return <Suspense fallback={null}><SharePage token={share[1]} /></Suspense>
  const verify = path.match(/^\/verify\/([A-Za-z0-9-]+)$/)
  if (verify) return <Suspense fallback={null}><VerifyCertificate code={verify[1]} /></Suspense>
  if (path === '/courses' || /^\/courses\/[a-z0-9-]+$/.test(path)) return <Suspense fallback={null}><CoursesApp /></Suspense>
  const page = path === '/app' && !isNative ? <InstallPage /> : path === '/privacy' ? <LegalPage kind="privacy" /> : path === '/delete-account' ? <LegalPage kind="deletion" /> : path === '/login' ? <Login /> : path === '/dashboard' || path.startsWith('/dashboard/') ? <Dashboard /> : path === '/admin' || path.startsWith('/admin/') ? <Admin /> : path === '/tutor' || path.startsWith('/tutor/') ? <Tutor /> : null
  if (page) return <Suspense fallback={null}>{page}</Suspense>
  // The app opens on sign-in. On the web every other path belongs to the public site (design/motion),
  // so leave the portal with a full page load instead of rendering any inherited marketing page.
  if (isNative) return <Suspense fallback={null}><Login /></Suspense>
  if (typeof window !== 'undefined' && import.meta.env.PROD) window.location.replace('/')
  return null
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
