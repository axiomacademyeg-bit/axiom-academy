-- People answer instead of the AI agent (human desk), and the student–tutor academic support chat.

-- ── Human desk ──
insert into public.assistant_state(key, value, updated_at) values
  ('agent_mode', 'human', now()),
  ('human_desk', '{"open":10,"close":24,"wait_min":10}', now())
on conflict (key) do nothing;

create table if not exists public.inbox_desk (
  channel       text not null default 'whatsapp' check (channel in ('whatsapp','messenger','instagram')),
  ext_id        text not null,
  waiting_since timestamptz,          -- oldest message nobody has answered yet
  alerted_at    timestamptz,
  night_sent_at timestamptz,
  done_at       timestamptz,          -- closed without a reply
  owner_id      uuid references public.profiles(id) on delete set null,
  updated_at    timestamptz not null default now(),
  primary key (channel, ext_id)
);
create index if not exists inbox_desk_waiting on public.inbox_desk(waiting_since) where waiting_since is not null;
alter table public.inbox_desk enable row level security;     -- no policies: the inbox function only
revoke all on public.inbox_desk from anon, authenticated;
grant select, insert, update, delete on public.inbox_desk to service_role;

create table if not exists public.canned_replies (
  id         uuid primary key default gen_random_uuid(),
  title      text not null check (char_length(title) between 1 and 80),
  body       text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);
alter table public.canned_replies enable row level security;
revoke all on public.canned_replies from anon, authenticated;
grant select, insert, update, delete on public.canned_replies to service_role;
insert into public.canned_replies(title, body)
select * from (values
  ('ترحيب', 'أهلاً بيك 👋 قولي بتدرس إيه وفي جامعة إيه، ومحتاج مساعدة في أنهي مادة؟'),
  ('طريقة الحجز', 'تقدر تحجز من هنا في أقل من دقيقة: https://axiomacademyeg.com/dashboard/book' || chr(10) || 'اختار المادة والميعاد وارفع الماتيريال، وهنأكد معاك المدرّس.'),
  ('محتاج الماتيريال', 'ممكن تبعتلي الماتيريال أو اسم الشابتر اللي عايز تركز عليه؟ عشان المدرّس يجهز قبل الحصة.'),
  ('سؤال للمدرّس', 'تقدر تسأل المدرّس في أي وقت بعد أول حصة من هنا: https://axiomacademyeg.com/dashboard/ask'),
  ('مشكلة في الدخول', 'ادخل من اللينك ده: https://axiomacademyeg.com/login' || chr(10) || 'لو لسه فيه مشكلة ابعتلي صورة من الشاشة.'),
  ('بنراجع', 'وصلتني رسالتك، هراجعها وأرد عليك حالاً.')
) v(title, body) where not exists (select 1 from public.canned_replies);

-- ── Academic support chat ──
create table if not exists public.support_threads (
  id              uuid primary key default gen_random_uuid(),
  student_id      uuid not null references public.profiles(id) on delete cascade,
  tutor_id        uuid references public.profiles(id) on delete cascade,   -- null: questions answered by the team
  status          text not null default 'open' check (status in ('open','closed','blocked')),
  granted         boolean not null default false,                          -- opened by an admin (question passed to another tutor)
  waiting_since   timestamptz,                                             -- oldest delivered question without an answer
  reminded_at     timestamptz,
  escalated_at    timestamptz,
  reported_at     timestamptz,
  report_reason   text,
  student_read_at timestamptz,
  tutor_read_at   timestamptz,
  last_at         timestamptz not null default now(),
  created_at      timestamptz not null default now()
);
create unique index if not exists support_threads_pair on public.support_threads(student_id, tutor_id) where tutor_id is not null;
create unique index if not exists support_threads_team on public.support_threads(student_id) where tutor_id is null;
create index if not exists support_threads_tutor on public.support_threads(tutor_id);
create index if not exists support_threads_waiting on public.support_threads(waiting_since) where waiting_since is not null;

