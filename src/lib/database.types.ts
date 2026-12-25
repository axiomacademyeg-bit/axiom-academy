// Compatibility aliases for the portal; generated schema is kept separately.
//   npx supabase gen types typescript --linked > src/lib/database.generated.ts
import type { Database as GeneratedDatabase } from './database.generated.ts'

export type AssistantLog = GeneratedDatabase['public']['Tables']['assistant_log']['Row']

export type AppRole = 'student' | 'tutor' | 'admin'
export type AdminRole = 'OWNER' | 'OPS_MANAGER' | 'QA_REVIEWER' | 'FINANCE_ADMIN'
export type LeadStatus = 'new' | 'contacted' | 'trial' | 'paid' | 'lost'
export type SessionStatus = 'requested' | 'scheduled' | 'completed' | 'cancelled' | 'no_show' | 'needs_review'
export type PaymentStatus = 'pending' | 'paid' | 'refunded' | 'failed'
export type AssignmentKind = 'assignment' | 'capstone'
export type AssignmentStatus = 'requested' | 'assigned' | 'in_progress' | 'delivered' | 'cancelled'
export type Moderation = 'clean' | 'redacted' | 'held' | 'approved' | 'blocked'

export type AssignmentServiceType = 'TUTORING_GUIDANCE' | 'FEEDBACK_REVIEW' | 'PROOFREADING' | 'CAPSTONE_MENTORSHIP'
export type AssignmentLifecycleState =
  | 'INTAKE_IN_PROGRESS'
  | 'AWAITING_ADMIN_ASSIGNMENT'
  | 'TUTOR_OFFERED'
  | 'PENDING_TUTOR_PRICE'
  | 'ADMIN_PRICING_REVIEW'
  | 'AWAITING_STUDENT_PAYMENT'
  | 'IN_PROGRESS'
  | 'AWAITING_ADMIN_QA'
  | 'DELIVERED'
  | 'CANCELLED'
export type AssignmentPaymentState =
  | 'UNPAID'
  | 'LINK_SENT'
  | 'PROOF_SUBMITTED'
  | 'PROOF_REJECTED'
  | 'VERIFIED'
  | 'PARTIALLY_REFUNDED'
  | 'REFUNDED'
export type AssignmentPayoutState = 'NOT_ELIGIBLE' | 'PENDING_ELIGIBILITY' | 'AUTHORIZED' | 'PAID_EXTERNALLY'
export type AssignmentExceptionState =
  | 'NONE'
  | 'MANUAL_REVIEW_REQUIRED'
  | 'TUTOR_REASSIGNMENT_REQUIRED'
  | 'REVISION_REQUESTED'
  | 'REVISION_IN_PROGRESS'
  | 'AWAITING_REVISION_QA'
  | 'DISPUTED'
export type AssignmentQaStatus = 'NOT_STARTED' | 'PENDING' | 'APPROVED' | 'REJECTED'
export type AssignmentFileStage =
  | 'INTAKE'
  | 'SANITIZED_DERIVATIVE'
  | 'PAYMENT_PROOF'
  | 'SUBMISSION_DRAFT'
  | 'SUBMISSION_FINAL'
  | 'REVISION_SUBMISSION'
export type AssignmentFileClassification =
  | 'ORIGINAL_PRIVATE'
  | 'PAYMENT_RECEIPT_PRIVATE'
  | 'SANITIZED_PENDING_REVIEW'
  | 'SANITIZED_APPROVED'
  | 'QUARANTINED_UNSAFE'

type Timestamps = { created_at: string; updated_at: string }

// Row = what SELECT returns; Insert = required + optional columns; Update = all optional.
type Table<Row, Required extends keyof Row, Generated extends keyof Row = never> = {
  Row: Row
  Insert: Pick<Row, Required> & Partial<Omit<Row, Required | Generated>>
  Update: Partial<Omit<Row, Generated>>
  Relationships: []
}

export type Profile = Timestamps & {
  id: string
  full_name: string | null
  email: string | null
  phone: string | null
  country: string | null
  university: string | null
  major: string | null
  role: AppRole
  discoverable: boolean
  admin_role?: AdminRole | null
  timezone: string | null
  wa_user_id: string | null
  wa_link_code: string | null
  wa_link_code_at: string | null
  referral_code?: string | null
  referred_by_id?: string | null
  free_session_credits?: number
  trial_used?: boolean
  trial_session_id?: string | null
  last_active_at?: string | null
  signup_source?: 'web' | 'ios' | 'android' | 'whatsapp'
  analytics_opt_out?: boolean
  churn_nudged_at?: string | null
  /** WhatsApp could not deliver to this number (cleared on the next delivered message). */
  whatsapp_failed_at?: string | null
  whatsapp_fail_reason?: string | null
}

