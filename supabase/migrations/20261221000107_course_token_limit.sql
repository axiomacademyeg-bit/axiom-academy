begin;
create table public.course_token_limits (
 user_id uuid not null references public.profiles(id) on delete cascade,
 lecture_id uuid not null references public.lectures(id) on delete cascade,
 minute_at timestamptz not null,
 count integer not null check(count between 1 and 30),
 primary key(user_id,lecture_id,minute_at)
);
alter table public.course_token_limits enable row level security;
revoke all on public.course_token_limits from anon,authenticated;
grant all on public.course_token_limits to service_role;

create function public.claim_course_token(p_user uuid,p_lecture uuid) returns boolean language plpgsql security definer set search_path=public as $$
declare claimed integer;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'server_only' using errcode='42501'; end if;
 insert into course_token_limits(user_id,lecture_id,minute_at,count)
 values(p_user,p_lecture,date_trunc('minute',now()),1)
 on conflict(user_id,lecture_id,minute_at) do update set count=course_token_limits.count+1 where course_token_limits.count<30
 returning count into claimed;
 return claimed is not null;
end $$;
revoke all on function public.claim_course_token(uuid,uuid) from public,anon,authenticated;
grant execute on function public.claim_course_token(uuid,uuid) to service_role;

create function public.prune_course_token_limits() returns integer language plpgsql security definer set search_path=public as $$
declare changed integer;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'server_only' using errcode='42501'; end if;
 delete from course_token_limits where minute_at<now()-interval '1 day';
 get diagnostics changed=row_count;
 return changed;
end $$;
revoke all on function public.prune_course_token_limits() from public,anon,authenticated;
grant execute on function public.prune_course_token_limits() to service_role;
commit;
