import { useState, type FormEvent } from 'react'
import { MessageSquareText, Pencil, Plus, Settings2, Trash2, X } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useS } from './data'

export type Desk = { open: number; close: number; wait_min: number; people: boolean; open_now: boolean }
export type Canned = { id: string; title: string; body: string }

const T = {
  en: {
    people: 'Your team answers every chat', ai: 'The AI answers the chats', hours: 'Working hours', alert: 'Alert after', min: 'min', now: 'Open now', off: 'Outside working hours: the automatic note goes out',
    settings: 'Reply settings', who: 'Who replies?', optPeople: 'The team (people)', optAi: 'The AI', from: 'From', to: 'To', wait: 'Alert the admins when nobody replied for (minutes)', save: 'Save', cancel: 'Cancel',
    hint: 'Reminders, session links and the booking buttons work either way. Outside working hours the student gets one note with your opening time.', failed: 'Not saved. Try again.',
    canned: 'Ready replies', add: 'New reply', title: 'Name', body: 'Text', edit: 'Edit', del: 'Delete', sure: 'Delete this reply?', none: 'No ready replies yet.', close: 'Close',
  },
  ar: {
    people: 'فريقك بيرد على كل المحادثات', ai: 'الـ AI بيرد على المحادثات', hours: 'مواعيد العمل', alert: 'تنبيه بعد', min: 'دقيقة', now: 'مفتوح دلوقتي', off: 'بره مواعيد العمل: الرسالة التلقائية بتتبعت',
    settings: 'إعدادات الرد', who: 'مين اللي بيرد؟', optPeople: 'الفريق (بشر)', optAi: 'الـ AI', from: 'من', to: 'لحد', wait: 'نبّه الأدمنز لو محدش رد بعد (دقايق)', save: 'حفظ', cancel: 'إلغاء',
    hint: 'التذكيرات ولينكات الحصص وزراير الحجز شغالة في الحالتين. بره مواعيد العمل الطالب بياخد رسالة واحدة فيها ميعاد الفتح.', failed: 'ماتحفظتش. جرب تاني.',
    canned: 'ردود جاهزة', add: 'رد جديد', title: 'الاسم', body: 'الكلام', edit: 'تعديل', del: 'مسح', sure: 'تمسح الرد ده؟', none: 'مفيش ردود جاهزة لسه.', close: 'إغلاق',
  },
} as const
const call = async (body: Record<string, unknown>) => { const { data, error } = await supabase.functions.invoke('inbox', { body }); return !error && Boolean(data?.ok) }
const hour = (h: number) => `${h % 12 || 12} ${h % 24 < 12 ? 'AM' : 'PM'}`

export function DeskStrip({ desk, onChanged }: { desk: Desk; onChanged: () => Promise<void> }) {
  const { lang } = useS()
  const t = T[lang === 'ar' ? 'ar' : 'en']
  const [form, setForm] = useState<{ mode: 'human' | 'ai'; open: number; close: number; wait_min: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const save = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setFailed(false)
    const ok = await call({ action: 'settings', ...form })
    if (ok) { await onChanged(); setForm(null) } else setFailed(true)
    setBusy(false)
  }
  return (
    <div className="desk-strip">
      <div className="desk-now">
        <b>{desk.people ? t.people : t.ai}</b>
        {desk.people && <span>{t.hours} <bdi>{hour(desk.open)} – {hour(desk.close)}</bdi> · {t.alert} {desk.wait_min} {t.min} · {desk.open_now ? t.now : t.off}</span>}
        <button type="button" className="btn sm" aria-expanded={!!form} onClick={() => setForm(form ? null : { mode: desk.people ? 'human' : 'ai', open: desk.open, close: desk.close, wait_min: desk.wait_min })}><Settings2 size={15} aria-hidden /> {t.settings}</button>
      </div>
      {form && (
        <form onSubmit={save}>
          <label className="f"><span>{t.who}</span><select value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value as 'human' | 'ai' })}><option value="human">{t.optPeople}</option><option value="ai">{t.optAi}</option></select></label>
          <label className="f"><span>{t.from}</span><select value={form.open} onChange={(e) => setForm({ ...form, open: Number(e.target.value) })}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{hour(h)}</option>)}</select></label>
          <label className="f"><span>{t.to}</span><select value={form.close} onChange={(e) => setForm({ ...form, close: Number(e.target.value) })}>{Array.from({ length: 24 }, (_, h) => <option key={h + 1} value={h + 1}>{hour(h + 1)}</option>)}</select></label>
          <label className="f"><span>{t.wait}</span><input type="number" min={1} max={240} required value={form.wait_min} onChange={(e) => setForm({ ...form, wait_min: Number(e.target.value) })} /></label>
          <p>{t.hint}</p>
          {failed && <p className="red" role="alert">{t.failed}</p>}
          <div><button className="btn primary sm" disabled={busy}>{t.save}</button><button type="button" className="btn sm" onClick={() => setForm(null)}>{t.cancel}</button></div>
        </form>
      )}
    </div>
  )
}

