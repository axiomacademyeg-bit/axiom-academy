import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'

export type Approval = { admin_approval_status?: string; admin_approved_by?: string | null; admin_approved_at?: string | null; admin_approval_revision?: number | null }
/** Missing evidence is a denial, including for legacy rows. */
export function hasAdminApproval(s: Approval | null | undefined): boolean {
 return s?.admin_approval_status === 'APPROVED' && Boolean(s.admin_approved_by && s.admin_approved_at) && Number.isInteger(s.admin_approval_revision)
}
export async function requireAdminApproval(db: SupabaseClient, sessionId: string, revision?: number) {
 const { data, error } = await db.from('sessions').select('admin_approval_status,admin_approved_by,admin_approved_at,admin_approval_revision').eq('id', sessionId).maybeSingle()
 if (error || !hasAdminApproval(data) || (revision !== undefined && data?.admin_approval_revision !== revision)) throw new Error('admin_approval_required')
}
