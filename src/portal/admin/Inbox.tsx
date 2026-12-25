import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { ArrowLeft, Bot, Check, Clock, Inbox as InboxAll, Mic, Paperclip, Send, Square, Trash2, UserRound } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { ExternalLink } from '../../lib/native'
import { navigate } from '../../lib/router'
import { matches, phoneKey, useCrm, useS } from './data'
import { Avatar, Kpi, PageHeader, SearchBox } from './ui'
import { webmToOgg } from './webmToOgg'
import { CannedPicker, DeskStrip, type Canned, type Desk } from './InboxDesk'

type Channel = 'whatsapp' | 'messenger' | 'instagram'
type Thread = { channel: Channel; id: string; name: string | null; username: string | null; avatar_url: string | null; last_text: string; last_at: string; last_dir: 'in' | 'out'; last_author: string; unread: number; owner_id: string | null; waiting_since: string | null }
type Admin = { id: string; name: string }
type Msg = { id: string; direction: 'in' | 'out'; author: string; kind: string | null; body: string; media_url: string | null; created_at: string; status?: string | null; status_error?: string | null }
type Detail = { messages: Msg[]; window_open: boolean; human_until: string | null }

// Numbers on top filter the conversation list; each WhatsApp chat is matched to a student, lead or tutor by phone
// (last 10 digits, as in useJourney) and the chat header opens that record.
const SEGS = ['unread', 'today', 'students', 'leads', 'tutors', 'unknown'] as const
type Seg = (typeof SEGS)[number]
type Who = { kind: 'student' | 'lead' | 'tutor'; id: string; name: string } | null
const ST = {
  en: {
    hint: 'Click any number to show only those chats', waiting: 'Waiting for a reply', waitingHint: 'people expecting an answer',
    label: { unread: 'Unread', today: 'Active today', students: 'Students', leads: 'Leads', tutors: 'Tutors', unknown: 'Not in the CRM' } as Record<Seg, string>,
    hintOf: { unread: 'chats with new messages', today: 'last message today', students: 'chats with a student', leads: 'chats with a lead', tutors: 'chats with a tutor', unknown: 'WhatsApp numbers we do not know yet' } as Record<Seg, string>,
    kind: { student: 'Student', lead: 'Lead', tutor: 'Tutor' }, open: 'Open', notInCrm: 'Not in the CRM', addLead: 'Add as a lead', added: 'Added to leads',
  },
  ar: {
    hint: 'دوس على أي رقم يعرضلك المحادثات دي بس', waiting: 'مستنيين رد', waitingHint: 'ناس مستنية إجابة',
    label: { unread: 'مش مقروءة', today: 'اتكلموا النهارده', students: 'طلبة', leads: 'ليدز', tutors: 'مدرّسين', unknown: 'مش متسجّلين عندنا' } as Record<Seg, string>,
    hintOf: { unread: 'محادثات فيها رسايل جديدة', today: 'آخر رسالة النهارده', students: 'محادثات مع طالب', leads: 'محادثات مع ليد', tutors: 'محادثات مع مدرّس', unknown: 'أرقام واتساب لسه مش عندنا' } as Record<Seg, string>,
    kind: { student: 'طالب', lead: 'ليد', tutor: 'مدرّس' }, open: 'افتح', notInCrm: 'مش متسجّل عندنا', addLead: 'ضيفه كليد', added: 'اتضاف للليدز',
  },
}

