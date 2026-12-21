import { useState, type FormEvent } from 'react'
import { Flag, MoreHorizontal, ShieldBan, UserMinus } from 'lucide-react'
import { useT } from './data'
import { blockStudent, removeFriend, reportStudent, type FriendRowData } from './friendsApi'

interface Props {
  friend: FriendRowData
  onMutated: () => Promise<void>
}

type ActiveDialog = 'none' | 'confirm-remove' | 'confirm-block' | 'report'

export default function FriendRow({ friend, onMutated }: Props) {
  const { s: studentStrings, lang } = useT()
  const s = studentStrings.friends
  const [menuOpen, setMenuOpen] = useState(false)
  const [dialog, setDialog] = useState<ActiveDialog>('none')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [reportDone, setReportDone] = useState(false)

  const initial = friend.first_name?.trim().charAt(0).toUpperCase() || '?'
  const sinceFormatted = new Date(friend.since).toLocaleDateString(
    lang === 'ar' ? 'ar-EG' : 'en-GB',
    { year: 'numeric', month: 'short', day: 'numeric' },
  )

  async function handleRemove() {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await removeFriend(friend.student_id)
      setDialog('none')
      await onMutated()
    } catch {
      setError(s.genericError)
    } finally {
      setBusy(false)
    }
  }

  async function handleBlock() {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await blockStudent(friend.student_id)
      setDialog('none')
      await onMutated()
    } catch {
      setError(s.genericError)
    } finally {
      setBusy(false)
    }
  }

  async function handleReport(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    const trimmed = reason.trim()
    if (trimmed.length < 1 || trimmed.length > 500) {
      setError(s.reportCharsError)
      return
    }
    setBusy(true)
    setError(null)
    try {
      await reportStudent(friend.student_id, trimmed)
      setDialog('none')
      setReason('')
      setReportDone(true)
    } catch {
      setError(s.genericError)
    } finally {
      setBusy(false)
    }
  }

  return (
    <li className="fr-row-item">
      <div className="fr-row-main">
        <div className="fr-person">
          <span className="fr-avatar" aria-hidden>{initial}</span>
          <div className="fr-person-meta">
            <b>{friend.first_name}</b>
            <small>
              {friend.university ? `${friend.university} · ` : ''}
              {s.sincePrefix} {sinceFormatted}
            </small>
          </div>
        </div>

        <div className="fr-menu-wrap">
          <button
            type="button"
            className="icon fr-tap"
            aria-label={s.moreActions}
            aria-expanded={menuOpen}
            onClick={() => {
              setMenuOpen((v) => !v)
              setError(null)
            }}
            disabled={busy}
          >
            <MoreHorizontal size={18} aria-hidden />
          </button>

          {menuOpen && (
            <div className="fr-menu" role="menu">
              <button
                type="button"
                role="menuitem"
                className="fr-menu-item fr-tap"
                onClick={() => {
                  setMenuOpen(false)
                  setDialog('confirm-remove')
                  setReportDone(false)
                }}
              >
                <UserMinus size={15} aria-hidden />
                <span>{s.removeFriend}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="fr-menu-item danger fr-tap"
                onClick={() => {
                  setMenuOpen(false)
                  setDialog('confirm-block')
                  setReportDone(false)
                }}
              >
                <ShieldBan size={15} aria-hidden />
                <span>{s.blockStudent}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="fr-menu-item fr-tap"
                onClick={() => {
                  setMenuOpen(false)
                  setDialog('report')
                  setReportDone(false)
                }}
              >
                <Flag size={15} aria-hidden />
                <span>{s.reportStudent}</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {reportDone && <p className="fr-msg fr-ok" role="status">{s.reportSent}</p>}

      {dialog === 'confirm-remove' && (
        <div className="fr-inline-box" role="region" aria-label={s.removeFriend}>
          <p>{s.confirmRemove}</p>
          {error && <p className="fr-err-text">{error}</p>}
          <div className="fr-inline-actions">
            <button type="button" className="btn danger fr-tap" onClick={handleRemove} disabled={busy}>
              {s.confirmBtn}
            </button>
            <button type="button" className="btn fr-tap" onClick={() => setDialog('none')} disabled={busy}>
              {s.cancelBtn}
            </button>
          </div>
        </div>
      )}

      {dialog === 'confirm-block' && (
        <div className="fr-inline-box" role="region" aria-label={s.blockStudent}>
          <p>{s.confirmBlock}</p>
          {error && <p className="fr-err-text">{error}</p>}
          <div className="fr-inline-actions">
            <button type="button" className="btn danger fr-tap" onClick={handleBlock} disabled={busy}>
              {s.confirmBtn}
            </button>
            <button type="button" className="btn fr-tap" onClick={() => setDialog('none')} disabled={busy}>
              {s.cancelBtn}
            </button>
          </div>
        </div>
      )}

      {dialog === 'report' && (
        <form className="fr-inline-box" onSubmit={handleReport} noValidate>
          <label className="fr-report-label" htmlFor={`rep-${friend.student_id}`}>
            {s.reportPrompt}
          </label>
          <textarea
            id={`rep-${friend.student_id}`}
            className="fr-report-input"
            rows={3}
            maxLength={500}
            value={reason}
            onChange={(e) => {
              setReason(e.target.value)
              if (error) setError(null)
            }}
            placeholder={s.reportPlaceholder}
            disabled={busy}
          />
          {error && <p className="fr-err-text">{error}</p>}
          <div className="fr-inline-actions">
            <button type="submit" className="btn primary fr-tap" disabled={busy}>
              {s.reportSubmit}
            </button>
            <button
              type="button"
              className="btn fr-tap"
              onClick={() => {
                setDialog('none')
                setError(null)
              }}
              disabled={busy}
            >
              {s.cancelBtn}
            </button>
          </div>
        </form>
      )}
    </li>
  )
}
