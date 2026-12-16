import { useEffect, type ReactNode } from 'react'
import { useAuth } from '../lib/auth'
import { supabaseConfigured } from '../lib/supabase'
import { homeFor, navigate } from '../lib/router'
import type { AppRole } from '../lib/database.types'
import { CenterMessage } from './Shell'
import { useI18n } from './i18n'

/* UX-only gate. Real enforcement is RLS: a student who forces /admin open just sees empty tables. */
export default function Guard({ roles, children }: { roles: AppRole[]; children: ReactNode }) {
  const { t } = useI18n()
  const { loading, session, profile } = useAuth()

  const wrongRole = Boolean(profile && !roles.includes(profile.role))

  useEffect(() => {
    if (supabaseConfigured && !loading && !session) navigate(`/login?next=${encodeURIComponent(window.location.pathname)}`)
  }, [loading, session])

  // Signed in but on the wrong area (e.g. a student opening /admin): send them to their own home.
  useEffect(() => {
    if (wrongRole && profile) navigate(homeFor(profile.role))
  }, [wrongRole, profile])

  if (!supabaseConfigured) return <CenterMessage>{t.notConfigured}</CenterMessage>
  if (loading || (session && !profile)) return <CenterMessage>{t.loading}</CenterMessage>
  if (!session || !profile) return null
  if (wrongRole) return <CenterMessage>{t.loading}</CenterMessage>
  return <>{children}</>
}
