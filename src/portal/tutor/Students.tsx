import { useT } from './api'

export default function Students() {
  const { s } = useT()
  return (
    <section className="tutor-card">
      <div className="tutor-card-head">
        <h2>{s.studentsTitle}</h2>
      </div>
      <p className="hint">{s.studentsSub}</p>
      <p className="tutor-empty">{s.studentsSoon}</p>
    </section>
  )
}
