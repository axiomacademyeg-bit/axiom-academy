import { useState, type FormEvent } from 'react'
import { Check, Copy, Gift, ShieldCheck } from 'lucide-react'
import { supabase, removeMaterials } from '../../lib/supabase'
import { useAuth } from '../../lib/auth'
import { Link } from '../../lib/router'
import { setAnalyticsOptOut } from '../../lib/analytics'
import { Panel } from '../admin/ui'
import PhoneField from '../admin/PhoneField'
import { useStudent, useT } from './data'

export default function ProfilePage() {
  const { s, lang, toggle } = useT()
  const { refreshProfile, signOut } = useAuth()
  const { me } = useStudent()
  const [f, setF] = useState({
    full_name: me.full_name ?? '', phone: me.phone ?? '', country: me.country ?? '', university: me.university ?? '', major: me.major ?? '',
  })
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [copied, setCopied] = useState(false)
  const [claimCode, setClaimCode] = useState('')
  const [claimMsg, setClaimMsg] = useState<string | null>(null)
  const [optOut, setOptOut] = useState(Boolean(me.analytics_opt_out))

  const save = async (e: FormEvent) => {
    e.preventDefault()
    setState('saving')
    const v = (x: string) => x.trim() || null
    const { error } = await supabase.from('profiles').update({
      full_name: v(f.full_name), phone: v(f.phone), country: v(f.country), university: v(f.university), major: v(f.major),
    }).eq('id', me.id)
    setState(error ? 'error' : 'saved')
    if (!error) refreshProfile()
  }

  const copyReferral = async () => {
    if (!me.referral_code) return
    const url = `https://axiomacademyeg.com/app?ref=${encodeURIComponent(me.referral_code)}`
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // ignore
    }
  }

  const applyReferral = async (e: FormEvent) => {
    e.preventDefault()
    if (!claimCode.trim()) return
    setClaimMsg(null)
    const { data, error } = await supabase.rpc('claim_referral_code', { p_code: claimCode.trim() })
    if (error || !data?.ok) {
      setClaimMsg(s.errGeneric)
      return
    }
    setClaimCode('')
    setClaimMsg(s.referralClaimed)
    refreshProfile()
  }

  const toggleOptOut = async (checked: boolean) => {
    setOptOut(checked)
    setAnalyticsOptOut(checked)
    await supabase.from('profiles').update({ analytics_opt_out: checked }).eq('id', me.id)
    refreshProfile()
  }
  const [confirm, setConfirm] = useState('')
  const [deleting, setDeleting] = useState<'idle' | 'busy' | 'error'>('idle')

  // Store-required account deletion: stored files first (SQL can't remove storage objects), then the login itself.
  const deleteAccount = async () => {
    setDeleting('busy')
    const { data: files } = await supabase.from('files').select('id, storage_path').eq('student_id', me.id)
    await removeMaterials(files ?? [])
    const { error } = await supabase.rpc('delete_my_account')
    if (error) return setDeleting('error')
    await signOut()
  }

  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => { setF({ ...f, [k]: e.target.value }); setState('idle') }

  return (
    <>
      <div className="page-head"><div><h1>{s.profile}</h1><p dir="ltr">{me.email}</p></div></div>
      <Panel>
        <form onSubmit={save} className="form-grid">
          <label className="f full"><span>{s.fullName}</span><input dir="auto" maxLength={120} value={f.full_name} onChange={set('full_name')} autoComplete="name" /></label>
          <div className="f"><span>{s.phone}</span><PhoneField label={s.phone} defaultCountry="QA" value={f.phone} onChange={(v) => { setF({ ...f, phone: v }); setState('idle') }} /><small className="muted">{s.phoneHint}</small></div>
          <label className="f"><span>{s.country}</span><input dir="auto" maxLength={80} value={f.country} onChange={set('country')} autoComplete="country-name" /></label>
          <label className="f"><span>{s.university}</span><input dir="auto" maxLength={200} value={f.university} onChange={set('university')} /></label>
          <label className="f"><span>{s.major}</span><input dir="auto" maxLength={200} value={f.major} onChange={set('major')} /></label>
          <div className="form-actions full">
            {state === 'saved' && <span className="saved"><Check size={15} /> {s.saved}</span>}
            {state === 'error' && <span className="red">{s.errGeneric}</span>}
            <button className="btn primary" disabled={state === 'saving'}>{s.save}</button>
          </div>
        </form>
      </Panel>
      <Panel title={s.referralTitle}>
        <p className="muted" style={{ marginBottom: 12 }}>{s.referralDesc}</p>
        <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
          <div>
            <small className="muted">{s.referralCodeLabel}</small>
            <div style={{ fontSize: 18, fontWeight: 800, fontFamily: 'monospace' }} dir="ltr">{me.referral_code ?? '—'}</div>
          </div>
          <div>
            <small className="muted">{s.referralCreditsLabel}</small>
            <div style={{ fontSize: 18, fontWeight: 800 }}><Gift size={16} style={{ verticalAlign: 'middle' }} /> {me.free_session_credits ?? 0}</div>
          </div>
          {me.referral_code && (
            <button type="button" className="btn primary sm" onClick={copyReferral}>
              <Copy size={14} /> {copied ? s.referralCopied : s.referralShareBtn}
            </button>
          )}
        </div>
        {!me.referred_by_id && (
          <form onSubmit={applyReferral} className="inline-form">
            <input dir="ltr" placeholder={s.referralClaimPh} value={claimCode} onChange={(e) => setClaimCode(e.target.value)} style={{ maxWidth: 260 }} />
            <button className="btn sm">{s.referralClaimBtn}</button>
            {claimMsg && <span className="saved">{claimMsg}</span>}
          </form>
        )}
      </Panel>
      <Panel title={s.language}>
        <div className="seg" style={{ marginInlineStart: 0, width: 'fit-content' }}>
          <button className={lang === 'en' ? 'on' : ''} onClick={() => lang !== 'en' && toggle()}>English</button>
          <button className={lang === 'ar' ? 'on' : ''} onClick={() => lang !== 'ar' && toggle()}>العربية</button>
        </div>
      </Panel>
      <Panel title={s.privacyAnalyticsTitle}>
        <p className="muted" style={{ marginBottom: 10 }}><ShieldCheck size={15} style={{ verticalAlign: 'middle' }} /> {s.privacyAnalyticsDesc}</p>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', marginBottom: 10 }}>
          <input type="checkbox" checked={optOut} onChange={(e) => toggleOptOut(e.target.checked)} />
          <span>{s.analyticsOptOutLabel}</span>
        </label>
        <Link href="/privacy" className="ink-link">{s.privacyPolicyLink} →</Link>
      </Panel>
      <Panel title={s.deleteTitle}>
        <p className="muted" style={{ marginBottom: 12 }}>{s.deleteBody}</p>
        <div className="form-actions" style={{ justifyContent: 'flex-start', flexWrap: 'wrap' }}>
          <input dir="ltr" aria-label={s.deleteConfirm} placeholder={s.deleteConfirm} value={confirm} onChange={(e) => setConfirm(e.target.value)} style={{ maxWidth: 240 }} />
          <button type="button" className="ink-btn danger" disabled={confirm !== 'DELETE' || deleting === 'busy'} onClick={deleteAccount}>
            {deleting === 'busy' ? s.deleting : s.deleteBtn}
          </button>
          {deleting === 'error' && <span className="red">{s.errGeneric}</span>}
        </div>
      </Panel>
    </>
  )
}
