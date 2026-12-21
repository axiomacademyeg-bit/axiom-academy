import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import { courseVisibilityTransition, nextCourseProgress, orderTransition } from '../functions/_shared/course-rules.ts'

Deno.test('only a published course can be archived and restored', () => {
  assertEquals(courseVisibilityTransition('archive_course', 'published'), 'archived')
  assertEquals(courseVisibilityTransition('unarchive_course', 'archived'), 'published')
  assertEquals(courseVisibilityTransition('archive_course', 'draft'), null)
  assertEquals(courseVisibilityTransition('unarchive_course', 'in_review'), null)
})

Deno.test('admin cannot approve an unreviewed course order', () => {
  assertEquals(orderTransition('approve_order', 'pending', false), null)
  assertEquals(orderTransition('approve_order', 'awaiting_receipt', false), null)
  assertEquals(orderTransition('approve_order', 'awaiting_receipt', true), 'paid')
  assertEquals(orderTransition('refund_order', 'pending', true), null)
  assertEquals(orderTransition('refund_order', 'paid', true), 'refunded')
})

Deno.test('video progress does not complete from a single position jump', () => {
  const first = nextCourseProgress({ type: 'video', duration: 100, position: 95, complete: true, previousPosition: 0,
    previousWatched: 0, elapsedSeconds: 15, alreadyCompleted: false })
  assertEquals(first, { position: 95, watched: 0, completed: false })
  const later = nextCourseProgress({ type: 'video', duration: 100, position: 95, complete: false, previousPosition: 95,
    previousWatched: 0, elapsedSeconds: 30, alreadyCompleted: false })
  assertEquals(later.watched, 0)
})

Deno.test('text and PDF lectures require explicit completion', () => {
  for (const type of ['text', 'pdf'] as const) {
    const base = { type, duration: 0, position: 0, previousPosition: 0, previousWatched: 0, elapsedSeconds: 10, alreadyCompleted: false }
    assertEquals(nextCourseProgress({ ...base, complete: false }).completed, false)
    assertEquals(nextCourseProgress({ ...base, complete: true }).completed, true)
  }
})