export type ExamKind = 'midterm' | 'final' | 'quiz'

export type Exam = Timestamps & {
  id: string
  student_id: string
  subject_id: string
  kind: ExamKind
  title: string | null
  exam_date: string
  reminded_7d_at: string | null
  reminded_3d_at: string | null
  reminded_1d_at: string | null
}

export type Referral = {
  id: string
  referrer_id: string
  referee_id: string
  referee_phone_digits: string | null
  status: 'signed_up' | 'rewarded' | 'rejected'
  rewarded_session_id: string | null
  rewarded_at: string | null
  created_at: string
}

export type MetaCapiEvent = {
  id: string
  event_id: string
  pixel_id: string
  event_name: 'Purchase' | 'Schedule' | 'Lead' | 'CompleteRegistration' | 'SubmitAssignmentRequest'
  action_source: string
  student_id: string | null
  session_id: string | null
  value: number | null
  currency: string | null
  status: 'pending' | 'sent' | 'failed' | 'skipped'
  attempts: number
  response_code: number | null
  error_message: string | null
  payload: Record<string, unknown>
  created_at: string
  sent_at: string | null
}

export type TutorStudent = Timestamps & { id: string; tutor_id: string; student_id: string }
export type SessionTranscript = { id: string; session_id: string; meeting_id: string; source: string; text: string; created_at: string; scanned_at: string | null; scan_error: string | null; scan_attempts: number }
export type TranscriptFlag = { id: string; transcript_id: string; session_id: string; kind: string; severity: string; speaker: string | null; at_second: number | null; quote: string; via: string; reviewed_at: string | null; created_at: string }
export type TutorSettings = { tutor_id: string; trial_unpaid: boolean; updated_at: string }
/** Courses a tutor can cover; the automatic substitute search matches on these. */
export type FeedbackAspect = 'explain' | 'pace' | 'punctual' | 'prepared' | 'interact' | 'tech'
export type SessionRating = {
  session_id: string; student_id: string; stars: number; comment: string | null; source: 'portal' | 'whatsapp' | 'link'; created_at: string; updated_at: string; alerted_at: string | null
  tutor_stars: number | null; good: FeedbackAspect[]; improve: FeedbackAspect[]; again: 'yes' | 'maybe' | 'no' | null; tutor_comment: string | null
  reviewed_at: string | null; reviewed_by: string | null; admin_note: string | null
}
export type SessionFeedbackLink = { token: string; session_id: string; student_id: string; created_at: string; expires_at: string; opened_at: string | null }
export type FeedbackAnswer = Pick<SessionRating, 'stars' | 'comment' | 'tutor_stars' | 'good' | 'improve' | 'again' | 'tutor_comment'>
export type FeedbackFormPayload = { subject: string; tutor: string; student: string; starts_at: string; duration: number; rating: FeedbackAnswer | null }
export type TutorProfile = { tutor_id: string; courses: string[]; accepts_substitutes: boolean; is_test: boolean; updated_at: string }

export type Lead = Timestamps & {
  id: string
  source: string
  name: string
  phone: string | null
  email: string | null
  country: string | null
  subject: string | null
  message: string | null
  status: LeadStatus
  assigned_to: string | null
  notes: string | null
}

export type Subject = Timestamps & {
  id: string
  student_id: string
  title: string
  course_code: string | null
  university: string | null
  level?: 'lost' | 'review' | 'solid' | null
  level_score?: number | null
  exam_window?: 'this_week' | 'two_weeks' | 'this_month' | 'unsure' | null
  exam_window_set_at?: string | null
}

export type FileRow = Timestamps & {
  id: string
  subject_id: string | null
  student_id: string
  original_name: string
  storage_path: string
  mime_type: string
  size: number
  uploaded_at: string
  session_id: string | null
  assignment_id: string | null
  from_tutor: boolean
  folder_id: string | null
}
export type MaterialFolder = Timestamps & { id: string; student_id: string; subject_id: string; parent_id: string | null; name: string; updated_at: string }
export type StudentFriendship = { id: string; requester_id: string; addressee_id: string; status: 'pending' | 'accepted'; created_at: string; responded_at: string | null }
export type StudentBlock = { blocker_id: string; blocked_id: string; created_at: string }
export type FriendReport = { id: string; reporter_id: string; reported_id: string; reason: string; created_at: string; handled_at: string | null; handled_by: string | null }
export type FriendLookup = { student_id: string; at: string }