const T = {
  en: {
    title: 'Inbox', subtitle: 'WhatsApp, Messenger and Instagram messages in one place. Reply from here.',
    all: 'All', whatsapp: 'WhatsApp', messenger: 'Messenger', instagram: 'Instagram', channel: 'Channel',
    pick: 'Choose a conversation', empty: 'No conversations yet. Messages to the WhatsApp number, the Facebook page and the Instagram account appear here.',
    you: 'You', bot: 'Bot', placeholder: 'Write a reply…', send: 'Send', sending: 'Sending…',
    closed: 'More than 24 hours since their last message. Meta only allows a reply after they write again (WhatsApp: use a template).',
    human: 'You are handling this chat. The AI is quiet until', botOn: 'The AI answers this chat. While it is open here, or for 10 minutes after you reply, it stays quiet.', aiBack: 'Let the AI reply', takeOver: 'I will reply',
    failed: 'Not sent', back: 'Back', attachment: 'Attachment', record: 'Record a voice note', stop: 'Send voice note', cancel: 'Cancel', recording: 'Recording', voiceNote: 'Voice note', noMic: 'Microphone not allowed. Allow it from the lock icon in the address bar.', noVoice: 'This browser cannot record a format WhatsApp accepts. Use Chrome, Safari or Firefox (latest).', voiceOnly: 'Voice notes are WhatsApp only for now.', undelivered: 'Not delivered', loading: 'Loading…', openMeta: 'Reply in Business Suite', waiting: 'Waiting', waitingFor: 'Waiting for', min: 'min', hour: 'h', owner: 'Handled by', nobody: 'Nobody yet', done: 'No reply needed', noWaiting: 'Nobody is waiting for a reply.', reopen: 'Send “we have a reply for you”', reopened: 'Sent. The chat opens again when they tap or write.', closedPeople: 'More than 24 hours since their last message, so WhatsApp only allows an approved message.', metaBlocked: 'Meta does not let the platform reply to this person until the app passes App Review. Reply from Meta Business Suite.',
  },
  ar: {
    title: 'صندوق الرسائل', subtitle: 'رسائل واتساب وماسنجر وانستجرام في مكان واحد، وترد عليها من هنا.',
    all: 'الكل', whatsapp: 'واتساب', messenger: 'ماسنجر', instagram: 'انستجرام', channel: 'القناة',
    pick: 'اختار محادثة', empty: 'مفيش محادثات لسه. الرسائل اللي بتيجي على رقم الواتساب وصفحة الفيسبوك وحساب الانستجرام هتظهر هنا.',
    you: 'أنت', bot: 'البوت', placeholder: 'اكتب ردك…', send: 'إرسال', sending: 'بيتبعت…',
    closed: 'عدّى أكتر من 24 ساعة على آخر رسالة منه. ميتا مش بتسمح بالرد غير لما يكتب تاني (واتساب: لازم قالب).',
    human: 'إنت اللي ماسك المحادثة دي. الـ AI ساكت لحد', botOn: 'الـ AI هو اللي بيرد هنا. وهي مفتوحة قدامك هنا، أو لمدة 10 دقايق بعد ما ترد، بيسكت.', aiBack: 'خلّي الـ AI يرد', takeOver: 'أنا هرد',
    failed: 'متبعتش', back: 'رجوع', attachment: 'مرفق', record: 'سجّل فويس نوت', stop: 'ابعت الفويس', cancel: 'إلغاء', recording: 'بيسجّل', voiceNote: 'فويس نوت', noMic: 'المايك مش متسمح. اسمح بيه من علامة القفل جنب اللينك.', noVoice: 'المتصفح ده مش بيسجّل بصيغة الواتساب بيقبلها. استخدم أحدث كروم أو سفاري أو فايرفوكس.', voiceOnly: 'الفويس نوت على الواتساب بس حالياً.', undelivered: 'موصلتش', loading: 'بيحمّل…', openMeta: 'رد من Business Suite', waiting: 'مستنيين', waitingFor: 'مستني بقاله', min: 'دقيقة', hour: 'ساعة', owner: 'ماسكها', nobody: 'محدش لسه', done: 'مش محتاجة رد', noWaiting: 'مفيش حد مستني رد.', reopen: 'ابعت «عندنا رد ليك»', reopened: 'اتبعتت. المحادثة هتفتح تاني لما يدوس أو يكتب.', closedPeople: 'عدّى أكتر من 24 ساعة على آخر رسالة منه، فالواتساب بيسمح برسالة معتمدة بس.', metaBlocked: 'ميتا مش سامحة للبلاتفورم يرد على الشخص ده لحد ما التطبيق يعدّي App Review. رد من Meta Business Suite.',
  },
} as const

