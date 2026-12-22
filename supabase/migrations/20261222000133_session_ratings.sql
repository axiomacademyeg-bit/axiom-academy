-- Scenario 45: the student rates a class after it ends (1–5 stars, optional comment).
-- Asked on WhatsApp ~20 min after the class finishes (session-reminders → ratingAsks), or from My Sessions.
-- A rating of 2 stars or less reaches the admin (ratingAlerts); a later change to stars or comment re-alerts.

alter table public.sessions add column if not exists rating_asked_at timestamptz;

create table if not exists public.session_ratings (
  session_id uuid not null references public.sessions(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  stars      smallint not null check (stars between 1 and 5),
  comment    text check (char_length(comment) <= 1000),
  source     text not null default 'portal' check (source in ('portal', 'whatsapp')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  alerted_at timestamptz,
  primary key (session_id, student_id)
);
create index if not exists session_ratings_low on public.session_ratings (updated_at) where stars <= 2 and alerted_at is null;

create or replace function public.session_rating_touch() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  if tg_op = 'UPDATE' and (new.stars is distinct from old.stars or new.comment is distinct from old.comment) then
    new.alerted_at := null;
  end if;
  return new;
end $$;
drop trigger if exists session_rating_touch on public.session_ratings;
create trigger session_rating_touch before insert or update on public.session_ratings
  for each row execute function public.session_rating_touch();

alter table public.session_ratings enable row level security;
drop policy if exists session_ratings_admin on public.session_ratings;
create policy session_ratings_admin on public.session_ratings for select using (public.is_admin());
drop policy if exists session_ratings_own_read on public.session_ratings;
create policy session_ratings_own_read on public.session_ratings for select using (student_id = auth.uid());
-- A student rates a completed class they attended (as the booker or a seated classmate).
drop policy if exists session_ratings_own_write on public.session_ratings;
create policy session_ratings_own_write on public.session_ratings for insert with check (
  student_id = auth.uid()
  and exists (select 1 from public.sessions s where s.id = session_id and s.status = 'completed'
              and (s.student_id = auth.uid() or exists (select 1 from public.session_participants p where p.session_id = s.id and p.student_id = auth.uid()))));
drop policy if exists session_ratings_own_update on public.session_ratings;
create policy session_ratings_own_update on public.session_ratings for update using (student_id = auth.uid()) with check (student_id = auth.uid());
revoke all on public.session_ratings from anon, authenticated;
grant select on public.session_ratings to authenticated;
grant insert (session_id, student_id, stars, comment) on public.session_ratings to authenticated;
grant update (stars, comment) on public.session_ratings to authenticated;

-- Classes finished before this shipped are not asked retroactively.
update public.sessions set rating_asked_at = now() where status = 'completed' and rating_asked_at is null;
