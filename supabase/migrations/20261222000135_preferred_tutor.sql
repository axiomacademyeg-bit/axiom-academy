-- Scenario 46: "book again with the same tutor" in one tap.
-- A request can name the tutor the student wants. The admin's new-booking card puts that tutor first when free.
-- A student may only ask for a tutor who already taught them a class; any other value is quietly dropped.

alter table public.sessions add column if not exists preferred_tutor_id uuid references public.profiles (id) on delete set null;

create or replace function public.check_preferred_tutor()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.preferred_tutor_id is not null and not exists (
    select 1 from public.sessions x
     where x.student_id = new.student_id and x.tutor_id = new.preferred_tutor_id and x.id <> new.id
       and (x.finished_at is not null or x.status = 'completed')
  ) then
    new.preferred_tutor_id := null;
  end if;
  return new;
end $$;
revoke all on function public.check_preferred_tutor() from public, anon, authenticated;

drop trigger if exists sessions_preferred_tutor on public.sessions;
create trigger sessions_preferred_tutor before insert or update of preferred_tutor_id on public.sessions
  for each row execute function public.check_preferred_tutor();
