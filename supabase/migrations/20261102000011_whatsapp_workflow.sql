-- Phase 1 of the WhatsApp workflow:
--   1. share_links: an admin creates a tokenised page for a tutor with a session's details + materials.
--      The admin's browser signs the file URLs (7 days) and stores them in the payload, so the public page
--      never needs storage access of its own. Anyone with the link can view it until it expires.
--   2. An email to every admin when a student requests a session (Resend via pg_net).
--      The Resend key lives in Supabase Vault as 'resend_api_key' — never in this repo.

-- ── Share links for tutors ──────────────────────────────────
create table public.share_links (
  token       uuid primary key default gen_random_uuid(),
  session_id  uuid not null references public.sessions (id) on delete cascade,
  tutor_id    uuid references public.profiles (id) on delete set null,
  payload     jsonb not null,
  expires_at  timestamptz not null default now() + interval '7 days',
  created_by  uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index on public.share_links (session_id);
create trigger set_updated_at before update on public.share_links
  for each row execute function public.set_updated_at();

alter table public.share_links enable row level security;
revoke all on public.share_links from anon, authenticated;
grant select, insert, update, delete on public.share_links to authenticated;
create policy "share_links: admin only"
  on public.share_links for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Public read of one link's payload by its (unguessable) token, only while it hasn't expired.
create or replace function public.shared_session(p_token uuid)
returns jsonb
language sql stable security definer set search_path = public as $$
  select payload || jsonb_build_object('expires_at', expires_at)
  from public.share_links
  where token = p_token and expires_at > now()
$$;
revoke all on function public.shared_session(uuid) from public;
grant execute on function public.shared_session(uuid) to anon, authenticated;

-- ── Email admins about every new booking request ────────────
do $$ begin create extension if not exists pg_net with schema extensions; exception when others then raise notice 'pg_net unavailable (local test)'; end $$;

create or replace function public.notify_new_request()
returns trigger
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_key       text;
  v_to        text[];
  v_student   text;
  v_subject   text;
  v_when      text;
  v_theirs    text;
  v_html      text;
begin
  if new.status <> 'requested' then return new; end if;

  begin
    select decrypted_secret into v_key from vault.decrypted_secrets where name = 'resend_api_key' limit 1;
  exception when others then v_key := null;
  end;
  select array_agg(email) into v_to from public.profiles where role = 'admin' and email is not null;
  if v_key is null or v_to is null then return new; end if;   -- not configured: booking still succeeds

  select coalesce(full_name, email) into v_student from public.profiles where id = new.student_id;
  select title into v_subject from public.subjects where id = new.subject_id;
  v_when := to_char(new.starts_at at time zone 'Africa/Cairo', 'Dy DD Mon, HH24:MI') || ' Cairo';
  if new.student_timezone is not null and new.student_timezone <> 'Africa/Cairo' then
    v_theirs := to_char(new.starts_at at time zone new.student_timezone, 'Dy DD Mon, HH24:MI') || ' '
             || replace(split_part(new.student_timezone, '/', 2), '_', ' ') || ' (student)';
  end if;

  v_html :=
    '<div style="font-family:Helvetica,Arial,sans-serif;max-width:520px;margin:auto;color:#141414">'
    || '<div style="background:#1C1C1C;color:#F2F2EC;padding:16px 22px;border-radius:12px 12px 0 0;font-weight:700">Axiom Academy · New session request</div>'
    || '<div style="border:1px solid #E4D9CC;border-top:0;padding:22px;border-radius:0 0 12px 12px;background:#FFFDF8">'
    || '<p style="margin:0 0 6px;font-size:22px;font-weight:800">' || coalesce(v_subject, 'Session') || '</p>'
    || '<p style="margin:0 0 14px;color:#4E3A3F">' || coalesce(v_student, 'A student') || ' · ' || new.duration || ' min</p>'
    || '<p style="margin:0;font-weight:700">' || v_when || '</p>'
    || coalesce('<p style="margin:2px 0 0;color:#3A3A38">' || v_theirs || '</p>', '')
    || coalesce('<p style="margin:16px 0 0;padding-left:12px;border-left:3px solid #C2415F;font-style:italic">' || new.request_note || '</p>', '')
    || '<p style="margin:22px 0 0"><a href="https://axiomacademyeg.com/admin/sessions?open=' || new.id
    || '" style="background:#141414;color:#FAF6EF;padding:12px 20px;border-radius:4px;text-decoration:none;font-weight:700">Open request</a></p>'
    || '</div></div>';

  begin
    perform net.http_post(
      url     := 'https://api.resend.com/emails',
      headers := jsonb_build_object('Authorization', 'Bearer ' || v_key, 'Content-Type', 'application/json'),
      body    := jsonb_build_object(
        'from', 'Axiom Academy <customerservice@axiomacademyeg.com>',
        'to', to_jsonb(v_to),
        'subject', 'New request: ' || coalesce(v_subject, 'session') || ' — ' || coalesce(v_student, 'student') || ' · ' || v_when,
        'html', v_html
      )
    );
  exception when others then
    raise warning 'notify_new_request failed: %', sqlerrm;   -- never block a booking on email
  end;
  return new;
end $$;

create trigger notify_new_request
  after insert on public.sessions
  for each row execute function public.notify_new_request();
