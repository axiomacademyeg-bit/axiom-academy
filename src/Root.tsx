import { Suspense, lazy } from 'react'
import { usePath } from './lib/router'
import { LangProvider } from './portal/lang'
import CourseCatalog from './portal/courses/CourseCatalog'
import { COURSES_ENABLED } from './lib/features'

// Keep AuthProvider, Supabase SDK, portal i18n dictionaries, and SEO subjects catalog out of /courses.
const PortalRoot = lazy(() => import('./PortalRoot'))

function Routes() {
  const rawPath = usePath()
  const path = rawPath.replace(/\/+$/, '') || '/'
  if (COURSES_ENABLED && path === '/courses') return <CourseCatalog />
  return <Suspense fallback={null}><PortalRoot path={path} /></Suspense>
}

export default function Root() {
  return (
    <LangProvider>
      <Routes />
    </LangProvider>
  )
}
