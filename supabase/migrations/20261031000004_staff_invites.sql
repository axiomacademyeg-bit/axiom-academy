-- Axiom Academy: staff invites (pattern from Hayah Travels).
-- An admin invites an email as tutor/admin; that person gets the role the first time they sign in with it.
-- The very first admin is bootstrapped the same way, once, from Studio (no service-role key in the browser):
--   insert into public.staff_invites (email, role) values ('you@example.com', 'admin');
--
-- Safe with magic links: Supabase creates the auth user when a code is *requested*, but nobody can use
-- that account without opening the email, so an invited role is only ever usable by the inbox owner.

create table public.staff_invites (
  id          uuid primary key default gen_random_uuid(),
  email       text not null,
  role        public.app_role not null check (role in ('tutor', 'admin')),
  invited_by  uuid references public.profiles (id) on delete set null,
  accepted_at timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint staff_invites_email_format check (email = lower(btrim(email)) and email like '%_@_%._%')
);
create unique index staff_invites_email_key on public.staff_invites (email);

create trigger set_updated_at before update on public.staff_invites
  for each row execute function public.set_updated_at();

alter table public.staff_invites enable row level security;
grant select, insert, update, delete on public.staff_invites to authenticated;

create policy "staff_invites: admin only"
  on public.staff_invites for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Normalise emails on the way in so lookups always match.
create or replace function public.normalise_invite_email()
returns trigger language plpgsql as $$
begin
  new.email := lower(btrim(new.email));
  if tg_op = 'INSERT' and new.invited_by is null then new.invited_by := auth.uid(); end if;
  return new;
end $$;

create trigger normalise_invite_email before insert or update on public.staff_invites
  for each row execute function public.normalise_invite_email();

-- Signup: student by default; an invite for this exact email grants its role. Metadata is still ignored.
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_role public.app_role := 'student';
  v_invite uuid;
begin
  select id, role into v_invite, v_role
  from public.staff_invites
  where email = lower(btrim(new.email)) and accepted_at is null;
  if v_invite is null then v_role := 'student'; end if;

  insert into public.profiles (id, email, full_name, role)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name'),
    v_role
  )
  on conflict (id) do nothing;

  if v_invite is not null then
    update public.staff_invites set accepted_at = now() where id = v_invite;
  end if;
  return new;
end $$;

-- Inviting someone who already has an account promotes them straight away.
create or replace function public.apply_invite_to_existing()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.profiles set role = new.role where lower(email) = new.email and role = 'student';
  if found then
    update public.staff_invites set accepted_at = now() where id = new.id;
  end if;
  return new;
end $$;

create trigger apply_invite_to_existing after insert on public.staff_invites
  for each row execute function public.apply_invite_to_existing();