export type LifecycleState =
  | 'NEW_BOOKING'
  | 'AWAITING_ADMIN_ASSIGNMENT'
  | 'TUTOR_OFFERED'
  | 'SLOT_NEGOTIATING'
  | 'PENDING_ADMIN_APPROVAL'
  | 'CONFIRMED'
  | 'LIVE_IN_PROGRESS'
  | 'COMPLETED'
  | 'OFFER_EXPIRED'
  | 'CANCELLED'
  | 'RESCHEDULED'
  | 'UNAPPROVED'

export type Session = Timestamps & {
  student_notes?: string | null
  recording_drive_id?: string | null
  ref?: number
  ai_brief?: { summary: string; level: string | null; looks_like_assignment: boolean; files: { name: string; category: string; topics: string }[]; photos: string[]; picks: { tutor_id: string; name: string; reason: string }[] } | null
  admin_approval_status?: 'PENDING' | 'APPROVED'
  admin_approved_by?: string | null
  admin_approved_at?: string | null
  admin_approval_revision?: number | null
  lifecycle_state?: LifecycleState
  offer_expires_at?: string | null
  offer_nudge_at?: string | null
  offer_nudge_sent_at?: string | null
  offer_sla_label?: '15m' | '30m' | '2h' | null
  candidate_tutor_ids?: string[] | null
  student_join_url?: string | null
  tutor_join_url?: string | null
  links_dispatched_at?: string | null
  readiness_reminder_sent_at?: string | null
  tutor_joined_at?: string | null
  student_joined_at?: string | null
  watchdog_alerted_at?: string | null
  is_test?: boolean
  payment_state?: 'none' | 'awaiting_price' | 'link_sent' | 'proof_submitted' | 'rejected' | 'paid' | 'pay_later' | 'free' | 'trial'
  payment_due_at?: string | null
  payment_reminder_sent_at?: string | null
  payment_overdue_alerted_at?: string | null
  payment_reject_reason?: string | null
  payment_received_amount?: number | null
  preferred_tutor_id?: string | null
  payment_proof_drive_id?: string | null
  student_count?: number
  is_group?: boolean
  group_size?: number | null
  invite_code?: string | null
  is_trial?: boolean
  trial_started_at?: string | null
  trial_minutes?: number
  trial_prompt_sent_at?: string | null
  trial_student_choice?: 'continue' | 'stop' | null
  trial_choice_at?: string | null
  trial_admin_alerted_at?: string | null
  trial_continue_paused_at?: string | null
  trial_unpaid_alerted_at?: string | null
  owed_hours?: number | null
  free_reason?: string | null
  payment_amount?: number | null
  payment_currency?: string | null
  payment_url?: string | null
  payment_link_sent_at?: string | null
  payment_proof_at?: string | null
  paid_at?: string | null
  schedule_state: 'confirmed' | 'awaiting_tutor' | 'negotiating' | 'applying' | 'needs_admin' | 'awaiting_admin'
  id: string
  student_id: string
  tutor_id: string | null
  subject_id: string | null
  starts_at: string
  duration: number
  status: SessionStatus
  zoom_link: string | null
  zoom_meeting_id: string | null
  zoom_passcode?: string | null
  attended_seconds?: number | null
  replacement_links?: number
  tutor_zoom_link?: string | null
  review_reason?: string | null
  review_choice?: 'makeup' | 'finished' | 'cancelled' | null
  makeup_flag?: boolean
  finished_at?: string | null
  recording_ready_at: string | null
  study_summary?: { summary: string; topics: string[] } | null
  recording_reminder_sent_at: string | null
  reminder_sent_at: string | null
  notes_requested_at: string | null
  notes_received_at: string | null
  notes_emailed_at: string | null
  recording_url: string | null
  notes: string | null
  request_note: string | null
  student_timezone: string | null
}

export type SessionAuditLog = {
  id: number
  session_id: string
  event: string
  from_state: string | null
  to_state: string | null
  actor_id: string | null
  revision: number | null
  zoom_meeting_id: string | null
  zoom_status: string | null
  detail: Record<string, unknown>
  created_at: string
}

