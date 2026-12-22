import '../_shared/ops.ts'
import { courseRequest, reply, uuid } from '../_shared/course-api.ts'
import { buildCertificatePdf } from '../_shared/course-certificate-pdf.ts'

function generateCertCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const bytes = new Uint8Array(8)
  crypto.getRandomValues(bytes)
  let out = ''
  for (const b of bytes) out += alphabet[b % alphabet.length]
  return `AX-CERT-${out}`
}

Deno.serve(async (req) => {
  const auth = await courseRequest(req)
  if (auth instanceof Response) return auth
  const input = await req.json().catch(() => ({}))
  if (!uuid(input.course_id)) return reply({ error: 'invalid_course_id' }, 400)

  const courseId = input.course_id
  const { data: enrollment } = await auth.db
    .from('enrollments')
    .select('id')
    .eq('course_id', courseId)
    .eq('student_id', auth.userId)
    .maybeSingle()

  if (!enrollment && auth.role !== 'admin') return reply({ error: 'not_enrolled' }, 403)

  const [{ data: lectures }, { data: progress }, { data: course }, { data: profile }] = await Promise.all([
    auth.db.from('lectures').select('id').eq('course_id', courseId),
    auth.db.from('lecture_progress').select('lecture_id,completed_at').eq('student_id', auth.userId).not('completed_at', 'is', null),
    auth.db.from('courses').select('id,title').eq('id', courseId).maybeSingle(),
    auth.db.from('profiles').select('full_name,email').eq('id', auth.userId).maybeSingle(),
  ])

  if (!course) return reply({ error: 'course_not_found' }, 404)
  const total = (lectures ?? []).length
  const lectureIds = new Set((lectures ?? []).map((l) => l.id))
  const completed = (progress ?? []).filter((p) => lectureIds.has(p.lecture_id)).length

  if (total === 0 || completed < total) {
    return reply({ error: 'course_incomplete', completed, total }, 403)
  }

  let { data: existing } = await auth.db
    .from('course_certificates')
    .select('id,code,course_id,student_id,student_name,course_title,pdf_path,issued_at')
    .eq('course_id', courseId)
    .eq('student_id', auth.userId)
    .maybeSingle()

  if (!existing) {
    const code = generateCertCode()
    const studentName = (profile?.full_name || profile?.email?.split('@')[0] || 'Axiom Student').trim()
    const issuedAt = new Date().toISOString()
    const pdfBytes = await buildCertificatePdf({
      code,
      studentName,
      courseTitle: course.title,
      issuedDate: issuedAt.slice(0, 10),
    })
    const pdfPath = `${auth.userId}/${courseId}/${code}.pdf`
    const { error: uploadError } = await auth.db.storage
      .from('course-certificates')
      .upload(pdfPath, pdfBytes, { contentType: 'application/pdf', upsert: true })
    if (uploadError) return reply({ error: 'certificate_upload_failed' }, 500)

    const { data: inserted, error: insertError } = await auth.db
      .from('course_certificates')
      .insert({
        code,
        course_id: courseId,
        student_id: auth.userId,
        student_name: studentName,
        course_title: course.title,
        pdf_path: pdfPath,
        issued_at: issuedAt,
      })
      .select('id,code,course_id,student_id,student_name,course_title,pdf_path,issued_at')
      .single()

    if (insertError || !inserted) return reply({ error: 'certificate_save_failed' }, 500)
    existing = inserted
  }

  const { data: signed, error: signError } = await auth.db.storage
    .from('course-certificates')
    .createSignedUrl(existing.pdf_path, 900)
  if (signError || !signed) return reply({ error: 'sign_failed' }, 500)

  return reply({
    ok: true,
    certificate: {
      code: existing.code,
      student_name: existing.student_name,
      course_title: existing.course_title,
      issued_at: existing.issued_at,
    },
    url: signed.signedUrl,
    verify_url: `https://axiomacademyeg.com/verify/${existing.code}`,
  })
})
