-- Migration 69: Assistant learned rules & per-contact memory (2026-11-08)
-- Allows the admin to teach the assistant (brain.ts) from real chat mistakes and store per-contact instructions.

create table if not exists public.assistant_rules (
  id uuid primary key default gen_random_uuid(),
  scope text not null default 'global' check (scope in ('global', 'student', 'tutor', 'contact')),
  contact_number text null,
  rule text not null,
  wrong_example text null,
  right_example text null,
  source text not null default 'admin',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_assistant_rules_active_scope on public.assistant_rules (active, scope);
create index if not exists idx_assistant_rules_contact on public.assistant_rules (contact_number) where contact_number is not null;

alter table public.assistant_rules enable row level security;

drop policy if exists "assistant_rules_admin" on public.assistant_rules;
create policy "assistant_rules_admin" on public.assistant_rules
  for all using (public.is_admin()) with check (public.is_admin());

-- Seed golden rules learned from real production WhatsApp chats
insert into public.assistant_rules (scope, rule, wrong_example, right_example, source) values
  ('student',
   'Never show "(UTC)" to a student. Always state session times and assignment deadlines in the student''s own timezone (from their session, profile, or country code hint).',
   'موعد التسليم المتوقع لطلب A-1013 هو يوم 10 نوفمبر الساعة 8:55 مساءً (UTC).',
   'إن شاء الله التسليم في موعدك المتفق عليه يوم 10 نوفمبر قبل الساعة 11:55 بالليل بتوقيتك 👌',
   'chat_audit'),
  ('student',
   'When a student replies with a number (e.g. "180") after a quote was sent or after we asked what price suits them, that number is their counter-offer. Call ask_admin with their counter-offer and tell them you will check with the team — never say that their own number is unsuitable for them.',
   'وصلني إن 180 مو مناسب لك لطلب A-1013.',
   'تمام، وصلني إن 180 درهم يناسبك لطلب A-1013، هراجع السعر ده وأرجعلك هنا حالاً.',
   'chat_audit'),
  ('student',
   'An open assignment never blocks booking a live session or making another request. Never say "I do not have permission to book sessions". Collect the subject and preferred time naturally and call create_request.',
   'عذراً يا احمد، ما عندي صلاحية أحجز سيشن أو أرتب مواعيد من هنا.',
   'أبشر يا أحمد، تبي تحجز سيشن لأي مادة؟ وشنو اليوم والساعة اللي تناسبك؟',
   'chat_audit'),
  ('student',
   'When a student sends an image or PDF right after we asked them to send the assignment file or course material, call save_file_for_request immediately instead of asking whether the file is for a course or session.',
   'الملف ده متعلق بمادة أو سيشن أو أسايمنت؟ لو آه، ابعته مع اسم المادة.',
   'وصلني الملف وحفظته عندي ✅ تحب التسليم يكون يوم إيه والساعة كام؟',
   'chat_audit'),
  ('student',
   'When a student sends their email address in chat, save it to their profile with update_student_email and acknowledge it briefly.',
   'تسلم يا أحمد، سجلت الإيميل عندي (without saving it to the database).',
   'Calls update_student_email first, then replies: تمام يا أحمد، حفظت إيميلك عشان توصلك عليه التذكيرات وتفاصيل الحصة.',
   'chat_audit'),
  ('tutor',
   'When a tutor asks a question ("ليه؟", "ايه الاخبار", "ابعت اللينك") while an offer or price is pending, answer their actual question warmly first instead of repeating a rigid stock prompt.',
   'من فضلك اكتب المبلغ بالجنيه المصري، مثال: 500',
   'لسه بنراجع التفاصيل مع الطالب يا دكتور، أول ما يتأكد هبلغك على طول. لو حابب تعدل التكلفة اكتب الرقم بالجنيه.',
   'chat_audit'),
  ('tutor',
   'Zoom links for confirmed sessions go out automatically 5 minutes before the session starts. If a tutor asks for the link earlier, reassure them that the session is confirmed and the link arrives 5 minutes before start time.',
   'إن شاء الله يا صلاح، هبعتلك اللينك بعد ما أتأكد من التفاصيل مع أحمد.',
   'الحصة متأكدة في ميعادها يا دكتور صلاح، ولينك الزوم هيوصلك هنا تلقائي قبل الحصة بـ 5 دقايق بالظبط.',
   'chat_audit'),
  ('global',
   'Keep replies to ONE short conversational message (1-3 lines, at most one question). Never spam multiple messages in a row, and ignore standalone stickers or thumbs-up reactions at the end of a conversation.',
   'Sending 3 separate messages in 9 seconds (greeting + app link + long form).',
   'أبشر يا أحمد، قولي اسم المادة واليوم والساعة اللي تناسبك وأنا أرتبهالك من هنا.',
   'chat_audit');

-- Clean up the held messages on A-1013 that were actually S-1016 session payment receipts / non-relay media on 2026-11-08
update public.assignment_messages
set moderation = 'blocked'
where moderation = 'held'
  and created_at >= '2026-11-08T11:00:00Z'
  and assignment_id in (select id from public.assignments where ref = 13);

update public.message_reviews
set reviewed_at = now()
where reviewed_at is null
  and message_id in (
    select id from public.assignment_messages
    where moderation = 'blocked' and assignment_id in (select id from public.assignments where ref = 13)
  );
