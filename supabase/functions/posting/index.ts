import '../_shared/ops.ts'
// Posting tracker for the CRM (Migration 83). Admin only, read only: it never publishes.
// POST {} → reads the latest Instagram and Facebook posts from Meta (at most once a minute), stores them, returns 30 days.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { GRAPH } from '../_shared/relay.ts'

const env = (k: string) => Deno.env.get(k) ?? ''
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })
const DAYS = 30
const GAP = 60_000
type Platform = 'instagram' | 'facebook'
type Row = { platform: Platform; post_id: string; kind: string; caption: string | null; permalink: string | null; thumb_url: string | null; posted_at: string; likes: number | null; comments: number | null; synced_at: string }

/** Follows Meta's cursor until the posts are older than `since` (50 a page, 40 pages at most). */
async function pages(path: string, fields: string, dateKey: string, since: number) {
  const out: any[] = []
  let after = ''
  for (let i = 0; i < 40; i++) {
    const q = new URLSearchParams({ fields, limit: '50', ...(after ? { after } : {}) })
    const r = await fetch(`${GRAPH}/${path}?${q}`, { headers: { Authorization: `Bearer ${env('META_PAGE_ACCESS_TOKEN')}` }, signal: AbortSignal.timeout(12000) })
    const d = await r.json().catch(() => ({ error: { message: `Meta answered ${r.status}` } }))
    if (d.error) throw new Error(String(d.error.message ?? 'Meta error'))
    const rows = (d.data ?? []) as any[]
    out.push(...rows.filter((x) => Date.parse(x[dateKey]) >= since))
    after = d.paging?.next ? d.paging?.cursors?.after ?? '' : ''
    if (!after || !rows.length || rows.every((x) => Date.parse(x[dateKey]) < since)) break
  }
  return out
}

async function read(platform: Platform, since: number): Promise<Row[]> {
  const synced_at = new Date().toISOString()
  if (platform === 'instagram') {
    const ig = env('META_IG_ID') || '17841418218816050'
    const d = await pages(`${ig}/media`, 'id,caption,media_type,media_product_type,permalink,timestamp,like_count,comments_count,media_url,thumbnail_url', 'timestamp', since)
    return d.map((x) => ({
      platform, post_id: x.id, kind: x.media_product_type === 'REELS' ? 'reel' : x.media_type === 'CAROUSEL_ALBUM' ? 'album' : x.media_type === 'VIDEO' ? 'video' : 'image',
      caption: x.caption ?? null, permalink: x.permalink ?? null, thumb_url: x.thumbnail_url ?? (x.media_type === 'VIDEO' ? null : x.media_url ?? null),
      posted_at: new Date(x.timestamp).toISOString(), likes: x.like_count ?? null, comments: x.comments_count ?? null, synced_at,
    }))
  }
  const d = await pages(`${env('META_PAGE_ID')}/published_posts`, 'id,message,created_time,permalink_url,full_picture,status_type,reactions.summary(true).limit(0),comments.summary(true).limit(0)', 'created_time', since)
  return d.map((x) => ({
    platform, post_id: x.id, kind: /video/.test(x.status_type ?? '') ? 'video' : /photo/.test(x.status_type ?? '') ? 'image' : 'post',
    caption: x.message ?? null, permalink: x.permalink_url ?? null, thumb_url: x.full_picture ?? null,
    posted_at: new Date(x.created_time).toISOString(), likes: x.reactions?.summary?.total_count ?? null, comments: x.comments?.summary?.total_count ?? null, synced_at,
  }))
}

async function sync(db: SupabaseClient, platform: Platform, since: number) {
  const { data: last } = await db.from('social_sync').select('tried_at').eq('platform', platform).maybeSingle()
  if (last && Date.now() - Date.parse(last.tried_at) < GAP) return
  const started = new Date().toISOString()
  try {
    if (!env('META_PAGE_ACCESS_TOKEN') || !env('META_PAGE_ID')) throw new Error('Page is not connected')
    const rows = await read(platform, since)
    if (rows.length) {
      const { error } = await db.from('social_posts').upsert(rows)
      if (error) throw error
    }
    // Deleted on the platform → gone here too (only after a complete, successful read).
    const { error } = await db.from('social_posts').delete().eq('platform', platform).gte('posted_at', new Date(since).toISOString()).lt('synced_at', started)
    if (error) throw error
    await db.from('social_sync').upsert({ platform, tried_at: started, ok_at: started, error: null })
  } catch (e) {
    const error = (e as { message?: string })?.message ?? 'Unknown error'
    console.error('[posting]', platform, error)
    await db.from('social_sync').upsert({ platform, tried_at: started, error: error.slice(0, 300) })   // ok_at keeps the last good read
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  const auth = req.headers.get('Authorization')
  if (!auth?.startsWith('Bearer ')) return json({ error: 'unauthorized' }, 401)
  const asUser = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), { global: { headers: { Authorization: auth } } })
  const { data: { user } } = await asUser.auth.getUser()
  if (!user) return json({ error: 'unauthorized' }, 401)
  const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'))
  const { data: me } = await db.from('profiles').select('role').eq('id', user.id).maybeSingle()
  if (me?.role !== 'admin') return json({ error: 'forbidden' }, 403)
  try {
    const since = Date.now() - DAYS * 864e5
    await Promise.all([sync(db, 'instagram', since), sync(db, 'facebook', since)])
    const from = new Date(since).toISOString()
    const posts: unknown[] = []
    for (let i = 0; ; i += 1000) {                                    // the API returns 1000 rows at most per request
      const { data, error } = await db.from('social_posts').select('*').gte('posted_at', from).order('posted_at', { ascending: false }).order('post_id').range(i, i + 999)
      if (error) throw error
      posts.push(...data)
      if (data.length < 1000) break
    }
    const { data: status, error } = await db.from('social_sync').select('*')
    if (error) throw error
    return json({ posts, status })
  } catch (e) {
    console.error('[posting]', (e as { message?: string })?.message ?? e)
    return json({ error: 'posting_unavailable' }, 503)
  }
})