export type Payment = Timestamps & {
  session_id?: string | null
  id: string
  student_id: string
  package: string
  amount: number
  currency: string
  status: PaymentStatus
  paid_at: string | null
}

export type FollowUp = Timestamps & {
  id: string
  lead_id: string | null
  student_id: string | null
  due_at: string
  note: string
  done: boolean
}

export type StaffInvite = Timestamps & {
  id: string
  email: string
  role: AppRole
  admin_role?: AdminRole | null
  invited_by: string | null
  accepted_at: string | null
}

export type Assignment = {
  id: string
  ref: number
  a_code?: string
  student_id: string
  tutor_id: string | null
  assigned_admin_id?: string | null
  subject_id: string | null
  kind: AssignmentKind
  service_type?: AssignmentServiceType
  version?: number
  lifecycle_state?: AssignmentLifecycleState
  payment_collection_state?: AssignmentPaymentState
  tutor_payout_state?: AssignmentPayoutState
  exception_state?: AssignmentExceptionState
  student_deadline?: string | null
  tutor_deadline?: string | null
  buffer_hours_snapshot?: number
  deadline_version?: number
  offer_expires_at?: string | null
  candidate_tutor_ids?: string[]
  currency?: string
  quote_version?: number
  tutor_price_proposed?: number | null
  tutor_price_confirmed_at?: string | null
  tutor_cost_agreed?: number | null
  student_price_final?: number | null
  ziina_payment_url?: string | null
  student_notes?: string | null
  ai_sanitized_brief?: string | null
  ai_qa_report?: DeliveryReport | null
  qa_status?: AssignmentQaStatus
  first_pass_qa_approved?: boolean | null
  admin_handling_seconds?: number
  title: string
  details: string | null
  due_at: string | null
  status: AssignmentStatus
  tutor_wa_message_id: string | null
  drive_folder_id: string | null
  delivered_at: string | null
  ai_summary: string | null
  ai_facts: AiFacts | null
  sent_to_tutor_at: string | null
  tutor_checkin_at: string | null
  admin_due_alert_at: string | null
  tutor_silence_alert_at: string | null
  created_at: string
  updated_at: string
}

export type AssignmentFile = {
  id: string
  assignment_id: string
  version_number: number
  uploaded_by_role: string
  uploaded_by_id: string | null
  file_stage: AssignmentFileStage
  classification: AssignmentFileClassification
  storage_key: string
  sha256_hash: string
  safe_file_name: string
  original_file_name: string | null
  mime_type: string
  size_bytes: number
  pii_scan_report: {
    has_pii?: boolean
    flags?: string[]
    prompt_injection_detected?: boolean
    scanned_at?: string
  } | null
  approved_by_admin_id: string | null
  approved_at: string | null
  revoked_tutor_ids?: string[]
  created_at: string
}

export type AssignmentPaymentProof = {
  id: string
  assignment_id: string
  file_id: string
  sha256_hash: string
  submitted_by_student_id: string | null
  quote_version: number
  expected_amount: number
  currency: string
  ziina_reference: string | null
  ocr_report: Record<string, unknown> | null
  duplicate_of_proof_id: string | null
  status: 'PENDING_REVIEW' | 'VERIFIED' | 'REJECTED'
  verified_by_admin_id: string | null
  verified_at: string | null
  rejection_reason: string | null
  admin_notes: string | null
  created_at: string
}

export type TutorPayout = {
  id: string
  assignment_id: string
  tutor_id: string
  amount: number
  currency: string
  status: 'PENDING_ELIGIBILITY' | 'AUTHORIZED' | 'PAID_EXTERNALLY'
  authorized_by: string | null
  authorized_at: string | null
  paid_at: string | null
  external_transfer_reference: string | null
  created_at: string
  updated_at: string
}

export type AssignmentFinancialEvent = {
  id: string
  assignment_id: string
  event_type: string
  actor_id: string | null
  actor_role: string
  amount: number | null
  currency: string | null
  quote_version: number | null
  reference: string | null
  payload: Record<string, unknown>
  created_at: string
}

export type AssignmentAlert = {
  id: string
  assignment_id: string
  severity: 'CRITICAL' | 'HIGH' | 'INFO'
  alert_type: string
  dedup_key: string
  status: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED' | 'ESCALATED'
  assigned_to_admin_id: string | null
  acknowledged_by: string | null
  acknowledged_at: string | null
  escalate_at: string | null
  payload: Record<string, unknown>
  created_at: string
}