function ChannelMark({ channel }: { channel: Channel }) {
  if (channel === 'whatsapp') return (
    <svg viewBox="0 0 24 24" className="ch-mark ch-wa" aria-hidden><path fill="currentColor" d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm5.3 14.1c-.2.6-1.3 1.2-1.8 1.2-.5.1-1 .2-3.3-.7-2.8-1.1-4.5-3.9-4.7-4.1-.1-.2-1.1-1.5-1.1-2.8s.7-2 1-2.3c.2-.3.5-.3.7-.3h.5c.2 0 .4 0 .6.5l.9 2.1c.1.2.1.3 0 .5l-.3.5-.4.4c-.1.2-.3.3-.1.6.2.3.8 1.3 1.7 2.1 1.2 1 2.1 1.3 2.4 1.5.3.1.5.1.6-.1l.9-1c.2-.3.4-.2.6-.1l2 .9c.3.1.5.2.5.3.1.2.1.7-.1 1.3Z" /></svg>
  )
  if (channel === 'messenger') return (
    <svg viewBox="0 0 24 24" className="ch-mark ch-ms" aria-hidden><path fill="currentColor" d="M12 2C6.4 2 2 6.1 2 11.7c0 2.9 1.2 5.5 3.2 7.3v3.5l3-1.7c1.2.3 2.5.5 3.8.5 5.6 0 10-4.1 10-9.6S17.6 2 12 2Zm1 12.9-2.5-2.7-5 2.7 5.5-5.8 2.6 2.7 4.9-2.7-5.5 5.8Z" /></svg>
  )
  return (
    <svg viewBox="0 0 24 24" className="ch-mark ch-ig" aria-hidden><path fill="currentColor" d="M12 7.3a4.7 4.7 0 1 0 0 9.4 4.7 4.7 0 0 0 0-9.4Zm0 7.7a3 3 0 1 1 0-6 3 3 0 0 1 0 6Zm6-7.9a1.1 1.1 0 1 1-2.2 0 1.1 1.1 0 0 1 2.2 0ZM21.9 8c-.1-1.6-.4-3-1.6-4.2C19.1 2.6 17.6 2.2 16 2.1c-1.7-.1-6.4-.1-8 0-1.6.1-3 .4-4.2 1.6S2.2 6.4 2.1 8c-.1 1.7-.1 6.4 0 8 .1 1.6.4 3 1.6 4.2s2.6 1.5 4.2 1.6c1.7.1 6.4.1 8 0 1.6-.1 3-.4 4.2-1.6s1.5-2.6 1.6-4.2c.1-1.7.1-6.3.2-8Zm-2.1 9.8a3.3 3.3 0 0 1-1.8 1.8c-1.3.5-4.3.4-5.9.4s-4.6.1-5.9-.4a3.3 3.3 0 0 1-1.8-1.8c-.5-1.3-.4-4.3-.4-5.8s-.1-4.6.4-5.9A3.3 3.3 0 0 1 6.2 4.4c1.3-.5 4.3-.4 5.8-.4s4.6-.1 5.9.4a3.3 3.3 0 0 1 1.8 1.8c.5 1.3.4 4.3.4 5.8s.1 4.5-.3 5.8Z" /></svg>
  )
}

const VOICE_TYPES = ['audio/ogg;codecs=opus', 'audio/webm;codecs=opus', 'audio/mp4;codecs=mp4a.40.2', 'audio/mp4']
const pickVoiceType = () => typeof MediaRecorder === 'undefined' ? null : VOICE_TYPES.find((t) => MediaRecorder.isTypeSupported(t)) ?? null

