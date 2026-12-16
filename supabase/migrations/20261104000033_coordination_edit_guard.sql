-- Invalidate an offer when staff edit its underlying booking directly.
-- Agreement application itself already sets schedule_state='applying'.
create or replace function public.invalidate_session_coordination() returns trigger
language plpgsql security definer set search_path=public as $$
begin
 if new.status<>'scheduled' then
  update session_coordination set state='done',updated_at=now() where session_id=new.id and state<>'done';
 elsif (new.starts_at is distinct from old.starts_at or new.duration is distinct from old.duration or new.tutor_id is distinct from old.tutor_id or new.student_id is distinct from old.student_id)
       and not (old.schedule_state<>'applying' and new.schedule_state='applying') then
  update session_coordination set state='needs_admin',revision=revision+1,updated_at=now() where session_id=new.id;
  if found then new.schedule_state:='needs_admin'; end if;
 end if;
 return new;
end $$;
create trigger invalidate_session_coordination before update on public.sessions
for each row execute function public.invalidate_session_coordination();
