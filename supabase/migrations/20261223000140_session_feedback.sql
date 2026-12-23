-- Session feedback survey (extends scenario 45's class stars, migration 133).
-- After a class the student rates the class AND the tutor: tutor stars, six aspects marked good / needs work,
-- "would you book this tutor again", and a comment on each. Only admins read it (tutors never see it).
-- The WhatsApp ask carries a login-free link /rate/<token> (session_feedback_links, 14 days) served by two
-- security-definer RPCs; the portal keeps writing through RLS. Admins mark an answer handled with a note.

alter table public.session_ratings
  add column if not exists tutor_stars   smallint check (tutor_stars between 1 and 5),
  add column if not exists good          text[] not null default '{}',
  add column if not exists improve       text[] not null default '{}',
  add column if not exists again         text check (again in ('yes', 'maybe', 'no')),
  add column if not exists tutor_comment text check (char_length(tutor_comment) <= 1000),
  add column if not exists reviewed_at   timestamptz,
  add column if not exists reviewed_by   uuid references public.profiles(id) on delete set null,
  add column if not exists admin_note    text check (char_length(admin_note) <= 1000);

alter table public.session_ratings drop constraint if exists session_ratings_aspects;
alter table public.session_ratings add constraint session_ratings_aspects check (
  good <@ array['explain', 'pace', 'punctual', 'prepared', 'interact', 'tech']::text[]
  and improve <@ array['explain', 'pace', 'punctual', 'prepared', 'interact', 'tech']::text[]
  and not (good && improve));
alter table public.session_ratings drop constraint if exists session_ratings_source_check;
alter table public.session_ratings add constraint session_ratings_source_check check (source in ('portal', 'whatsapp', 'link'));

-- "Needs attention" = class or tutor at 2 stars or less, or the student would not book the tutor again.
drop index if exists public.session_ratings_low;
create index if not exists session_ratings_attention on public.session_ratings (updated_at)
  where (stars <= 2 or tutor_stars <= 2 or again = 'no') and alerted_at is null;

-- Any change to what the student said re-opens the admin alert and the "handled" mark.
create or replace function public.session_rating_touch() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  if tg_op = 'UPDATE' and (new.stars, new.comment, new.tutor_stars, new.tutor_comment, new.again, new.good, new.improve)
     is distinct from (old.stars, old.comment, old.tutor_stars, old.tutor_comment, old.again, old.good, old.improve) then
    new.alerted_at := null;
    new.reviewed_at := null;
    new.reviewed_by := null;
  end if;
  return new;
end $$;

grant insert (session_id, student_id, stars, comment, tutor_stars, good, improve, again, tutor_comment) on public.session_ratings to authenticated;
grant update (stars, comment, tutor_stars, good, improve, again, tutor_comment) on public.session_ratings to authenticated;

-- One login-free survey link per student per class, created when the ask goes out.
create table if not exists public.session_feedback_links (
  token      uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '14 days',
  opened_at  timestamptz,
  unique (session_id, student_id)
);
alter table public.session_feedback_links enable row level security;
drop policy if exists session_feedback_links_admin on public.session_feedback_links;
create policy session_feedback_links_admin on public.session_feedback_links for select using (public.is_admin());
revoke all on public.session_feedback_links from anon, authenticated;
grant select on public.session_feedback_links to authenticated;

-- The survey page: class facts + any answer already given. Null when the link is unknown or expired.
create or replace function public.feedback_form(p_token uuid) returns json
language plpgsql security definer set search_path = public as $$
declare l public.session_feedback_links; out json;
begin
  select * into l from public.session_feedback_links where token = p_token and expires_at > now();
  if not found then return null; end if;
  select json_build_object(
    'subject', coalesce(sub.title, ''),
    'tutor', split_part(btrim(coalesce(t.full_name, '')), ' ', 1),
    'student', split_part(btrim(coalesce(st.full_name, '')), ' ', 1),
    'starts_at', s.starts_at, 'duration', s.duration,
    'rating', (select json_build_object('stars', r.stars, 'comment', r.comment, 'tutor_stars', r.tutor_stars, 'good', r.good,
                 'improve', r.improve, 'again', r.again, 'tutor_comment', r.tutor_comment)
               from public.session_ratings r where r.session_id = l.session_id and r.student_id = l.student_id))
    into out
    from public.sessions s
    left join public.subjects sub on sub.id = s.subject_id
    left join public.profiles t on t.id = s.tutor_id
    left join public.profiles st on st.id = l.student_id
   where s.id = l.session_id and s.status = 'completed';
  if out is not null then update public.session_feedback_links set opened_at = coalesce(opened_at, now()) where token = p_token; end if;
  return out;
end $$;

-- Save (or change) the answer behind a link. Values are checked by the table's constraints.
create or replace function public.feedback_submit(p_token uuid, p_stars int, p_tutor_stars int, p_good text[], p_improve text[],
  p_again text, p_comment text, p_tutor_comment text) returns boolean
language plpgsql security definer set search_path = public as $$
declare l public.session_feedback_links;
begin
  select * into l from public.session_feedback_links where token = p_token and expires_at > now();
  if not found or not exists (select 1 from public.sessions where id = l.session_id and status = 'completed') then return false; end if;
  insert into public.session_ratings (session_id, student_id, stars, tutor_stars, good, improve, again, comment, tutor_comment, source)
  values (l.session_id, l.student_id, p_stars, p_tutor_stars, coalesce(p_good, '{}'), coalesce(p_improve, '{}'), nullif(p_again, ''),
          nullif(btrim(p_comment), ''), nullif(btrim(p_tutor_comment), ''), 'link')
  on conflict (session_id, student_id) do update set
    stars = excluded.stars, tutor_stars = excluded.tutor_stars, good = excluded.good, improve = excluded.improve,
    again = excluded.again, comment = excluded.comment, tutor_comment = excluded.tutor_comment, source = excluded.source;
  return true;
end $$;

-- Admin: mark an answer handled (with an optional note), or re-open it.
create or replace function public.feedback_review(p_session uuid, p_student uuid, p_note text, p_done boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.session_ratings
     set admin_note = nullif(btrim(coalesce(p_note, '')), ''),
         reviewed_at = case when p_done then now() end,
         reviewed_by = case when p_done then auth.uid() end
   where session_id = p_session and student_id = p_student;
end $$;

revoke all on function public.feedback_form(uuid) from public;
revoke all on function public.feedback_submit(uuid, int, int, text[], text[], text, text, text) from public;
revoke all on function public.feedback_review(uuid, uuid, text, boolean) from public;
grant execute on function public.feedback_form(uuid) to anon, authenticated;
grant execute on function public.feedback_submit(uuid, int, int, text[], text[], text, text, text) to anon, authenticated;
grant execute on function public.feedback_review(uuid, uuid, text, boolean) to authenticated;