/** Voice notes, photos and files: the link is fetched only when the bubble is shown. */
function Media({ m, channel, number, label }: { m: Msg; channel: Channel; number: string; label: { attachment: string; voiceNote: string; loading: string } }) {
  const [url, setUrl] = useState<string | null>(m.media_url && /^https?:/.test(m.media_url) ? m.media_url : null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (url || failed || !m.media_url) return
    let live = true
    let objectUrl: string | null = null
    void (async () => {
      const { data } = await supabase.functions.invoke('inbox', { body: { action: 'media', channel, id: number, message: m.id } })
      if (!live) return
      if (data?.url) { setUrl(data.url); return }
      if (!data?.raw) { setFailed(true); return }
      const big = await supabase.functions.invoke('inbox', { body: { action: 'media', channel, id: number, message: m.id, raw: true } })
      if (!live) return
      if (big.data instanceof Blob) { objectUrl = URL.createObjectURL(big.data); setUrl(objectUrl) } else setFailed(true)
    })()
    return () => { live = false; if (objectUrl) URL.revokeObjectURL(objectUrl) }
  }, [url, failed, m.media_url, m.id, channel, number])
  const kind = m.kind ?? ''
  if (failed) return <span className="ib-media-off"><Paperclip size={13} /> {kind === 'audio' ? label.voiceNote : label.attachment}</span>
  if (!url) return <span className="ib-media-off">{label.loading}</span>
  if (kind === 'audio') return <audio className="ib-audio" controls preload="metadata" src={url} />
  if (/image|sticker/.test(kind)) return <ExternalLink href={url}><img src={url} alt="" referrerPolicy="no-referrer" /></ExternalLink>
  if (kind === 'video') return <video className="ib-video" controls preload="metadata" src={url} />
  return <ExternalLink href={url}><Paperclip size={13} /> {label.attachment}</ExternalLink>
}

function Face({ t }: { t: Pick<Thread, 'name' | 'id' | 'avatar_url' | 'channel'> }) {
  return (
    <span className="ib-face">
      {t.avatar_url ? <img src={t.avatar_url} alt="" referrerPolicy="no-referrer" /> : <Avatar name={t.name || t.id} />}
      <ChannelMark channel={t.channel} />
    </span>
  )
}

const waited = (iso: string, tx: { min: string; hour: string }) => { const m = Math.max(1, Math.round((Date.now() - new Date(iso).getTime()) / 60000)); return m < 60 ? `${m} ${tx.min}` : `${Math.round(m / 60)} ${tx.hour}` }
const label = (t: Thread) => t.name || (t.channel === 'whatsapp' ? `+${t.id}` : t.username ? `@${t.username}` : t.id)