export type AssignmentAuditLog = {
  id: number
  assignment_id: string
  event: string
  from_state: string | null
  to_state: string | null
  actor_id: string | null
  actor_role: string | null
  version: number | null
  idempotency_key: string | null
  detail: Record<string, unknown>
  created_at: string
}

export type AiFacts = { due: string | null; word_count: string | null; referencing: string | null; requirements: string[]; missing: string[] }
export type DeliveryReport = { meets_brief: 'yes' | 'partly' | 'no'; word_count_estimate: string | null; referencing_ok: boolean | null; contact_details: boolean; issues: string[]; summary: string }

/** One relayed message. body is what the other side received (contact details removed). */
export type AssignmentMessage = {
  id: string
  assignment_id: string
  sender: 'tutor' | 'student' | 'team'
  to_party: 'tutor' | 'student'
  body: string | null
  file_id: string | null
  file_name: string | null
  moderation: Moderation
  delivered: boolean
  wa_message_id: string | null
  out_wa_message_id: string | null
  auto_answered: boolean
  reminded_at: string | null
  created_at: string
}

/** Admin only: the original text and why it was changed or held. */
export type MessageReview = {
  message_id: string
  original: string | null
  reason: string | null
  drive_id: string | null
  mime_type: string | null
  size: number | null
  reviewed_at: string | null
  ai_report: DeliveryReport | null
  created_at: string
}

/** An existing file reused on another booking (files.session_id is the booking it was uploaded with). */
export type SessionFile = { session_id: string; file_id: string; created_at: string }
export type SessionParticipant = {
  session_id: string; student_id: string; joined_at: string
  pay_state: 'none' | 'awaiting' | 'proof_submitted' | 'paid' | 'rejected' | 'waived' | 'pay_later'; pay_amount: number | null; pay_price_at: string | null
  pay_proof_path: string | null; pay_proof_at: string | null; pay_reject_reason: string | null; paid_at: string | null; pay_verified_by: string | null
}

export type ShareLink = Timestamps & {
  token: string
  session_id: string
  tutor_id: string | null
  payload: SharePayload
  expires_at: string
  created_by: string | null
}

/** What a tutor sees on /share/<token>. File URLs are pre-signed by the admin's browser. */
export type SharePayload = {
  subject: string
  course_code: string | null
  student: string
  starts_at: string
  duration: number
  student_timezone: string | null
  note: string | null
  zoom_link: string | null
  files: { name: string; size: number; url: string }[]
}

export type AssistantRule = GeneratedDatabase['public']['Tables']['assistant_rules']['Row']

type Gen = 'created_at' | 'updated_at'

export type CourseCategory = { id: string; name_ar: string; name_en: string; slug: string; position: number; created_at: string }
export type Course = { id: string; slug: string; title: string; subtitle: string; description: string; language: 'ar' | 'en'; level: 'beginner' | 'intermediate' | 'advanced' | 'all'; category_id: string | null; instructor_id: string; instructor_display_name: string; featured: boolean; price_egp: number; compare_at_price_egp: number | null; launch_price_egp?: number | null; launch_price_starts_at?: string | null; launch_price_ends_at?: string | null; cover_path: string | null; og_cover_path?: string | null; trailer_lecture_id: string | null; status: 'draft' | 'in_review' | 'published' | 'archived'; rejection_note: string | null; learning_points: string[]; requirements: string[]; rating_avg: number; rating_count: number; students_count: number; instructor_share_percent: number | null; created_at: string; updated_at: string; published_at: string | null }
export type CourseSection = { id: string; course_id: string; title: string; position: number; created_at: string }
export type Lecture = { id: string; section_id: string; course_id: string; title: string; type: 'video' | 'pdf' | 'text'; position: number; duration_seconds: number; video_key: string | null; file_path: string | null; body: string | null; is_preview: boolean; created_at: string; updated_at: string }
export type Coupon = { id: string; code: string; percent_off: number | null; amount_off: number | null; max_uses: number | null; uses: number; course_id: string | null; expires_at: string | null; active: boolean; created_at: string }
export type CourseOrder = { id: string; student_id: string; course_id: string; amount_egp: number; coupon_id: string | null; referral_tutor_id?: string | null; referral_code?: string | null; status: 'pending' | 'awaiting_receipt' | 'paid' | 'rejected' | 'refunded' | 'cancelled'; payment_method: 'vodafone_cash' | 'instapay' | null; receipt_path: string | null; admin_note: string | null; created_at: string; paid_at: string | null; reviewed_by: string | null }
export type CourseEvent = { id: number; course_id: string; user_id: string | null; session_key: string | null; event_name: 'course_view' | 'preview_play' | 'checkout_start' | 'receipt_uploaded' | 'purchase_paid'; meta: Record<string, unknown>; created_at: string }
export type CourseReview = { id: string; course_id: string; student_id?: string; student_first_name: string; rating: number; comment: string | null; hidden?: boolean; reported?: boolean; report_reason?: string | null; created_at: string; updated_at?: string }
export type CourseCertificate = { id: string; code: string; course_id: string; student_id: string; student_name: string; course_title: string; pdf_path: string; issued_at: string }
export type CourseQuestion = { id: string; course_id: string; lecture_id: string | null; author_id: string; author_name: string; body: string; hidden: boolean; created_at: string }
export type CourseAnswer = { id: string; question_id: string; author_id: string; author_role: 'student' | 'tutor' | 'admin'; author_name: string; body: string; hidden: boolean; created_at: string }
export type CoursePayout = { id: string; instructor_id: string; amount_egp: number; reference: string | null; notes: string | null; recorded_by: string; paid_at: string; created_at: string }
export type CourseEarning = { id: string; order_id: string; course_id: string; instructor_id: string; gross_egp: number; share_percent: number; net_egp: number; status: 'pending' | 'paid' | 'reversed'; payout_id: string | null; created_at: string; updated_at: string }
export type Enrollment = { id: string; student_id: string; course_id: string; source: 'purchase' | 'admin' | 'coupon' | 'free'; order_id: string | null; created_at: string }
export type LectureProgress = { student_id: string; lecture_id: string; seconds_watched: number; position_seconds: number; completed_at: string | null; updated_at: string }
export type CourseAuditLog = { id: number; course_id: string | null; order_id: string | null; actor_id: string | null; event: string; detail: Record<string, unknown>; created_at: string }

