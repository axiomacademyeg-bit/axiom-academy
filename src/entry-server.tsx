/* eslint-disable react-refresh/only-export-components -- server prerender entry */
import { renderToString } from 'react-dom/server'
import App from './App'
import ArabicHomePage from './sections/ArabicHomePage'
import SubjectPage from './sections/SubjectPage'
import { AuthProvider } from './lib/auth'
import { setSsrPath } from './lib/router'
import { getPrerenderRoutes, getRouteMeta } from './lib/seo'
import { I18nProvider } from './portal/i18n'
import { LangProvider } from './portal/lang'
import LegalPage from './portal/LegalPage'

function ServerRoute({ path }: { path: string }) {
  if (path === '/privacy') return <LegalPage kind="privacy" />
  if (path === '/delete-account') return <LegalPage kind="deletion" />
  if (path === '/ar') return <ArabicHomePage />
  const subjectMatch = path.match(/^\/subjects\/([a-z0-9-]+)$/)
  if (subjectMatch) return <SubjectPage slug={subjectMatch[1]} locale="en" />
  const arSubjectMatch = path.match(/^\/ar\/subjects\/([a-z0-9-]+)$/)
  if (arSubjectMatch) return <SubjectPage slug={arSubjectMatch[1]} locale="ar" />
  return <App />
}

export function renderPublicRoute(rawPath: string) {
  const path = rawPath.replace(/\/+$/, '') || '/'
  setSsrPath(path)
  const html = renderToString(
    <LangProvider>
      <I18nProvider>
        <AuthProvider>
          <ServerRoute path={path} />
        </AuthProvider>
      </I18nProvider>
    </LangProvider>,
  )
  return {
    html,
    meta: getRouteMeta(path),
  }
}

export { getPrerenderRoutes, getRouteMeta }