create table if not exists public.support_messages (
  id           uuid primary key default gen_random_uuid(),
  thread_id    uuid not null references public.support_threads(id) on delete cascade,
  sender       text not null check (sender in ('student','tutor','admin')),
  sender_id    uuid references public.profiles(id) on delete set null,
  kind         text not null check (kind in ('text','image','file','voice','need_session')),
  body         text check (char_length(body) <= 4000),       -- what the other side reads (contact details removed)
  original     text,                                         -- as written, admin only
  transcript   text,
  path         text,                                         -- storage object in support-chat
  file_name    text,
  mime         text,
  size         bigint,
  status       text not null default 'checking' check (status in ('checking','delivered','held','rejected')),
  reason       text,
  needs_reply  boolean not null default true,
  answer_secs  integer,                                      -- on a tutor's answer: how long the question waited
  notify_wa_id text,                                         -- WhatsApp alert, so a swipe-reply finds its chat
  wa_source_id text unique,                                  -- WhatsApp message it came from
  created_at   timestamptz not null default now(),
  delivered_at timestamptz,
  check (kind <> 'text' or body is not null),
  check (kind not in ('image','file','voice') or path is not null)
);
create index if not exists support_messages_thread on public.support_messages(thread_id, created_at);
create index if not exists support_messages_open on public.support_messages(status, created_at) where status in ('checking','held');
create index if not exists support_messages_notify on public.support_messages(notify_wa_id) where notify_wa_id is not null;

-- Everything goes through the `support` function: it hides names, contact details and held messages.
alter table public.support_threads enable row level security;
alter table public.support_messages enable row level security;
revoke all on public.support_threads, public.support_messages from anon, authenticated;
grant select, insert, update, delete on public.support_threads, public.support_messages to service_role;

/** The chat opens after the first session the student and tutor have actually had, and stays open. */
create or replace function public.support_eligible(p_student uuid, p_tutor uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from sessions s where s.student_id = p_student and s.tutor_id = p_tutor
      and (s.status = 'completed' or (s.status = 'scheduled' and s.schedule_state = 'confirmed'
           and s.admin_approval_status = 'APPROVED' and s.starts_at + make_interval(mins => s.duration) < now())))
$$;
/** Opens the missing chats for one person (student or tutor). */
create or replace function public.support_open_threads(p_user uuid) returns void
language sql security definer set search_path = public as $$
  insert into support_threads(student_id, tutor_id)
  select distinct s.student_id, s.tutor_id from sessions s
   where (s.student_id = p_user or s.tutor_id = p_user) and s.tutor_id is not null and s.student_id <> s.tutor_id
     and support_eligible(s.student_id, s.tutor_id)
  on conflict do nothing
$$;
/** Publishes a checked message once, and moves the "waiting for an answer" clock in the same transaction. */
create or replace function public.support_deliver(p_message uuid, p_body text, p_needs_reply boolean, p_from text[] default array['checking'])
returns jsonb language plpgsql security definer set search_path = public as $$
declare m support_messages; t support_threads; secs integer;
begin
  select * into m from support_messages where id = p_message for update;
  if not found or not (m.status = any(p_from)) then return jsonb_build_object('ok', false); end if;
  select * into t from support_threads where id = m.thread_id for update;
  if m.sender = 'tutor' and t.waiting_since is not null then
    secs := greatest(0, extract(epoch from (m.created_at - t.waiting_since)))::integer;
  end if;
  update support_messages set status = 'delivered', delivered_at = now(), body = p_body, needs_reply = p_needs_reply, answer_secs = secs where id = m.id;
  if m.sender = 'student' then
    update support_threads set last_at = now(),
      waiting_since = case when p_needs_reply then coalesce(waiting_since, now()) else waiting_since end where id = t.id;
  else
    -- A question sent after this answer was written keeps waiting.
    update support_threads set last_at = now(), reminded_at = null, escalated_at = null,
      waiting_since = (select min(delivered_at) from support_messages where thread_id = t.id and sender = 'student'
                        and status = 'delivered' and needs_reply and created_at > m.created_at) where id = t.id;
  end if;
  return jsonb_build_object('ok', true, 'thread_id', t.id);
end $$;
revoke all on function public.support_eligible(uuid, uuid), public.support_open_threads(uuid), public.support_deliver(uuid, text, boolean, text[]) from public, anon, authenticated;
grant execute on function public.support_eligible(uuid, uuid), public.support_open_threads(uuid), public.support_deliver(uuid, text, boolean, text[]) to service_role;

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('support-chat', 'support-chat', false, 20971520, array[
  'image/jpeg','image/png','image/webp','application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'audio/mp4','audio/webm','audio/ogg','audio/mpeg','audio/aac'])
on conflict (id) do nothing;
