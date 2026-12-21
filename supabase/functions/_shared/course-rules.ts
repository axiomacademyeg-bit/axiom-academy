export function orderTransition(action: string, status: string, hasReceipt: boolean): 'paid' | 'rejected' | 'refunded' | null {
  if (action === 'approve_order' && status === 'awaiting_receipt' && hasReceipt) return 'paid'
  if (action === 'reject_order' && ['pending', 'awaiting_receipt'].includes(status)) return 'rejected'
  if (action === 'refund_order' && status === 'paid') return 'refunded'
  return null
}

export function courseVisibilityTransition(action: string, status: string): 'archived' | 'published' | null {
  if (action === 'archive_course' && status === 'published') return 'archived'
  if (action === 'unarchive_course' && status === 'archived') return 'published'
  return null
}

export function nextCourseProgress(input: {
  type: 'video' | 'pdf' | 'text'; duration: number; position: number; complete: boolean;
  previousPosition: number; previousWatched: number; elapsedSeconds: number; alreadyCompleted: boolean;
}) {
  const position = Math.min(Math.round(input.position), input.duration || 86_400)
  const delta = position - input.previousPosition
  const increment = input.type === 'video' && delta > 0 && delta <= input.elapsedSeconds * 1.5
    ? Math.min(delta, Math.max(0, Math.min(input.elapsedSeconds, 30)))
    : 0
  const watched = Math.round(input.previousWatched + increment)
  const completed = input.alreadyCompleted || (input.type === 'video'
    ? input.duration > 0 && watched >= input.duration * 0.9
    : input.complete)
  return { position, watched, completed }
}
