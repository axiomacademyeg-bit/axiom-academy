import { useCallback, useEffect, useState } from 'react'
import { Check, Shield, UserCheck, Users, X } from 'lucide-react'
import { useT } from './data'
import FriendRow from './FriendRow'
import FriendSearch from './FriendSearch'
import {
  cancelFriendRequest,
  listBlocked,
  listFriendRequests,
  listFriends,
  myFriendSettings,
  respondFriendRequest,
  setDiscoverable,
  unblockStudent,
  type BlockedStudentRow,
  type FriendRequestRowData,
  type FriendRowData,
} from './friendsApi'

type TabKey = 'friends' | 'requests'

function ListSkeleton() {
  return (
    <div className="fr-skeleton-list" aria-busy="true">
      <div className="fr-skeleton-row" />
      <div className="fr-skeleton-row" />
      <div className="fr-skeleton-row" />
    </div>
  )
}

export default function Friends() {
  const s = useT().s.friends
  const [tab, setTab] = useState<TabKey>('friends')

  const [friends, setFriends] = useState<FriendRowData[]>([])
  const [friendsLoading, setFriendsLoading] = useState(true)
  const [friendsError, setFriendsError] = useState<string | null>(null)

  const [requests, setRequests] = useState<FriendRequestRowData[]>([])
  const [requestsLoading, setRequestsLoading] = useState(true)
  const [requestsError, setRequestsError] = useState<string | null>(null)

  const [discoverable, setDiscoverableState] = useState<boolean>(true)
  const [settingsLoading, setSettingsLoading] = useState(true)
  const [settingsError, setSettingsError] = useState<string | null>(null)
  const [savingToggle, setSavingToggle] = useState(false)

  const [blocked, setBlocked] = useState<BlockedStudentRow[]>([])
  const [blockedLoading, setBlockedLoading] = useState(true)
  const [blockedError, setBlockedError] = useState<string | null>(null)

  const [busyId, setBusyId] = useState<string | null>(null)

  const loadFriends = useCallback(async () => {
    setFriendsLoading(true)
    setFriendsError(null)
    try {
      setFriends(await listFriends())
    } catch {
      setFriendsError(s.genericError)
    } finally {
      setFriendsLoading(false)
    }
  }, [s.genericError])

  const loadRequests = useCallback(async () => {
    setRequestsLoading(true)
    setRequestsError(null)
    try {
      setRequests(await listFriendRequests())
    } catch {
      setRequestsError(s.genericError)
    } finally {
      setRequestsLoading(false)
    }
  }, [s.genericError])

  const loadSettings = useCallback(async () => {
    setSettingsLoading(true)
    setSettingsError(null)
    try {
      setDiscoverableState(await myFriendSettings())
    } catch {
      setSettingsError(s.genericError)
    } finally {
      setSettingsLoading(false)
    }
  }, [s.genericError])

  const loadBlocked = useCallback(async () => {
    setBlockedLoading(true)
    setBlockedError(null)
    try {
      setBlocked(await listBlocked())
    } catch {
      setBlockedError(s.genericError)
    } finally {
      setBlockedLoading(false)
    }
  }, [s.genericError])

  const refreshAll = useCallback(async () => {
    await Promise.all([loadFriends(), loadRequests(), loadBlocked()])
  }, [loadFriends, loadRequests, loadBlocked])

  useEffect(() => {
    let active = true
    void listFriends()
      .then((rows) => { if (active) setFriends(rows) })
      .catch(() => { if (active) setFriendsError(s.genericError) })
      .finally(() => { if (active) setFriendsLoading(false) })
    void listFriendRequests()
      .then((rows) => { if (active) setRequests(rows) })
      .catch(() => { if (active) setRequestsError(s.genericError) })
      .finally(() => { if (active) setRequestsLoading(false) })
    void myFriendSettings()
      .then((on) => { if (active) setDiscoverableState(on) })
      .catch(() => { if (active) setSettingsError(s.genericError) })
      .finally(() => { if (active) setSettingsLoading(false) })
    void listBlocked()
      .then((rows) => { if (active) setBlocked(rows) })
      .catch(() => { if (active) setBlockedError(s.genericError) })
      .finally(() => { if (active) setBlockedLoading(false) })
    return () => { active = false }
  }, [s.genericError])

  const incoming = requests.filter((r) => r.direction === 'incoming')
  const outgoing = requests.filter((r) => r.direction === 'outgoing')

  async function handleRespond(req: FriendRequestRowData, accept: boolean) {
    if (busyId) return
    setBusyId(req.request_id)
    setRequestsError(null)
    try {
      await respondFriendRequest(req.request_id, accept, req.student_id)
      await refreshAll()
    } catch {
      setRequestsError(s.genericError)
    } finally {
      setBusyId(null)
    }
  }

  async function handleCancel(req: FriendRequestRowData) {
    if (busyId) return
    setBusyId(req.request_id)
    setRequestsError(null)
    try {
      await cancelFriendRequest(req.request_id)
      await loadRequests()
    } catch {
      setRequestsError(s.genericError)
    } finally {
      setBusyId(null)
    }
  }

  async function handleToggleDiscoverable() {
    if (savingToggle || settingsLoading) return
    const next = !discoverable
    setSavingToggle(true)
    setSettingsError(null)
    setDiscoverableState(next)
    try {
      await setDiscoverable(next)
    } catch {
      setDiscoverableState(!next)
      setSettingsError(s.genericError)
    } finally {
      setSavingToggle(false)
    }
  }

  async function handleUnblock(studentId: string) {
    if (busyId) return
    setBusyId(studentId)
    setBlockedError(null)
    try {
      await unblockStudent(studentId)
      await loadBlocked()
    } catch {
      setBlockedError(s.genericError)
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="fr-page">
      <header className="page-head">
        <div>
          <h1>{s.title}</h1>
          <p className="muted">{s.subtitle}</p>
        </div>
      </header>

      {incoming.length > 0 && (
        <section className="fr-incoming-top" role="alert" aria-live="polite">
          <h2>{s.incomingTop.replace('{n}', String(incoming.length))}</h2>
          <ul>
            {incoming.map((req) => (
              <li key={req.request_id}>
                <span className="fr-avatar" aria-hidden>{req.first_name?.trim().charAt(0).toUpperCase() || '?'}</span>
                <div className="fr-person-meta"><b>{req.first_name}</b>{req.university && <small>{req.university}</small>}</div>
                <button type="button" className="btn primary fr-tap" disabled={busyId === req.request_id} onClick={() => void handleRespond(req, true)}>{s.accept}</button>
                <button type="button" className="btn fr-tap" disabled={busyId === req.request_id} onClick={() => void handleRespond(req, false)}>{s.decline}</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <FriendSearch
        incomingRequests={incoming}
        onAcceptIncoming={(req) => handleRespond(req, true)}
        onMutated={refreshAll}
      />

      <section className="panel">
        <div className="fr-tabs" role="tablist" aria-label={s.title}>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'friends'}
            className={`fr-tab fr-tap${tab === 'friends' ? ' on' : ''}`}
            onClick={() => setTab('friends')}
          >
            <Users size={16} aria-hidden />
            <span>{s.tabFriends} ({friends.length})</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'requests'}
            className={`fr-tab fr-tap${tab === 'requests' ? ' on' : ''}`}
            onClick={() => setTab('requests')}
          >
            <UserCheck size={16} aria-hidden />
            <span>{s.tabRequests} ({requests.length})</span>
          </button>
        </div>

        {tab === 'friends' && (
          <div role="tabpanel">
            {friendsLoading ? (
              <ListSkeleton />
            ) : friendsError ? (
              <div className="fr-msg fr-err" role="alert">
                <span>{friendsError}</span>
                <button type="button" className="btn sm fr-tap" onClick={() => void loadFriends()}>
                  {s.retry}
                </button>
              </div>
            ) : friends.length === 0 ? (
              <div className="empty">
                <p><b>{s.noFriendsTitle}</b></p>
                <p className="muted">{s.noFriendsHint}</p>
              </div>
            ) : (
              <ul className="rows">
                {friends.map((friend) => (
                  <FriendRow key={friend.friendship_id} friend={friend} onMutated={refreshAll} />
                ))}
              </ul>
            )}
          </div>
        )}

        {tab === 'requests' && (
          <div role="tabpanel" className="fr-requests">
            {requestsLoading ? (
              <ListSkeleton />
            ) : requestsError ? (
              <div className="fr-msg fr-err" role="alert">
                <span>{requestsError}</span>
                <button type="button" className="btn sm fr-tap" onClick={() => void loadRequests()}>
                  {s.retry}
                </button>
              </div>
            ) : incoming.length === 0 && outgoing.length === 0 ? (
              <div className="empty">
                <p><b>{s.noRequestsTitle}</b></p>
                <p className="muted">{s.noRequestsHint}</p>
              </div>
            ) : (
              <>
                {incoming.length > 0 && (
                  <div className="fr-req-group">
                    <h2 className="fr-subheading">{s.incomingHeading}</h2>
                    <ul className="rows">
                      {incoming.map((req) => {
                        const initial = req.first_name?.trim().charAt(0).toUpperCase() || '?'
                        const busy = busyId === req.request_id
                        return (
                          <li key={req.request_id} className="fr-req-row">
                            <div className="fr-person">
                              <span className="fr-avatar" aria-hidden>{initial}</span>
                              <div className="fr-person-meta">
                                <b>{req.first_name}</b>
                                {req.university && <small>{req.university}</small>}
                              </div>
                            </div>
                            <div className="fr-req-actions">
                              <button
                                type="button"
                                className="btn primary fr-tap"
                                onClick={() => void handleRespond(req, true)}
                                disabled={busy}
                              >
                                <Check size={15} aria-hidden />
                                <span>{s.accept}</span>
                              </button>
                              <button
                                type="button"
                                className="btn fr-tap"
                                onClick={() => void handleRespond(req, false)}
                                disabled={busy}
                              >
                                <X size={15} aria-hidden />
                                <span>{s.decline}</span>
                              </button>
                            </div>
                          </li>
                        )
                      })}
                    </ul>
                  </div>
                )}

                {outgoing.length > 0 && (
                  <div className="fr-req-group">
                    <h2 className="fr-subheading">{s.outgoingHeading}</h2>
                    <ul className="rows">
                      {outgoing.map((req) => {
                        const initial = req.first_name?.trim().charAt(0).toUpperCase() || '?'
                        const busy = busyId === req.request_id
                        return (
                          <li key={req.request_id} className="fr-req-row">
                            <div className="fr-person">
                              <span className="fr-avatar" aria-hidden>{initial}</span>
                              <div className="fr-person-meta">
                                <b>{req.first_name}</b>
                                {req.university && <small>{req.university}</small>}
                              </div>
                            </div>
                            <div className="fr-req-actions">
                              <button
                                type="button"
                                className="btn fr-tap"
                                onClick={() => void handleCancel(req)}
                                disabled={busy}
                              >
                                <X size={15} aria-hidden />
                                <span>{s.cancelRequest}</span>
                              </button>
                            </div>
                          </li>
                        )
                      })}
                    </ul>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </section>

      <section className="panel fr-privacy">
        <header>
          <h2 className="fr-privacy-title">
            <Shield size={16} aria-hidden />
            <span>{s.privacyHeading}</span>
          </h2>
        </header>

        {settingsLoading ? (
          <div className="fr-skeleton-row" />
        ) : (
          <div className="fr-switch-row">
            <label htmlFor="fr-discoverable" className="fr-switch-label">
              {s.discoverableLabel}
            </label>
            <button
              id="fr-discoverable"
              type="button"
              role="switch"
              aria-checked={discoverable}
              className={`fr-switch fr-tap${discoverable ? ' on' : ''}`}
              onClick={() => void handleToggleDiscoverable()}
              disabled={savingToggle}
            >
              <span className="fr-switch-knob" />
            </button>
          </div>
        )}

        {settingsError && (
          <div className="fr-msg fr-err" role="alert">
            <span>{settingsError}</span>
            <button type="button" className="btn sm fr-tap" onClick={() => void loadSettings()}>
              {s.retry}
            </button>
          </div>
        )}

        <div className="fr-blocked">
          <h3 className="fr-subheading">{s.blockedHeading}</h3>
          {blockedLoading ? (
            <ListSkeleton />
          ) : blockedError ? (
            <div className="fr-msg fr-err" role="alert">
              <span>{blockedError}</span>
              <button type="button" className="btn sm fr-tap" onClick={() => void loadBlocked()}>
                {s.retry}
              </button>
            </div>
          ) : blocked.length === 0 ? (
            <p className="muted fr-blocked-empty">{s.noBlocked}</p>
          ) : (
            <ul className="rows compact">
              {blocked.map((b) => {
                const initial = b.first_name?.trim().charAt(0).toUpperCase() || '?'
                const busy = busyId === b.student_id
                return (
                  <li key={b.student_id} className="fr-req-row">
                    <div className="fr-person">
                      <span className="fr-avatar" aria-hidden>{initial}</span>
                      <div className="fr-person-meta">
                        <b>{b.first_name}</b>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn fr-tap"
                      onClick={() => void handleUnblock(b.student_id)}
                      disabled={busy}
                    >
                      {s.unblock}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </section>
    </div>
  )
}
