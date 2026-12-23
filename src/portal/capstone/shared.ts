// Capstone Lab (migration 139) shared by the student tab and the admin tab: types, labels, table access, files, notify.
// We fabricate the student's design and guide them; copy never says we do the project for them.
import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'

export type Track = 'pcb' | 'mechanical' | 'software' | 'review'
export type Status = 'new' | 'reviewing' | 'quoted' | 'accepted' | 'in_progress' | 'ready' | 'delivered' | 'declined'
export type StepStatus = 'todo' | 'doing' | 'done'
export const TRACKS: Track[] = ['pcb', 'mechanical', 'software', 'review']
export const STATUSES: Status[] = ['new', 'reviewing', 'quoted', 'accepted', 'in_progress', 'ready', 'delivered', 'declined']
/** The path a project walks; "declined" is off the path. */
export const FLOW: Status[] = ['new', 'reviewing', 'quoted', 'accepted', 'in_progress', 'ready', 'delivered']

export type CapProject = {
  id: string; ref: string; student_id: string | null; name: string | null; phone: string | null; university: string | null; faculty: string | null
  title: string; idea: string | null; tracks: Track[]; deadline: string | null; status: Status
  quote_egp: number | null; deposit_egp: number | null; quote_note: string | null; quoted_at: string | null; accepted_at: string | null
  paid_egp: number; source: 'site' | 'portal' | 'admin'; created_at: string; updated_at: string
}
export type CapStep = { id: string; project_id: string; position: number; title: string; status: StepStatus; done_at: string | null }
export type CapUpdate = {
  id: string; project_id: string; author_id: string | null; from_staff: boolean; internal: boolean
  body: string | null; file_path: string | null; file_name: string | null; file_size: number | null; created_at: string
}

type Table = 'capstone_projects' | 'capstone_steps' | 'capstone_updates'
// Untyped access: the capstone tables are not in the generated database types yet.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const cap = (t: Table) => (supabase as any).from(t)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const capRpc = (fn: string, args?: Record<string, unknown>) => (supabase as any).rpc(fn, args)

export const L = {
  en: {
    nav: 'Capstone Lab',
    track: { pcb: 'PCB fabrication', mechanical: 'Mechanical & CNC', software: 'Software & embedded', review: 'Expert review' } as Record<Track, string>,
    trackHint: {
      pcb: 'From your Gerber files: boards, assembly (PCBA), parts sourcing.',
      mechanical: 'CNC, laser cutting and 3D printing from your CAD, then assembly.',
      software: 'Firmware, app or dashboard: we review your code and fix what blocks you.',
      review: 'An engineer checks your design before you build and before the defense.',
    } as Record<Track, string>,
    status: { new: 'Received', reviewing: 'Under review', quoted: 'Quote ready', accepted: 'Accepted', in_progress: 'In the workshop', ready: 'Ready', delivered: 'Delivered', declined: 'Declined' } as Record<Status, string>,
    step: { todo: 'Next', doing: 'In progress', done: 'Done' } as Record<StepStatus, string>,
    egp: 'EGP',
  },
  ar: {
    nav: 'معمل الكابستون',
    track: { pcb: 'تصنيع PCB', mechanical: 'ميكانيكال وCNC', software: 'سوفت وير وEmbedded', review: 'مراجعة مع خبير' } as Record<Track, string>,
    trackHint: {
      pcb: 'من ملفات Gerber بتاعتك: تصنيع الكروت، وتركيب القطع (PCBA)، وتوفير المكونات.',
      mechanical: 'CNC وقص ليزر وطباعة 3D من تصميم الـ CAD بتاعك، وبعدها التجميع.',
      software: 'Firmware أو تطبيق أو داشبورد: بنراجع الكود بتاعك ونصلّح اللي موقفك.',
      review: 'مهندس يراجع تصميمك قبل التصنيع وقبل المناقشة.',
    } as Record<Track, string>,
    status: { new: 'وصل الطلب', reviewing: 'بنراجعه', quoted: 'عرض السعر جاهز', accepted: 'تمت الموافقة', in_progress: 'في الورشة', ready: 'جاهز', delivered: 'اتسلّم', declined: 'مرفوض' } as Record<Status, string>,
    step: { todo: 'الجاي', doing: 'شغالين فيه', done: 'خلص' } as Record<StepStatus, string>,
    egp: 'ج.م',
  },
}
export type Lx = typeof L.en

/** Default steps an engineer can drop in after acceptance, picked by the project's tracks. */
export function defaultSteps(tracks: Track[], lang: 'en' | 'ar'): string[] {
  const ar = lang === 'ar'
  const s: string[] = [ar ? 'مراجعة التصميم والملفات' : 'Design and file review']
  if (tracks.includes('pcb')) s.push(ar ? 'تصنيع الـ PCB' : 'PCB fabrication', ar ? 'تركيب القطع واختبار الكارت' : 'Assembly and board test')
  if (tracks.includes('mechanical')) s.push(ar ? 'تصنيع القطع الميكانيكال' : 'Mechanical parts', ar ? 'التجميع' : 'Mechanical assembly')
  if (tracks.includes('software')) s.push(ar ? 'مراجعة الكود والتكامل' : 'Code review and integration')
  s.push(ar ? 'اختبار المشروع كامل' : 'Full system test', ar ? 'التسليم وشرح التشغيل' : 'Handover and walkthrough')
  return s
}

export const money = (n: number | null | undefined, lx: Lx) => (n == null ? '—' : `${n.toLocaleString('en-US')} ${lx.egp}`)
export const sizeOf = (n: number | null) => (!n ? '' : n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`)
export const daysLeft = (date: string | null) => (date ? Math.ceil((new Date(`${date}T23:59:59`).getTime() - Date.now()) / 864e5) : null)
export const MAX_FILE = 50 * 1048576

export async function uploadCapFile(projectId: string, file: File) {
  const safe = file.name.replace(/[^\w.\-() ]+/g, '_').slice(-120) || 'file'
  const path = `${projectId}/${Date.now()}-${safe}`
  const { error } = await supabase.storage.from('capstone-files').upload(path, file, { contentType: file.type || 'application/octet-stream' })
  if (error) throw error
  return { file_path: path, file_name: file.name.slice(0, 240), file_size: file.size }
}

export async function openCapFile(path: string) {
  const w = window.open('', '_blank')
  const { data, error } = await supabase.storage.from('capstone-files').createSignedUrl(path, 300)
  if (error || !data) { w?.close(); alert(error?.message ?? 'Could not open the file'); return }
  if (w) w.location.href = data.signedUrl; else window.location.href = data.signedUrl
}

/** Tell the other side (WhatsApp/push for the student, a WhatsApp card for the admins). Never blocks the UI. */
export function capNotify(projectId: string, event: string, text?: string | null) {
  void supabase.functions.invoke('capstone', { body: { action: 'notify', project_id: projectId, event, text: text ?? null } }).catch(() => {})
}

/** Admin sidebar badge: new requests waiting for a first look (polled every minute). */
export function useCapstoneNew() {
  const [n, setN] = useState(0)
  useEffect(() => {
    let live = true
    const tick = () => cap('capstone_projects').select('id', { count: 'exact', head: true }).eq('status', 'new').then(({ count }: { count: number | null }) => { if (live) setN(count ?? 0) })
    tick(); const id = setInterval(tick, 60000)
    return () => { live = false; clearInterval(id) }
  }, [])
  return n
}
