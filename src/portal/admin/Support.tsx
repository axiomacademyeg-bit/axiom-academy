// Admin support chats with a numbers row on top: each number narrows the chat list to the chats behind it
// (click again for the normal list). The chat header opens the student and the tutor.
import { useCallback, useState } from 'react'
import SupportChat from '../support/SupportChat'
import { needsMe, type Thread } from '../support/api'
import { useCrm, useS } from './data'
import { Kpi } from './ui'

const SEGS = ['tutorWait', 'held', 'reported', 'team', 'closed'] as const
type Seg = (typeof SEGS)[number]
const TEST: Record<Seg, (t: Thread) => boolean> = {
  tutorWait: (t) => Boolean(t.waiting_since && !t.team && t.status === 'open'),
  held: (t) => (t.held ?? 0) > 0,
  reported: (t) => Boolean(t.reported_at),
  team: (t) => t.team && Boolean(t.last),
  closed: (t) => t.status !== 'open',
}
const TT = {
  en: {
    hint: 'Click any number to show only those chats', needs: 'Needs you', needsHint: 'held, reported or waiting long',
    label: { tutorWait: 'Waiting for the tutor', held: 'Held for review', reported: 'Reported', team: 'Asked Axiom', closed: 'Closed or blocked' } as Record<Seg, string>,
    hintOf: { tutorWait: 'student asked, no answer yet', held: 'messages waiting for your check', reported: 'a student or tutor flagged it', team: 'students who wrote to the team', closed: 'not open now' } as Record<Seg, string>,
  },
  ar: {
    hint: 'دوس على أي رقم يعرضلك الشاتات دي بس', needs: 'محتاج منك', needsHint: 'متوقف، فيه بلاغ أو مستني كتير',
    label: { tutorWait: 'مستني المدرّس', held: 'رسايل متوقفة للمراجعة', reported: 'فيها بلاغ', team: 'كلّموا Axiom', closed: 'مقفولة أو متوقفة' } as Record<Seg, string>,
    hintOf: { tutorWait: 'الطالب سأل ولسه مفيش رد', held: 'رسايل مستنية تراجعها', reported: 'طالب أو مدرّس بلّغ', team: 'طلبة كتبوا للفريق', closed: 'مش مفتوحة دلوقتي' } as Record<Seg, string>,
  },
}

export default function Support() {
  const { data } = useCrm()
  const { lang } = useS()
  const T = TT[lang === 'ar' ? 'ar' : 'en']
  const [threads, setThreads] = useState<Thread[]>([])
  const [seg, setSeg] = useState<Seg | null>(null)
  const [needs, setNeeds] = useState(true)
  const onThreads = useCallback((t: Thread[]) => setThreads(t), [])
  const top = (
    <>
      <div className="kpis">
        <Kpi label={T.needs} value={<span className={threads.some(needsMe) ? 'red' : ''}>{threads.filter(needsMe).length}</span>} hint={T.needsHint}
          active={!seg && needs} onClick={() => { setSeg(null); setNeeds((n) => (seg ? true : !n)) }} />
        {SEGS.map((k) => { const n = threads.filter(TEST[k]).length; return (
          <Kpi key={k} label={T.label[k]} value={<span className={(k === 'held' || k === 'reported') && n ? 'red' : ''}>{n}</span>} hint={T.hintOf[k]}
            active={seg === k} onClick={() => setSeg((x) => (x === k ? null : k))} />) })}
      </div>
      <p className="ax-clickhint muted">{T.hint}</p>
    </>
  )
  return <SupportChat role="admin" tutors={data.profiles.filter((p) => p.role === 'tutor').map((t) => ({ id: t.id, name: t.full_name || t.email || t.id }))}
    top={top} only={seg ? TEST[seg] : null} onThreads={onThreads} onReset={() => setSeg(null)} needs={needs} onNeeds={setNeeds} />
}
