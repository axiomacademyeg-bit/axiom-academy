import { useEffect, useState } from 'react'
import { Users } from 'lucide-react'
import { Link } from '../../lib/router'
import { FRIENDS_UPDATED_EVENT, listFriendRequests } from './friendsApi'
import { useT } from './data'

/** Home banner: shows only while someone is waiting for the student to answer a friend request. */
export default function FriendRequestsBanner() {
  const s = useT().s.friends
  const [count, setCount] = useState(0)
  useEffect(() => {
    let live = true
    const load = () => { void listFriendRequests().then((r) => { if (live) setCount(r.filter((x) => x.direction === 'incoming').length) }).catch(() => {}) }
    load()
    window.addEventListener(FRIENDS_UPDATED_EVENT, load)
    return () => { live = false; window.removeEventListener(FRIENDS_UPDATED_EVENT, load) }
  }, [])
  if (!count) return null
  return (
    <Link href="/dashboard/friends" className="fr-home-banner">
      <Users size={18} aria-hidden />
      <span>{s.incomingTop.replace('{n}', String(count))}</span>
      <b>{s.viewRequests}</b>
    </Link>
  )
}
