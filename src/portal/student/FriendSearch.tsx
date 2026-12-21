import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Check, UserPlus } from 'lucide-react'
import {
  FriendApiError,
  findStudent,
  sendFriendRequest,
  type FriendRequestRowData,
  type StudentSearchResult,
} from './friendsApi'
import { useT } from './data'

interface Props {
  incomingRequests: FriendRequestRowData[]
  onAcceptIncoming: (request: FriendRequestRowData) => Promise<void>
  onMutated: () => Promise<void>
}

function isValidQuery(raw: string): boolean {
  const trimmed = raw.trim()
  if (trimmed.includes('@')) return trimmed.length >= 3
  const digits = trimmed.replace(/\D/g, '')
  return digits.length >= 8
}

// A finished-looking email or a full phone number: search starts by itself, no button.
function looksComplete(raw: string): boolean {
  const t = raw.trim()
  if (t.includes('@')) return /^[^@\s]+@[^@\s]+\.([a-z]{3,}|eg)$/i.test(t)
  return t.replace(/\D/g, '').length >= 10
}

export default function FriendSearch({ incomingRequests, onAcceptIncoming, onMutated }: Props) {
  const s = useT().s.friends
  const [query, setQuery] = useState('')
  const [hint, setHint] = useState<string | null>(null)
  const [searching, setSearching] = useState(false)
  const [searched, setSearched] = useState(false)
  const [result, setResult] = useState<StudentSearchResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [actionBusy, setActionBusy] = useState(false)
  const seq = useRef(0)
  const lastQuery = useRef('')

  async function runSearch(trimmed: string) {
    const mine = ++seq.current
    lastQuery.current = trimmed
    setError(null); setHint(null); setSearching(true)
    try {
      const found = await findStudent(trimmed)
      if (mine !== seq.current) return
      setResult(found); setSearched(true)
    } catch (err) {
      if (mine !== seq.current) return
      setResult(null); setSearched(false)
      setError(err instanceof FriendApiError && err.code === 'rate_limited' ? s.rateLimited : s.genericError)
    } finally {
      if (mine === seq.current) setSearching(false)
    }
  }

  // Enter key: search even if the text does not look finished yet.
  function handleSearch(e?: FormEvent) {
    e?.preventDefault()
    const trimmed = query.trim()
    if (!isValidQuery(trimmed)) { setHint(s.searchInvalidHint); setSearched(false); setResult(null); return }
    void runSearch(trimmed)
  }

  useEffect(() => {
    const q = query.trim()
    if (!looksComplete(q) || q === lastQuery.current) return
    const timer = setTimeout(() => { void runSearch(q) }, 600)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query])

  async function handleAdd() {
    if (!result || actionBusy) return
    setActionBusy(true)
    setError(null)
    try {
      const status = await sendFriendRequest(result.student_id)
      if (status === 'sent' || status === 'already_pending') {
        setResult({ ...result, relation: 'pending_out' })
      } else if (status === 'accepted' || status === 'already_friends') {
        setResult({ ...result, relation: 'friends' })
      }
      await onMutated()
    } catch (err) {
      if (err instanceof FriendApiError) {
        if (err.code === 'too_many_requests') setError(s.tooManyRequests)
        else if (err.code === 'self') setError(s.selfError)
        else if (err.code === 'not_found') setError(s.notFound)
        else setError(s.genericError)
      } else {
        setError(s.genericError)
      }
    } finally {
      setActionBusy(false)
    }
  }

  async function handleAccept() {
    if (!result || actionBusy) return
    const req = incomingRequests.find((r) => r.student_id === result.student_id)
    if (!req) {
      await handleAdd()
      return
    }
    setActionBusy(true)
    setError(null)
    try {
      await onAcceptIncoming(req)
      setResult({ ...result, relation: 'friends' })
    } catch {
      setError(s.genericError)
    } finally {
      setActionBusy(false)
    }
  }

  const initial = result?.first_name?.trim().charAt(0).toUpperCase() || '?'

  return (
    <section className="panel fr-search-panel" aria-label={s.searchLabel}>
      <form className="fr-search-form" onSubmit={handleSearch} noValidate>
        <input
          type="text"
          className="fr-search-input"
          value={query}
          onChange={(e) => {
            const v = e.target.value
            setQuery(v)
            setHint(null); setError(null)
            if (!looksComplete(v)) { seq.current++; lastQuery.current = ''; setResult(null); setSearched(false); setSearching(false) }
          }}
          placeholder={s.searchPlaceholder}
          aria-label={s.searchLabel}
          autoComplete="off"
        />
        {searching && <span className="fr-searching" role="status">…</span>}
      </form>

      {hint && <p className="fr-msg fr-hint" role="status">{hint}</p>}
      {error && (
        <div className="fr-msg fr-err" role="alert">
          <span>{error}</span>
          <button type="button" className="btn sm fr-tap" onClick={() => void runSearch(query.trim())} disabled={searching}>
            {s.retry}
          </button>
        </div>
      )}

      {searched && !result && !error && (
        <p className="fr-msg fr-neutral" role="status">{s.notFound}</p>
      )}

      {result && (
        <div className="fr-result">
          <div className="fr-person">
            <span className="fr-avatar" aria-hidden>{initial}</span>
            <div className="fr-person-meta">
              <b>{result.first_name}</b>
              {result.university && <small>{result.university}</small>}
            </div>
          </div>
          <div className="fr-result-act">
            {result.relation === 'none' && (
              <button type="button" className="btn primary fr-tap" onClick={handleAdd} disabled={actionBusy}>
                <UserPlus size={16} aria-hidden />
                <span>{s.addFriend}</span>
              </button>
            )}
            {result.relation === 'pending_out' && (
              <button type="button" className="btn fr-tap" disabled>
                <span>{s.requestSent}</span>
              </button>
            )}
            {result.relation === 'pending_in' && (
              <button type="button" className="btn primary fr-tap" onClick={handleAccept} disabled={actionBusy}>
                <Check size={16} aria-hidden />
                <span>{s.accept}</span>
              </button>
            )}
            {result.relation === 'friends' && (
              <span className="fr-badge">
                <Check size={14} aria-hidden />
                <span>{s.friendsBadge}</span>
              </span>
            )}
          </div>
        </div>
      )}
    </section>
  )
}
