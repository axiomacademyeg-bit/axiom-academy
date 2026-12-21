import { supabase } from '../../lib/supabase'

export type FriendRelation = 'none' | 'pending_out' | 'pending_in' | 'friends'

export interface StudentSearchResult {
  student_id: string
  first_name: string
  university: string | null
  relation: FriendRelation
}

export type SendFriendRequestStatus = 'sent' | 'accepted' | 'already_friends' | 'already_pending'

export interface FriendRowData {
  friendship_id: string
  student_id: string
  first_name: string
  university: string | null
  since: string
}

export interface FriendRequestRowData {
  request_id: string
  direction: 'incoming' | 'outgoing'
  student_id: string
  first_name: string
  university: string | null
  created_at: string
}

export interface BlockedStudentRow {
  student_id: string
  first_name: string
}

export interface FriendSettingsRow {
  discoverable: boolean
}

export class FriendApiError extends Error {
  readonly code: string
  constructor(code: string, message?: string) {
    super(message || code)
    this.name = 'FriendApiError'
    this.code = code
  }
}

const KNOWN_CODES = ['rate_limited', 'not_found', 'self', 'too_many_requests'] as const

function extractErrorCode(err: { message?: string; code?: string; details?: string }): string {
  const haystack = `${err.message ?? ''} ${err.details ?? ''} ${err.code ?? ''}`.toLowerCase()
  for (const code of KNOWN_CODES) {
    if (haystack.includes(code)) return code
  }
  return err.message || 'unknown_error'
}

type RpcInvoker = {
  rpc: (
    fn: string,
    args?: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { message?: string; code?: string; details?: string } | null }>
}

async function callRpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const client = supabase as unknown as RpcInvoker
  const { data, error } = await client.rpc(fn, args)
  if (error) {
    throw new FriendApiError(extractErrorCode(error), error.message)
  }
  return data as T
}

function notifyFriendEvent(kind: 'request' | 'accepted', otherStudentId: string): void {
  void supabase.functions
    .invoke('friend-notify', {
      body: { kind, other_student_id: otherStudentId },
    })
    .catch(() => {})
}

export const FRIENDS_UPDATED_EVENT = 'axiom-friends-updated'

export function emitFriendsUpdated(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(FRIENDS_UPDATED_EVENT))
  }
}

export async function findStudent(query: string): Promise<StudentSearchResult | null> {
  const rows = await callRpc<StudentSearchResult[] | null>('find_student', { p_query: query })
  if (!Array.isArray(rows) || rows.length === 0) return null
  return rows[0]
}

export async function sendFriendRequest(studentId: string): Promise<SendFriendRequestStatus> {
  const status = await callRpc<SendFriendRequestStatus>('send_friend_request', { p_student: studentId })
  if (status === 'sent') {
    notifyFriendEvent('request', studentId)
  } else if (status === 'accepted') {
    notifyFriendEvent('accepted', studentId)
  }
  emitFriendsUpdated()
  return status
}

export async function respondFriendRequest(
  requestId: string,
  accept: boolean,
  otherStudentId?: string,
): Promise<void> {
  await callRpc<void>('respond_friend_request', { p_request: requestId, p_accept: accept })
  if (accept && otherStudentId) {
    notifyFriendEvent('accepted', otherStudentId)
  }
  emitFriendsUpdated()
}

export async function cancelFriendRequest(requestId: string): Promise<void> {
  await callRpc<void>('cancel_friend_request', { p_request: requestId })
  emitFriendsUpdated()
}

export async function removeFriend(studentId: string): Promise<void> {
  await callRpc<void>('remove_friend', { p_student: studentId })
  emitFriendsUpdated()
}

export async function blockStudent(studentId: string): Promise<void> {
  await callRpc<void>('block_student', { p_student: studentId })
  emitFriendsUpdated()
}

export async function unblockStudent(studentId: string): Promise<void> {
  await callRpc<void>('unblock_student', { p_student: studentId })
  emitFriendsUpdated()
}

export async function listBlocked(): Promise<BlockedStudentRow[]> {
  const rows = await callRpc<BlockedStudentRow[] | null>('list_blocked')
  return Array.isArray(rows) ? rows : []
}

export async function reportStudent(studentId: string, reason: string): Promise<void> {
  await callRpc<void>('report_student', { p_student: studentId, p_reason: reason })
}

export async function setDiscoverable(on: boolean): Promise<void> {
  await callRpc<void>('set_discoverable', { p_on: on })
}

export async function myFriendSettings(): Promise<boolean> {
  const rows = await callRpc<FriendSettingsRow[] | null>('my_friend_settings')
  if (!Array.isArray(rows) || rows.length === 0) return true
  return Boolean(rows[0].discoverable)
}

export async function listFriends(): Promise<FriendRowData[]> {
  const rows = await callRpc<FriendRowData[] | null>('list_friends')
  return Array.isArray(rows) ? rows : []
}

export async function listFriendRequests(): Promise<FriendRequestRowData[]> {
  const rows = await callRpc<FriendRequestRowData[] | null>('list_friend_requests')
  return Array.isArray(rows) ? rows : []
}

/** The organizer puts picked friends straight into the group class. */
export async function addFriendsToSession(sessionId: string, friendIds: string[]): Promise<{ added: number; skipped: number }> {
  const { data, error } = await supabase.functions.invoke('group-join', { body: { action: 'add_friends', session_id: sessionId, friend_ids: friendIds } })
  if (error || !data?.ok) return { added: 0, skipped: friendIds.length }
  return { added: Array.isArray(data.added) ? data.added.length : 0, skipped: Array.isArray(data.skipped) ? data.skipped.length : 0 }
}
