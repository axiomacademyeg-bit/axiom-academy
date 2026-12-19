import SupportChat from '../support/SupportChat'
import { useCrm } from './data'

export default function Support() {
  const { data } = useCrm()
  return <SupportChat role="admin" tutors={data.profiles.filter((p) => p.role === 'tutor').map((t) => ({ id: t.id, name: t.full_name || t.email || t.id }))} />
}
