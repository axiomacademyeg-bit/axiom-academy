// Tutor-dashboard notes are stored with an internal "[Dashboard]" marker; students must never see it.
export const showNotes = (n: string | null | undefined): string => String(n ?? '').replace(/^\[Dashboard\]\s*$/gm, '').replace(/\n{3,}/g, '\n\n').trim()
