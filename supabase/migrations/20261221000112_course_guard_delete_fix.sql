begin;
-- Bug fix: on BEFORE DELETE triggers NEW is NULL, so `return new;` silently cancelled every server-side DELETE
-- (including refund_order enrollment removal and revoke_access). Return OLD on DELETE.
create or replace function public.course_guard_server_writes()
returns trigger language plpgsql set search_path = public as $$
begin
  if auth.uid() is not null then
    raise exception 'course_server_action_required' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end $$;
commit;
