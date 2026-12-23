// Tutor ranking (src/portal/feedback/ranking.ts): the admin's 0–100 score per tutor.
import { assert, assertEquals } from 'jsr:@std/assert@1'
import { MIN_CLASSES, rankTutors, type RankRating, type RankSession } from '../../src/portal/feedback/ranking.ts'

const H = 3600e3, now = Date.parse('2026-12-20T10:00:00Z')
let n = 0
const cls = (tutor: string, o: Partial<RankSession> = {}): RankSession => ({
  id: `s${++n}`, tutor_id: tutor, status: 'completed', starts_at: new Date(now - n * H).toISOString(),
  tutor_joined_at: new Date(now - n * H + 60e3).toISOString(), ...o,
})
const rate = (s: RankSession, stars: number, tutor_stars: number | null, again: RankRating['again']): RankRating => ({ session_id: s.id, stars, tutor_stars, again })

Deno.test('a reliable, well-rated tutor outranks a late one with weak ratings', () => {
  const good = Array.from({ length: 8 }, () => cls('amira'))
  const weak = [...Array.from({ length: 6 }, () => cls('omar', { tutor_joined_at: undefined })), cls('omar', { status: 'cancelled', cancel_reason: 'tutor_absent' })]
  weak.slice(0, 3).forEach((s) => { s.tutor_joined_at = new Date(Date.parse(s.starts_at) + 15 * 60e3).toISOString() })   // 15 min late
  const ratings = [...good.map((s) => rate(s, 5, 5, 'yes')), ...weak.slice(0, 5).map((s) => rate(s, 3, 2, 'no'))]
  const r = rankTutors([...good, ...weak], ratings, [{ session_id: weak[3].id, kind: 'tutor_gone' }])
  assertEquals(r.map((x) => x.tutor_id), ['amira', 'omar'])
  assertEquals([r[0].rank, r[0].tier], [1, 'top'])
  assert(r[0].score >= 90, `good tutor scored ${r[0].score}`)
  assertEquals([r[1].late, r[1].missed, r[1].left, r[1].taught], [3, 1, 1, 6])
  assertEquals(r[1].tier, 'weak')
  assertEquals(r[1].rebook, 0)
})

Deno.test(`under ${MIN_CLASSES} classes a tutor is "new" and not ranked, even with perfect stars`, () => {
  const a = cls('fresh'), b = cls('steady'), c = cls('steady'), d = cls('steady')
  const r = rankTutors([a, b, c, d], [rate(a, 5, 5, 'yes'), rate(b, 4, 4, 'yes')], [])
  assertEquals(r.map((x) => [x.tutor_id, x.rank, x.tier]), [['steady', 1, 'good'], ['fresh', null, 'new']])
})

Deno.test('one 5-star answer does not beat many 4.6-star ones (answers pulled toward 4.0)', () => {
  const one = [cls('lucky'), cls('lucky'), cls('lucky')]
  const many = Array.from({ length: 10 }, () => cls('proven'))
  const r = rankTutors([...one, ...many], [rate(one[0], 5, 5, null), ...many.map((s, i) => rate(s, 5, i < 6 ? 5 : 4, null))], [])
  assertEquals(r[0].tutor_id, 'proven')
})

Deno.test('dropped classes count against the tutor who gave them up; test classes and old classes are ignored', () => {
  const sub = cls('sami', { sub_old_tutor: 'nour' })
  const r = rankTutors([sub, cls('nour'), cls('nour', { is_test: true, status: 'cancelled', cancel_reason: 'tutor_absent' }), cls('nour', { starts_at: '2020-01-01T00:00:00Z' })], [], [], now - 30 * 24 * H)
  const nour = r.find((x) => x.tutor_id === 'nour')!, sami = r.find((x) => x.tutor_id === 'sami')!
  assertEquals([nour.dropped, nour.missed, nour.taught], [1, 0, 1])
  assertEquals([sami.taught, sami.dropped], [1, 0])
  assertEquals(rankTutors([], [], []).length, 0)
})
