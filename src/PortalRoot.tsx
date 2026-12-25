import { Suspense, lazy } from 'react'
import { AuthProvider } from './lib/auth'
import { usePageMeta } from './lib/seo'
import { isNative } from './lib/native'
import { I18nProvider } from './portal/i18n'
import { COURSES_ENABLED } from './lib/features'

const Login = lazy(() => import('./portal/Login'))
const Dashboard = lazy(() => import('./portal/student/StudentApp'))
const SharePage = lazy(() => import('./portal/SharePage'))
const Admin = lazy(() => import('./portal/admin/AdminApp'))
const Tutor = lazy(() => import('./portal/tutor/TutorApp'))
const InstallPage = lazy(() => import('./portal/InstallPage'))
const LegalPage = lazy(() => import('./portal/LegalPage'))
const CoursesApp = lazy(() => import('./portal/courses/CoursesApp'))
const VerifyCertificate = lazy(() => import('./portal/courses/VerifyCertificate'))
const RatePage = lazy(() => import('./portal/feedback/RatePage'))

function PortalRoutes({ path }: { path: string }) {
  usePageMeta(path)
  const share = path.match(/^\/share\/([0-9a-f-]{36})$/)
  if (share) return <Suspense fallback={null}><SharePage token={share[1]} /></Suspense>
  const rate = path.match(/^\/rate\/([0-9a-f-]{36})$/)
  if (rate) return <Suspense fallback={null}><RatePage token={rate[1]} /></Suspense>
  const verify = path.match(/^\/verify\/([A-Za-z0-9-]+)$/)
  if (COURSES_ENABLED && !isNative && verify) return <Suspense fallback={null}><VerifyCertificate code={verify[1]} /></Suspense>
  if (COURSES_ENABLED && !isNative && /^\/courses\/[a-z0-9-]+$/.test(path)) return <Suspense fallback={null}><CoursesApp /></Suspense>
  const page = path === '/app' && !isNative ? <InstallPage /> : path === '/privacy' ? <LegalPage kind="privacy" /> : path === '/delete-account' ? <LegalPage kind="deletion" /> : path === '/login' ? <Login /> : path === '/dashboard' || path.startsWith('/dashboard/') ? <Dashboard /> : path === '/admin' || path.startsWith('/admin/') ? <Admin /> : path === '/tutor' || path.startsWith('/tutor/') ? <Tutor /> : null
  if (page) return <Suspense fallback={null}>{page}</Suspense>
  if (isNative) return <Suspense fallback={null}><Login /></Suspense>
  if (typeof window !== 'undefined' && import.meta.env.PROD) window.location.replace('/')
  return null
}

export default function PortalRoot({ path }: { path: string }) {
  return (
    <I18nProvider>
      <AuthProvider>
        <PortalRoutes path={path} />
      </AuthProvider>
    </I18nProvider>
  )
}