export type Database = {
  public: {
    Tables: {
      course_categories: Table<CourseCategory, 'name_ar' | 'name_en' | 'slug', 'id' | 'created_at'>
      courses: Table<Course, 'slug' | 'title' | 'instructor_id', 'id' | Gen>
      course_sections: Table<CourseSection, 'course_id' | 'title', 'id' | 'created_at'>
      lectures: Table<Lecture, 'section_id' | 'course_id' | 'title' | 'type', 'id' | Gen>
      coupons: Table<Coupon, 'code', 'id' | 'created_at'>
      course_orders: Table<CourseOrder, 'student_id' | 'course_id' | 'amount_egp', 'id' | 'created_at'>
      enrollments: Table<Enrollment, 'student_id' | 'course_id' | 'source', 'id' | 'created_at'>
      lecture_progress: Table<LectureProgress, 'student_id' | 'lecture_id'>
      course_audit_logs: Table<CourseAuditLog, 'event', 'id' | 'created_at'>
      course_events: Table<CourseEvent, 'course_id' | 'event_name', 'id' | 'created_at'>
      course_reviews: Table<CourseReview, 'course_id' | 'rating', 'id' | 'created_at' | 'updated_at'>
      course_certificates: Table<CourseCertificate, 'code' | 'course_id' | 'student_id' | 'student_name' | 'course_title' | 'pdf_path', 'id' | 'issued_at'>
      course_questions: Table<CourseQuestion, 'course_id' | 'author_id' | 'author_name' | 'body', 'id' | 'created_at'>
      course_answers: Table<CourseAnswer, 'question_id' | 'author_id' | 'author_role' | 'author_name' | 'body', 'id' | 'created_at'>
      course_payouts: Table<CoursePayout, 'instructor_id' | 'amount_egp' | 'recorded_by', 'id' | 'created_at'>
      course_earnings: Table<CourseEarning, 'order_id' | 'course_id' | 'instructor_id' | 'gross_egp' | 'share_percent' | 'net_egp', 'id' | 'created_at' | 'updated_at'>
      tutor_memory: GeneratedDatabase['public']['Tables']['tutor_memory']
      icp_prospects: GeneratedDatabase['public']['Tables']['icp_prospects']
      icp_outreach_queue: GeneratedDatabase['public']['Tables']['icp_outreach_queue']
      assistant_log: GeneratedDatabase['public']['Tables']['assistant_log']
      chat_modes: GeneratedDatabase['public']['Tables']['chat_modes']
      session_incidents: GeneratedDatabase['public']['Tables']['session_incidents']
      session_meetings: GeneratedDatabase['public']['Tables']['session_meetings']
      academy_threads: GeneratedDatabase['public']['Tables']['academy_threads']
      assistant_state: GeneratedDatabase['public']['Tables']['assistant_state']
      wa_message_status: GeneratedDatabase['public']['Tables']['wa_message_status']
      profiles: Table<Profile, 'id', Gen>
      tutors: Table<TutorSettings, 'tutor_id', 'updated_at'>
      tutor_profile: Table<TutorProfile, 'tutor_id'>
      session_ratings: Table<SessionRating, 'session_id' | 'student_id' | 'stars', 'created_at' | 'updated_at'>
      session_feedback_links: Table<SessionFeedbackLink, 'session_id' | 'student_id', 'token' | 'created_at'>
      session_transcripts: Table<SessionTranscript, 'session_id' | 'meeting_id' | 'text', 'id' | 'created_at'>
      transcript_flags: Table<TranscriptFlag, 'transcript_id' | 'session_id' | 'kind' | 'quote', 'id' | 'created_at'>
      tutor_students: Table<TutorStudent, 'tutor_id' | 'student_id', Gen>
      leads: Table<Lead, 'name', Gen>
      subjects: Table<Subject, 'student_id' | 'title', Gen>
      files: Table<FileRow, 'student_id' | 'original_name' | 'storage_path' | 'mime_type' | 'size', Gen>
      sessions: Table<Session, 'student_id' | 'starts_at', Gen>
      payments: Table<Payment, 'student_id' | 'package' | 'amount', Gen>
      follow_ups: Table<FollowUp, 'due_at' | 'note', Gen>
      staff_invites: Table<StaffInvite, 'email' | 'role', Gen>
      share_links: Table<ShareLink, 'session_id' | 'payload', Gen>
      session_files: Table<SessionFile, 'session_id' | 'file_id', 'created_at'>
      material_folders: Table<MaterialFolder, 'student_id' | 'subject_id' | 'name', 'id' | 'created_at'>
      student_friendships: Table<StudentFriendship, 'requester_id' | 'addressee_id' | 'status', 'id' | 'created_at'>
      student_blocks: Table<StudentBlock, 'blocker_id' | 'blocked_id', 'created_at'>
      friend_reports: Table<FriendReport, 'reporter_id' | 'reported_id' | 'reason', 'id' | 'created_at'>
      friend_lookups: Table<FriendLookup, 'student_id', 'at'>
      session_participants: Table<SessionParticipant, 'session_id' | 'student_id', 'joined_at' | 'pay_state' | 'pay_amount' | 'pay_price_at' | 'pay_proof_path' | 'pay_proof_at' | 'pay_reject_reason' | 'paid_at' | 'pay_verified_by'>
      session_audit_logs: Table<SessionAuditLog, 'session_id' | 'event', 'id' | 'created_at'>
      assignments: Table<Assignment, 'student_id' | 'title', 'id' | 'ref' | 'created_at' | 'updated_at'>
      assignment_files: Table<AssignmentFile, 'assignment_id' | 'file_stage' | 'classification' | 'storage_key' | 'sha256_hash' | 'safe_file_name', 'id' | 'created_at'>
      assignment_payment_proofs: Table<AssignmentPaymentProof, 'assignment_id' | 'file_id' | 'sha256_hash' | 'expected_amount', 'id' | 'created_at'>
      tutor_payouts: Table<TutorPayout, 'assignment_id' | 'tutor_id' | 'amount', 'id' | 'created_at' | 'updated_at'>
      assignment_financial_events: Table<AssignmentFinancialEvent, 'assignment_id' | 'event_type' | 'actor_role', 'id' | 'created_at'>
      assignment_alerts: Table<AssignmentAlert, 'assignment_id' | 'severity' | 'alert_type' | 'dedup_key', 'id' | 'created_at'>
      assignment_audit_logs: Table<AssignmentAuditLog, 'assignment_id' | 'event', 'id' | 'created_at'>
      assignment_messages: Table<AssignmentMessage, 'assignment_id' | 'sender' | 'to_party', 'id' | 'created_at'>
      message_reviews: Table<MessageReview, 'message_id', 'created_at'>
      assistant_rules: GeneratedDatabase['public']['Tables']['assistant_rules']
      whatsapp_ad_clicks: GeneratedDatabase['public']['Tables']['whatsapp_ad_clicks']
      session_ad_attribution: GeneratedDatabase['public']['Tables']['session_ad_attribution']
      whatsapp_conversion_settings: GeneratedDatabase['public']['Tables']['whatsapp_conversion_settings']
      whatsapp_conversion_suppressions: GeneratedDatabase['public']['Tables']['whatsapp_conversion_suppressions']
      whatsapp_first_paid: GeneratedDatabase['public']['Tables']['whatsapp_first_paid']
      whatsapp_purchase_outbox: GeneratedDatabase['public']['Tables']['whatsapp_purchase_outbox']
      exams: Table<Exam, 'student_id' | 'subject_id' | 'kind' | 'exam_date', 'id' | Gen>
      referrals: Table<Referral, 'referrer_id' | 'referee_id', 'id' | 'created_at'>
      meta_capi_events: Table<MetaCapiEvent, 'event_id' | 'event_name', 'id' | 'created_at'>
    }
    Views: Record<string, never>
    Functions: {
      find_student: { Args: { p_query: string }; Returns: { student_id: string; first_name: string; university: string | null; relation: string }[] }
      send_friend_request: { Args: { p_student: string }; Returns: string }
      respond_friend_request: { Args: { p_request: string; p_accept: boolean }; Returns: undefined }
      cancel_friend_request: { Args: { p_request: string }; Returns: undefined }
      remove_friend: { Args: { p_student: string }; Returns: undefined }
      block_student: { Args: { p_student: string }; Returns: undefined }
      unblock_student: { Args: { p_student: string }; Returns: undefined }
      list_blocked: { Args: Record<string, never>; Returns: { student_id: string; first_name: string }[] }
      report_student: { Args: { p_student: string; p_reason: string }; Returns: undefined }
      set_discoverable: { Args: { p_on: boolean }; Returns: undefined }
      list_friends: { Args: Record<string, never>; Returns: { friendship_id: string; student_id: string; first_name: string; university: string | null; since: string }[] }
      list_friend_requests: { Args: Record<string, never>; Returns: { request_id: string; direction: string; student_id: string; first_name: string; university: string | null; created_at: string }[] }
      my_friend_settings: { Args: Record<string, never>; Returns: { discoverable: boolean }[] }
      claim_crm_assistant_approval: GeneratedDatabase['public']['Functions']['claim_crm_assistant_approval']
      current_role_name: { Args: Record<string, never>; Returns: AppRole | null }
      is_admin: { Args: Record<string, never>; Returns: boolean }
      shared_session: { Args: { p_token: string }; Returns: (SharePayload & { expires_at: string }) | null }
      feedback_form: { Args: { p_token: string }; Returns: FeedbackFormPayload | null }
      feedback_submit: { Args: { p_token: string; p_stars: number; p_tutor_stars: number | null; p_good: string[]; p_improve: string[]; p_again: string | null; p_comment: string | null; p_tutor_comment: string | null }; Returns: boolean }
      feedback_review: { Args: { p_session: string; p_student: string; p_note: string | null; p_done: boolean }; Returns: undefined }
      delete_my_account: { Args: Record<string, never>; Returns: undefined }
      set_session_student_notes: { Args: { p_session: string; p_notes: string }; Returns: undefined }
      move_material_files: { Args: { p_files: string[]; p_folder: string | null }; Returns: number }
      register_push_token: { Args: { p_token: string; p_platform: string; p_lang?: string }; Returns: undefined }
      unregister_push_token: { Args: { p_token: string }; Returns: undefined }
      claim_referral_code: { Args: { p_code: string }; Returns: { ok?: boolean; error?: string; already_linked?: boolean; referrer_id?: string } }
      admin_growth_intelligence: { Args: Record<string, never>; Returns: Record<string, unknown> }
      public_course_banner: { Args: Record<string, never>; Returns: { active?: boolean; text_en?: string; text_ar?: string; href?: string } | null }
      public_course_refund_policy: { Args: Record<string, never>; Returns: { en?: string; ar?: string } | null }
      merge_request_note: { Args: { p_session: string; p_note: string }; Returns: null }
      verify_course_certificate: { Args: { p_code: string }; Returns: { valid: boolean; code?: string; student_name?: string; course_title?: string; issued_at?: string } }
    }
    Enums: {
      app_role: AppRole
      lead_status: LeadStatus
      session_status: SessionStatus
      payment_status: PaymentStatus
      assignment_kind: AssignmentKind
      assignment_status: AssignmentStatus
    }
    CompositeTypes: Record<string, never>
  }
}