export function CannedPicker({ items, onPick, onChanged }: { items: Canned[]; onPick: (body: string) => void; onChanged: () => Promise<void> }) {
  const { lang } = useS()
  const t = T[lang === 'ar' ? 'ar' : 'en']
  const [open, setOpen] = useState(false)
  const [edit, setEdit] = useState<{ id?: string; title: string; body: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const run = async (body: Record<string, unknown>) => {
    setBusy(true); setFailed(false)
    const ok = await call(body)
    if (ok) { await onChanged(); setEdit(null) } else setFailed(true)
    setBusy(false)
  }
  return (
    <>
      <button type="button" className="ib-icon-btn ib-canned-btn" aria-expanded={open} aria-label={t.canned} title={t.canned} onClick={() => { setOpen(!open); setEdit(null) }}><MessageSquareText size={18} /></button>
      {open && (
        <div className="ib-canned" role="dialog" aria-label={t.canned}>
          <div className="ib-canned-head"><b>{t.canned}</b>
            <button type="button" className="btn sm" onClick={() => setEdit({ title: '', body: '' })}><Plus size={14} aria-hidden /> {t.add}</button>
            <button type="button" className="ib-icon-btn" onClick={() => setOpen(false)} aria-label={t.close}><X size={16} /></button></div>
          {failed && <p className="red" role="alert">{t.failed}</p>}
          {edit ? (
            <div className="ib-canned-edit">
              <label className="f"><span>{t.title}</span><input dir="auto" maxLength={80} value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} /></label>
              <label className="f"><span>{t.body}</span><textarea dir="auto" rows={4} maxLength={2000} value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} /></label>
              <div><button type="button" className="btn primary sm" disabled={busy || !edit.title.trim() || !edit.body.trim()} onClick={() => void run({ action: 'canned_save', title: edit.title, body: edit.body, canned: edit.id })}>{t.save}</button>
                <button type="button" className="btn sm" onClick={() => setEdit(null)}>{t.cancel}</button></div>
            </div>
          ) : (
            <ul>
              {!items.length && <li>{t.none}</li>}
              {items.map((c) => (
                <li key={c.id}>
                  <button type="button" className="ib-canned-item" dir="auto" onClick={() => { onPick(c.body); setOpen(false) }}><b>{c.title}</b><span>{c.body}</span></button>
                  <button type="button" className="ib-icon-btn" aria-label={`${t.edit}: ${c.title}`} onClick={() => setEdit(c)}><Pencil size={15} /></button>
                  <button type="button" className="ib-icon-btn" disabled={busy} aria-label={`${t.del}: ${c.title}`} onClick={() => { if (window.confirm(t.sure)) void run({ action: 'canned_delete', canned: c.id }) }}><Trash2 size={15} /></button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </>
  )
}
