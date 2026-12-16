import { FINISHED, NOTES_LABEL } from '../functions/_shared/session-notes.ts'
function assert(value: unknown, message = 'assertion failed') { if (!value) throw new Error(message) }

Deno.test('Session end: tutor "finished" messages are recognised, notes are not', () => {
  for (const t of ['نهيت الحصة', 'خلصت', 'خلصنا', 'انتهت الحصة', 'تم خلصت', 'done', 'Finished', 'session ended']) assert(FINISHED.test(t), t)
  for (const t of ['خلصنا الفصل التاني وحلينا تمارين ٣ و٤', 'Covered entropy; finish Q5 at home', 'هذه النوتس']) assert(!FINISHED.test(t), t)
})

Deno.test('Session end: a label before files is not saved as notes', () => {
  for (const t of ['هذه النوتس', 'دي الملاحظات', 'النوتس', 'Here are the notes', 'notes:']) assert(NOTES_LABEL.test(t), t)
  for (const t of ['النوتس: راجع الفصل ٣', 'Notes: revise chapter 3 and do Q1-5']) assert(!NOTES_LABEL.test(t), t)
})
