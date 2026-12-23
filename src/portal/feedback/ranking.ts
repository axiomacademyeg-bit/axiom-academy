// Tutor ranking (admin only, never shown to tutors): a 0–100 score per tutor from what students said and how reliably
// the tutor turned up. Pure and dependency-free so it runs in the CRM and in `deno test` (supabase/tests/tutor_ranking_test.ts).
//   50%  student rating   tutor stars (class stars when the tutor was not rated), pulled toward 4.0 until there are enough answers
//   15%  would book again yes = 1, maybe = 0.5, no = 0, pulled toward 70%
//   35%  reliability      1 − weighted problems per class: missed (no-show) ×3, dropped to a substitute ×1.5, late >5 min ×1, left mid-class ×1
// Fewer than MIN_CLASSES finished classes in the period → tier "new", not ranked.

export type RankSession = {
  id: string; tutor_id: string | null; status: string; starts_at: string; is_test?: boolean | null
  tutor_joined_at?: string | null; cancel_reason?: string | null; sub_old_tutor?: string | null
}
export type RankRating = { session_id: string; stars: number; tutor_stars: number | null; again: 'yes' | 'maybe' | 'no' | null }
export type RankIncident = { session_id: string; kind: string }
export type Tier = 'top' | 'good' | 'watch' | 'weak' | 'new'
export type TutorRank = {
  tutor_id: string; rank: number | null; score: number; tier: Tier
  taught: number; ratings: number; rating: number | null; rebook: number | null
  late: number; missed: number; dropped: number; left: number
  parts: { rating: number; rebook: number; reliability: number }   // each 0–1
}

export const MIN_CLASSES = 3
export const LATE_MIN = 5
const PRIOR_STARS = 4, PRIOR_STARS_N = 3, PRIOR_REBOOK = 0.7, PRIOR_REBOOK_N = 2, PRIOR_CLASSES = 2

export const tierOf = (score: number, taught: number): Tier =>
  taught < MIN_CLASSES ? 'new' : score >= 88 ? 'top' : score >= 75 ? 'good' : score >= 60 ? 'watch' : 'weak'

export function rankTutors(sessions: RankSession[], ratings: RankRating[], incidents: RankIncident[], since = 0): TutorRank[] {
  const inPeriod = sessions.filter((s) => !s.is_test && new Date(s.starts_at).getTime() >= since)
  const byId = new Map(inPeriod.map((s) => [s.id, s]))
  type Acc = { taught: number; stars: number[]; yes: number; maybe: number; answered: number; late: number; missed: number; dropped: number; left: number }
  const acc = new Map<string, Acc>()
  const get = (id: string) => { let a = acc.get(id); if (!a) { a = { taught: 0, stars: [], yes: 0, maybe: 0, answered: 0, late: 0, missed: 0, dropped: 0, left: 0 }; acc.set(id, a) } return a }

  for (const s of inPeriod) {
    if (s.sub_old_tutor) get(s.sub_old_tutor).dropped += 1                       // gave the class up; a substitute was looked for
    if (!s.tutor_id) continue
    if (s.status === 'completed') {
      const a = get(s.tutor_id)
      a.taught += 1
      if (s.tutor_joined_at && new Date(s.tutor_joined_at).getTime() - new Date(s.starts_at).getTime() > LATE_MIN * 60000) a.late += 1
    } else if (s.status === 'cancelled' && s.cancel_reason === 'tutor_absent') get(s.tutor_id).missed += 1
    else if (s.status === 'cancelled' && s.cancel_reason === 'tutor' && !s.sub_old_tutor) get(s.tutor_id).dropped += 1
  }
  for (const i of incidents) {
    const s = byId.get(i.session_id)
    if (i.kind === 'tutor_gone' && s?.tutor_id) get(s.tutor_id).left += 1
  }
  for (const r of ratings) {
    const s = byId.get(r.session_id)
    if (!s?.tutor_id) continue
    const a = get(s.tutor_id)
    a.stars.push(r.tutor_stars ?? r.stars)
    if (r.again) { a.answered += 1; if (r.again === 'yes') a.yes += 1; else if (r.again === 'maybe') a.maybe += 1 }
  }

  const out: TutorRank[] = [...acc.entries()].map(([tutor_id, a]) => {
    const sum = a.stars.reduce((x, y) => x + y, 0)
    const adj = (sum + PRIOR_STARS * PRIOR_STARS_N) / (a.stars.length + PRIOR_STARS_N)
    const ratingPart = Math.min(1, Math.max(0, (adj - 1) / 4))
    const rebookPart = (a.yes + 0.5 * a.maybe + PRIOR_REBOOK * PRIOR_REBOOK_N) / (a.answered + PRIOR_REBOOK_N)
    const problems = a.missed * 3 + a.dropped * 1.5 + a.late + a.left
    const reliability = Math.max(0, 1 - problems / (a.taught + a.missed + a.dropped + PRIOR_CLASSES))
    const score = Math.round(100 * (0.5 * ratingPart + 0.15 * rebookPart + 0.35 * reliability))
    return {
      tutor_id, rank: null, score, tier: tierOf(score, a.taught), taught: a.taught, ratings: a.stars.length,
      rating: a.stars.length ? sum / a.stars.length : null, rebook: a.answered ? a.yes / a.answered : null,
      late: a.late, missed: a.missed, dropped: a.dropped, left: a.left,
      parts: { rating: ratingPart, rebook: rebookPart, reliability },
    }
  })
  // Ranked tutors first (best score, then more classes), then the new ones.
  out.sort((x, y) => Number(x.tier === 'new') - Number(y.tier === 'new') || y.score - x.score || y.taught - x.taught)
  let n = 0
  for (const r of out) if (r.tier !== 'new') r.rank = ++n
  return out
}
