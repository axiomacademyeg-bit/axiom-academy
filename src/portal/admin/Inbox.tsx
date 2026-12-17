import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { ArrowLeft, Bot, Inbox as InboxAll, Paperclip, Send, UserRound } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { matches, useS } from './data'
import { Avatar, PageHeader, SearchBox } from './ui'

type Channel = 'whatsapp' | 'messenger' | 'instagram'
type Thread = { channel: Channel; id: string; name: string | null; username: string | null; avatar_url: string | null; last_text: string; last_at: string; last_dir: 'in' | 'out'; last_author: string; unread: number }
type Msg = { id: string; direction: 'in' | 'out'; author: string; kind: string | null; body: string; media_url: string | null; created_at: string }
type Detail = { messages: Msg[]; window_open: boolean; human_until: string | null }

const T = {
  en: {
    title: 'Inbox', subtitle: 'WhatsApp, Messenger and Instagram messages in one place. Reply from here.',
    all: 'All', whatsapp: 'WhatsApp', messenger: 'Messenger', instagram: 'Instagram', channel: 'Channel',
    pick: 'Choose a conversation', empty: 'No conversations yet. Messages to the WhatsApp number, the Facebook page and the Instagram account appear here.',
    you: 'You', bot: 'Bot', placeholder: 'Write a reply…', send: 'Send', sending: 'Sending…',
    closed: 'More than 24 hours since their last message. Meta only allows a reply after they write again (WhatsApp: use a template).',
    human: 'You are handling this chat. The bot is quiet until', botOn: 'The bot answers this chat. Sending a reply hands it to you for 2 hours.',
    failed: 'Not sent', back: 'Back', attachment: 'Attachment',
  },
  ar: {
    title: 'صندوق الرسائل', subtitle: 'رسائل واتساب وماسنجر وانستجرام في مكان واحد، وترد عليها من هنا.',
    all: 'الكل', whatsapp: 'واتساب', messenger: 'ماسنجر', instagram: 'انستجرام', channel: 'القناة',
    pick: 'اختار محادثة', empty: 'مفيش محادثات لسه. الرسائل اللي بتيجي على رقم الواتساب وصفحة الفيسبوك وحساب الانستجرام هتظهر هنا.',
    you: 'أنت', bot: 'البوت', placeholder: 'اكتب ردك…', send: 'إرسال', sending: 'بيتبعت…',
    closed: 'عدّى أكتر من 24 ساعة على آخر رسالة منه. ميتا مش بتسمح بالرد غير لما يكتب تاني (واتساب: لازم قالب).',
    human: 'أنت اللي ماسك المحادثة دي. البوت ساكت لحد', botOn: 'البوت هو اللي بيرد هنا. أول ما تبعت رد المحادثة بتبقى معاك لمدة ساعتين.',
    failed: 'متبعتش', back: 'رجوع', attachment: 'مرفق',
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

function Face({ t }: { t: Pick<Thread, 'name' | 'id' | 'avatar_url' | 'channel'> }) {
  return (
    <span className="ib-face">
      {t.avatar_url ? <img src={t.avatar_url} alt="" referrerPolicy="no-referrer" /> : <Avatar name={t.name || t.id} />}
      <ChannelMark channel={t.channel} />
    </span>
  )
}

const label = (t: Thread) => t.name || (t.channel === 'whatsapp' ? `+${t.id}` : t.username ? `@${t.username}` : t.id)

export default function Inbox() {
  const { lang } = useS()
  const tx = T[lang === 'ar' ? 'ar' : 'en']
  const [threads, setThreads] = useState<Thread[]>([])
  const [loaded, setLoaded] = useState(false)
  const [filter, setFilter] = useState<'all' | Channel>('all')
  const [q, setQ] = useState('')
  const [sel, setSel] = useState<{ channel: Channel; id: string } | null>(null)
  const [detail, setDetail] = useState<Detail | null>(null)
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const endRef = useRef<HTMLDivElement>(null)

  const loadList = useCallback(async () => {
    const { data } = await supabase.functions.invoke('inbox', { body: { action: 'list' } })
    if (data?.threads) setThreads(data.threads)
    setLoaded(true)
  }, [])

  const loadThread = useCallback(async (s: { channel: Channel; id: string }) => {
    const { data } = await supabase.functions.invoke('inbox', { body: { action: 'thread', ...s } })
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
    const c: Record<'all' | Channel, number> = { all: 0, whatsapp: 0, messenger: 0, instagram: 0 }
    for (const t of threads) if (t.unread) { c[t.channel] += t.unread; c.all += t.unread }
    return c
  }, [threads])

  const shown = threads
    .filter((t) => filter === 'all' || t.channel === filter)
    .filter((t) => matches(q, t.name, t.username, t.id, t.last_text))
  const current = sel ? threads.find((t) => t.channel === sel.channel && t.id === sel.id) : undefined

  const open = (t: Thread) => {
    setSel({ channel: t.channel, id: t.id }); setDetail(null); setError(''); setText('')
    setThreads((all) => all.map((x) => (x === t ? { ...x, unread: 0 } : x)))
  }

  const send = async (e: FormEvent) => {
    e.preventDefault()
    if (!sel || !text.trim() || sending) return
    setSending(true); setError('')
    const { data, error: err } = await supabase.functions.invoke('inbox', { body: { action: 'send', ...sel, text } })
    setSending(false)
    if (err || !data?.ok) {
      const ctx = (err as { context?: Response } | null)?.context
      const body = ctx ? await ctx.json().catch(() => null) : null
      setError(`${tx.failed}: ${body?.error ?? data?.error ?? err?.message ?? ''}`)
      return
    }
    setText('')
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
      <div className={`ib ${sel ? 'ib-has-sel' : ''}`}>
        <nav className="ib-rail" aria-label={tx.channel}>
          {(['all', 'whatsapp', 'messenger', 'instagram'] as const).map((c) => (
            <button key={c} type="button" className={filter === c ? 'on' : ''} aria-pressed={filter === c} onClick={() => setFilter(c)}>
              <span className={`ib-rail-ico ib-rail-${c}`}>{c === 'all' ? <InboxAll aria-hidden /> : <ChannelMark channel={c} />}</span>
              {tx[c]}
              {counts[c] > 0 && <em>{counts[c] > 99 ? '99+' : counts[c]}</em>}
            </button>
          ))}
        </nav>
        <aside className="ib-list">
          <div className="ib-tools">
            <div className="ib-list-title"><b>{tx[filter]}</b><small>{shown.length}</small></div>
            <SearchBox value={q} onChange={setQ} />
          </div>
          <ul>
            {loaded && !shown.length && <li className="ib-empty">{tx.empty}</li>}
            {shown.map((t) => (
              <li key={`${t.channel}:${t.id}`}>
                <button type="button" className={`ib-row ${sel?.channel === t.channel && sel.id === t.id ? 'on' : ''}`} onClick={() => open(t)}>
                  <Face t={t} />
                  <span className="ib-row-main">
                    <span className="ib-row-top"><b>{label(t)}</b><time>{when(t.last_at)}</time></span>
                    <span className="ib-row-sub">
                      <span>{t.last_dir === 'out' ? `${t.last_author === 'staff' ? tx.you : tx.bot}: ` : ''}{t.last_text}</span>
                      {t.unread > 0 && <em>{t.unread}</em>}
                    </span>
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
                </div>
              </header>
              {current.channel === 'whatsapp' && detail && (
                <p className="ib-mode">{humanActive ? <><UserRound size={14} /> {tx.human} {time(detail.human_until!)}</> : <><Bot size={14} /> {tx.botOn}</>}</p>
              )}
              <div className={`ib-msgs ib-${current.channel}`}>
                {detail?.messages.map((m) => (
                  <div key={m.id} className={`ib-msg ${m.direction}`}>
                    {m.direction === 'out' && <small>{m.author === 'staff' ? tx.you : tx.bot}</small>}
                    <p>
                      {m.media_url && /image|sticker/.test(m.kind ?? '') ? <img src={m.media_url} alt="" referrerPolicy="no-referrer" /> :
                        m.media_url ? <a href={m.media_url} target="_blank" rel="noreferrer"><Paperclip size={13} /> {tx.attachment}</a> : null}
                      {!(m.media_url && /^\[.*\]$/.test(m.body)) && <span dir="auto">{m.body}</span>}
                      <time>{time(m.created_at)}</time>
                    </p>
                  </div>
                ))}
                <div ref={endRef} />
              </div>
              {detail && !detail.window_open && <p className="ib-closed">{tx.closed}</p>}
              {error && <p className="ib-error">{error}</p>}
              <form className="ib-composer" onSubmit={send}>
                <textarea value={text} placeholder={tx.placeholder} rows={1} dir="auto"
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(e) } }} />
                <button type="submit" className="btn primary" disabled={sending || !text.trim()} aria-label={tx.send}>
                  <Send size={16} /> <span>{sending ? tx.sending : tx.send}</span>
                </button>
              </form>
            </>
          )}
        </section>
      </div>
    </>
  )
}
