import { ArrowLeft } from 'lucide-react'
import { Link } from '../../lib/router'
import SessionItem from './SessionItem'
import { useT, type Item, type Notice } from './api'

type Props = {
  items: Item[]
  id: string
  onDone: (n: Notice) => Promise<void>
}

export default function SessionPage({ items, id, onDone }: Props) {
  const { s } = useT()
  const item = items.find((x) => x.id === id) ?? null
  return (
    <div>
      <Link href="/tutor/schedule" className="tutor-back">
        <ArrowLeft size={16} className="flip" aria-hidden /> {s.backToSchedule}
      </Link>
      {!item ? (
        <p className="tutor-empty">{s.sessionNotFound}</p>
      ) : (
        <>
          <SessionItem key={`${item.id}:${item.revision}:${item.state}`} item={item} standalone onDone={onDone} />
          <section className="tutor-card" style={{ marginTop: 18 }}>
            <div className="tutor-card-head">
              <h2>{s.notes}</h2>
            </div>
            {item.notes ? (
              <p dir="auto" className="tutor-text">{item.notes}</p>
            ) : (
              <p className="hint">{s.noNotes}</p>
            )}
            <p className="hint">{s.notesSoon}</p>
          </section>
        </>
      )}
    </div>
  )
}