export default function Inbox() {
  const { lang } = useS()
  const tx = T[lang === 'ar' ? 'ar' : 'en']
  const sx = ST[lang === 'ar' ? 'ar' : 'en']
  const { data, run } = useCrm()
  const [seg, setSeg] = useState<Seg | null>(null)
  const people = useMemo(() => {
    const m = new Map<string, Who>()
    for (const l of [...data.leads].sort((a, b) => a.created_at.localeCompare(b.created_at))) { const k = phoneKey(l.phone); if (k && !m.has(k)) m.set(k, { kind: 'lead', id: l.id, name: l.name }) }
    for (const p of data.profiles) {                                   // an account wins over a lead with the same number
      const k = phoneKey(p.phone)
      if (k && (p.role === 'student' || p.role === 'tutor')) m.set(k, { kind: p.role, id: p.id, name: p.full_name || p.email || '—' })
    }
    return m
  }, [data.leads, data.profiles])
  const whoOf = useCallback((t: Pick<Thread, 'channel' | 'id'>): Who => (t.channel === 'whatsapp' ? people.get(phoneKey(t.id)) ?? null : null), [people])
  const [threads, setThreads] = useState<Thread[]>([])
  const [loaded, setLoaded] = useState(false)
  const [filter, setFilter] = useState<'waiting' | 'all' | Channel>('all')
  const [desk, setDesk] = useState<Desk | null>(null)
  const [canned, setCanned] = useState<Canned[]>([])
  const [admins, setAdmins] = useState<Admin[]>([])
  const [notice, setNotice] = useState('')
  const [q, setQ] = useState('')
  const [sel, setSel] = useState<{ channel: Channel; id: string } | null>(null)
  const [detail, setDetail] = useState<Detail | null>(null)
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [rec, setRec] = useState<{ started: number } | null>(null)
  const [tick, setTick] = useState(0)
  const recorder = useRef<MediaRecorder | null>(null)
  const chunks = useRef<Blob[]>([])
  const keep = useRef(false)
  useEffect(() => {
    if (!rec) return
    const t = window.setInterval(() => setTick(Date.now() - rec.started), 250)
    return () => window.clearInterval(t)
  }, [rec])
  useEffect(() => () => { keep.current = false; recorder.current?.stream.getTracks().forEach((t) => t.stop()) }, [])
  const endRef = useRef<HTMLDivElement>(null)

  const loadList = useCallback(async () => {
    const { data } = await supabase.functions.invoke('inbox', { body: { action: 'list' } })
    if (data?.threads) { setThreads(data.threads); setDesk(data.desk ?? null); setCanned(data.canned ?? []); setAdmins(data.admins ?? []) }
    setLoaded(true)
  }, [])

  // Chats where the admin pressed "Let the AI reply": the open page stops holding the AI until they reply again.
  const released = useRef(new Set<string>())
  const loadThread = useCallback(async (s: { channel: Channel; id: string }) => {
    const watching = s.channel === 'whatsapp' && !document.hidden && !released.current.has(s.id)
    const { data } = await supabase.functions.invoke('inbox', { body: { action: 'thread', ...s, watching } })
    if (data?.messages) setDetail(data)
  }, [])

  useEffect(() => {
    const first = window.setTimeout(() => { void loadList() }, 0)
    const timer = window.setInterval(() => { if (!document.hidden) void loadList() }, 6000)
    return () => { window.clearTimeout(first); window.clearInterval(timer) }
  }, [loadList])

  useEffect(() => {
    if (!sel) return
    const first = window.setTimeout(() => { void loadThread(sel) }, 0)
    const timer = window.setInterval(() => { if (!document.hidden) void loadThread(sel) }, 4000)
    return () => { window.clearTimeout(first); window.clearInterval(timer) }
  }, [sel, loadThread])

  const count = detail?.messages.length ?? 0
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }) }, [count, sel])

  const counts = useMemo(() => {
    const c: Record<'waiting' | 'all' | Channel, number> = { waiting: threads.filter((t) => t.waiting_since).length, all: 0, whatsapp: 0, messenger: 0, instagram: 0 }
    for (const t of threads) if (t.unread) { c[t.channel] += t.unread; c.all += t.unread }
    return c
  }, [threads])

  const [dayStart] = useState(() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime() })
  const inSeg = (t: Thread, k: Seg) => {
    const w = whoOf(t)
    if (k === 'unread') return t.unread > 0
    if (k === 'today') return new Date(t.last_at).getTime() >= dayStart
    if (k === 'students') return w?.kind === 'student'
    if (k === 'leads') return w?.kind === 'lead'
    if (k === 'tutors') return w?.kind === 'tutor'
    return t.channel === 'whatsapp' && !w
  }
  const pickSeg = (k: Seg) => { setFilter('all'); setSeg((x) => (x === k ? null : k)) }
  const shown = threads
    .filter((t) => filter === 'all' || (filter === 'waiting' ? t.waiting_since || (sel?.channel === t.channel && sel.id === t.id) : t.channel === filter))
    .filter((t) => !seg || inSeg(t, seg) || (sel?.channel === t.channel && sel.id === t.id))
    .filter((t) => matches(q, t.name, t.username, t.id, t.last_text))
  if (filter === 'waiting') shown.sort((a, b) => (a.waiting_since ?? '9').localeCompare(b.waiting_since ?? '9'))
  const current = sel ? threads.find((t) => t.channel === sel.channel && t.id === sel.id) : undefined

  const open = (t: Thread) => {
    setSel({ channel: t.channel, id: t.id }); setDetail(null); setError(''); setNotice(''); setText('')
    setThreads((all) => all.map((x) => (x === t ? { ...x, unread: 0 } : x)))
  }

  const send = async (e: FormEvent) => {
    e.preventDefault()
    if (!sel || !text.trim() || sending) return
    setSending(true); setError('')
    released.current.delete(sel.id)
    const { data, error: err } = await supabase.functions.invoke('inbox', { body: { action: 'send', ...sel, text } })
    setSending(false)
    if (err || !data?.ok) {
      const ctx = (err as { context?: Response } | null)?.context
      const body = ctx ? await ctx.json().catch(() => null) : null
      const why = String(body?.error ?? data?.error ?? err?.message ?? '')
      setError(sel.channel !== 'whatsapp' && /role|tester|admin|permission|#10|#200|#230|outside of allowed window/i.test(why) ? tx.metaBlocked : `${tx.failed}: ${why}`)
      return
    }
    setText('')
    void loadThread(sel); void loadList()
  }

  const startVoice = async () => {
    if (!sel || rec || sending) return
    setError('')
    if (sel.channel !== 'whatsapp') { setError(tx.voiceOnly); return }
    const type = pickVoiceType()
    if (!type) { setError(tx.noVoice); return }
    let stream: MediaStream
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }) } catch { setError(tx.noMic); return }
    const r = new MediaRecorder(stream, { mimeType: type })
    chunks.current = []; keep.current = false
    r.ondataavailable = (e) => { if (e.data.size) chunks.current.push(e.data) }
    const target = sel
    r.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop())
      setRec(null); setTick(0)
      if (!keep.current || !chunks.current.length) return
      let blob = new Blob(chunks.current, { type })
      let mime = type
      if (type.startsWith('audio/webm')) {                       // Chrome: WhatsApp only takes Ogg/Opus voice notes
        const ogg = webmToOgg(new Uint8Array(await blob.arrayBuffer()))
        if (!ogg) { setError(tx.noVoice); return }
        blob = ogg; mime = 'audio/ogg'
      }
      const buf = new Uint8Array(await blob.arrayBuffer())
      let bin = ''
      for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000))
      setSending(true)
      const { data, error: err } = await supabase.functions.invoke('inbox', { body: { action: 'voice', ...target, audio: btoa(bin), mime } })
      setSending(false)
      if (err || !data?.ok) {
        const ctx = (err as { context?: Response } | null)?.context
        const body = ctx ? await ctx.json().catch(() => null) : null
        setError(`${tx.failed}: ${body?.error ?? data?.error ?? err?.message ?? ''}`)
        return
      }
      void loadThread(target); void loadList()
    }
    recorder.current = r
    r.start(250)
    setRec({ started: Date.now() })
  }
  const stopVoice = (send: boolean) => { keep.current = send; recorder.current?.stop(); recorder.current = null }
  const clock = (ms: number) => { const sec = Math.floor(ms / 1000); return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}` }

  const setAi = async (ai: boolean) => {
    if (!sel || sel.channel !== 'whatsapp') return
    if (ai) released.current.add(sel.id); else released.current.delete(sel.id)
    await supabase.functions.invoke('inbox', { body: { action: 'mode', channel: 'whatsapp', id: sel.id, ai } })
    void loadThread(sel)
  }
  const act = async (body: Record<string, unknown>, ok = '') => {
    if (!sel) return
    setError(''); setNotice('')
    const { data, error: err } = await supabase.functions.invoke('inbox', { body: { ...sel, ...body } })
    if (err || !data?.ok) {
      const why = await (err as { context?: Response } | null)?.context?.json().catch(() => null)
      setError(`${tx.failed}: ${why?.error ?? err?.message ?? ''}`)
    } else setNotice(ok)
    void loadThread(sel); void loadList()
  }
  const humanActive = !!detail?.human_until && new Date(detail.human_until) > new Date()
  const locale = lang === 'ar' ? 'ar-EG' : 'en-GB'
  const time = (iso: string) => new Date(iso).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
  const when = (iso: string) => {
    const d = new Date(iso)
    return Date.now() - d.getTime() < 864e5 && d.getDate() === new Date().getDate() ? time(iso) : d.toLocaleDateString(locale, { day: 'numeric', month: 'short' })
  }

  return (
    <>
      <PageHeader title={tx.title} subtitle={tx.subtitle} />
      {desk && <DeskStrip desk={desk} onChanged={loadList} />}
      <div className="kpis ib-kpis">
        <Kpi label={sx.waiting} value={<span className={counts.waiting ? 'red' : ''}>{counts.waiting}</span>} hint={sx.waitingHint} active={filter === 'waiting'} onClick={() => { setSeg(null); setFilter((f) => (f === 'waiting' ? 'all' : 'waiting')) }} />
        {SEGS.map((k) => <Kpi key={k} label={sx.label[k]} value={threads.filter((t) => inSeg(t, k)).length} hint={sx.hintOf[k]} onClick={() => pickSeg(k)} active={seg === k} />)}
      </div>
      <p className="ax-clickhint muted">{sx.hint}</p>
      <div className={`ib ${sel ? 'ib-has-sel' : ''}`}>
        <nav className="ib-rail" aria-label={tx.channel}>
          {(['waiting', 'all', 'whatsapp', 'messenger', 'instagram'] as const).map((c) => (
            <button key={c} type="button" className={filter === c ? 'on' : ''} aria-pressed={filter === c} onClick={() => { setFilter(c); setSeg(null) }}>
              <span className={`ib-rail-ico ib-rail-${c}`}>{c === 'waiting' ? <Clock aria-hidden /> : c === 'all' ? <InboxAll aria-hidden /> : <ChannelMark channel={c} />}</span>
              {tx[c]}
              {counts[c] > 0 && <em>{counts[c] > 99 ? '99+' : counts[c]}</em>}
            </button>
          ))}
        </nav>
        <aside className="ib-list">
          <div className="ib-tools">
            <div className="ib-list-title"><b>{seg ? sx.label[seg] : tx[filter]}</b><small>{shown.length}</small></div>
            <SearchBox value={q} onChange={setQ} />
          </div>
          <ul>
            {loaded && !shown.length && <li className="ib-empty">{filter === 'waiting' ? tx.noWaiting : tx.empty}</li>}
            {shown.map((t) => (
              <li key={`${t.channel}:${t.id}`}>
                <button type="button" className={`ib-row ${sel?.channel === t.channel && sel.id === t.id ? 'on' : ''}`} onClick={() => open(t)}>
                  <Face t={t} />
                  <span className="ib-row-main">
                    <span className="ib-row-top"><b>{label(t)}{whoOf(t) && <span className={`ib-who ib-who-${whoOf(t)?.kind}`}>{sx.kind[whoOf(t)!.kind]}</span>}</b><time>{when(t.last_at)}</time></span>
                    <span className="ib-row-sub">
                      <span>{t.last_dir === 'out' ? `${t.last_author === 'staff' ? tx.you : tx.bot}: ` : ''}{t.last_text}</span>
                      {t.unread > 0 && <em>{t.unread}</em>}
                    </span>
                    {t.waiting_since && <span className="ib-wait">{tx.waitingFor} {waited(t.waiting_since, tx)}{t.owner_id ? ` · ${admins.find((a) => a.id === t.owner_id)?.name ?? ''}` : ''}</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </aside>

        <section className="ib-chat">
          {!current || !sel ? <div className="ib-pick">{tx.pick}</div> : (
            <>
              <header className="ib-head">
                <button type="button" className="ib-back" onClick={() => setSel(null)} aria-label={tx.back}><ArrowLeft size={18} /></button>
                <Face t={current} />
                <div>
                  <b>{label(current)}</b>
                  <small>{tx[current.channel]}{current.channel === 'whatsapp' ? ` · +${current.id}` : current.username ? ` · @${current.username}` : ''}</small>
                  {current.channel === 'whatsapp' && (() => { const w = whoOf(current); return w ? (
                    <button type="button" className={`ib-who ib-who-${w.kind} ib-who-btn`} onClick={() => navigate(w.kind === 'student' ? `/admin/students?open=${w.id}` : w.kind === 'lead' ? `/admin/leads?open=${w.id}` : '/admin/team')}>
                      {sx.kind[w.kind]}: <bdi>{w.name}</bdi> · {sx.open}
                    </button>
                  ) : (
                    <span className="ib-who-none">{sx.notInCrm} · <button type="button" className="ax-lnk" onClick={() => void run(() => supabase.from('leads').insert({ source: 'whatsapp', name: current.name || `+${current.id}`, phone: `+${current.id}` }))}>{sx.addLead}</button></span>
                  ) })()}
                </div>
                {current.channel !== 'whatsapp' && (
                  <ExternalLink className="ib-meta-link" href={`https://business.facebook.com/latest/inbox/${current.channel === 'instagram' ? 'instagram_direct' : 'messenger'}?asset_id=1475712722295847`}>{tx.openMeta}</ExternalLink>
                )}
              </header>
              <div className="ib-desk">
                <label>{tx.owner}
                  <select value={current.owner_id ?? ''} onChange={(e) => { const owner = e.target.value || null; setThreads((all) => all.map((x) => (x === current ? { ...x, owner_id: owner } : x))); void act({ action: 'desk', owner }) }}>
                    <option value="">{tx.nobody}</option>{admins.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                </label>
                {current.waiting_since && <span className="ib-wait">{tx.waitingFor} {waited(current.waiting_since, tx)}</span>}
                {current.waiting_since && <button type="button" className="btn sm" onClick={() => void act({ action: 'desk', done: true })}><Check size={14} aria-hidden /> {tx.done}</button>}
              </div>
              {current.channel === 'whatsapp' && detail && desk && !desk.people && (
                <p className="ib-mode">
                  {humanActive ? <><UserRound size={14} /> {tx.human} {time(detail.human_until!)}</> : <><Bot size={14} /> {tx.botOn}</>}
                  <button type="button" className="ib-mode-btn" onClick={() => void setAi(humanActive)}>{humanActive ? tx.aiBack : tx.takeOver}</button>
                </p>
              )}
              <div className={`ib-msgs ib-${current.channel}`}>
                {detail?.messages.map((m) => (
                  <div key={m.id} className={`ib-msg ${m.direction}`}>
                    {m.direction === 'out' && <small>{m.author === 'staff' ? tx.you : tx.bot}</small>}
                    <p>
                      {m.media_url && <Media key={m.id} m={m} channel={current.channel} number={current.id} label={tx} />}
                      {!(m.media_url && /^\[.*\]$/.test(m.body)) && <span dir="auto">{m.body === '[audio]' || m.body === '[voice note]' ? tx.voiceNote : m.body}</span>}
                      <time>{time(m.created_at)}</time>
                    </p>
                    {m.status === 'failed' && <small className="ib-fail" title={m.status_error ?? ''}>{tx.undelivered}{m.status_error ? `: ${m.status_error}` : ''}</small>}
                  </div>
                ))}
                <div ref={endRef} />
              </div>
              {detail && !detail.window_open && (
                <p className="ib-closed">{current.channel === 'whatsapp' ? tx.closedPeople : tx.closed}
                  {current.channel === 'whatsapp' && <button type="button" className="btn sm" onClick={() => void act({ action: 'reopen' }, tx.reopened)}>{tx.reopen}</button>}
                </p>
              )}
              {notice && <p className="ib-closed" role="status">{notice}</p>}
              {error && <p className="ib-error">{error}</p>}
              <form className="ib-composer" onSubmit={send}>
                {rec ? (
                  <div className="ib-rec" role="status">
                    <button type="button" className="ib-icon-btn" onClick={() => stopVoice(false)} aria-label={tx.cancel} title={tx.cancel}><Trash2 size={18} /></button>
                    <span className="ib-rec-dot" aria-hidden /><span>{tx.recording}</span><time>{clock(tick)}</time>
                  </div>
                ) : (<>
                  <CannedPicker items={canned} onPick={(body) => setText((v) => (v.trim() ? `${v.trim()}\n${body}` : body))} onChanged={loadList} />
                  <textarea value={text} placeholder={tx.placeholder} rows={1} dir="auto"
                    onChange={(e) => setText(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(e) } }} />
                </>)}
                {rec ? (
                  <button type="button" className="btn primary ib-round" onClick={() => stopVoice(true)} aria-label={tx.stop} title={tx.stop}><Square size={15} fill="currentColor" /> <span>{tx.stop}</span></button>
                ) : text.trim() || current.channel !== 'whatsapp' ? (
                  <button type="submit" className="btn primary" disabled={sending || !text.trim()} aria-label={tx.send}>
                    <Send size={16} /> <span>{sending ? tx.sending : tx.send}</span>
                  </button>
                ) : (
                  <button type="button" className="btn primary ib-round" onClick={() => void startVoice()} disabled={sending} aria-label={tx.record} title={tx.record}>
                    <Mic size={17} /> <span>{sending ? tx.sending : tx.voiceNote}</span>
                  </button>
                )}
              </form>
            </>
          )}
        </section>
      </div>
    </>
  )
}
