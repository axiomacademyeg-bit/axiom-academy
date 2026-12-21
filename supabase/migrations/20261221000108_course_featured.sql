begin;
alter table public.courses add column featured boolean not null default false;
alter table public.courses add column instructor_display_name text not null default 'Axiom instructor';
update public.courses c set instructor_display_name=coalesce(nullif(trim(p.full_name),''),'Axiom instructor')
from public.profiles p where p.id=c.instructor_id;
create function public.course_instructor_label() returns trigger language plpgsql security definer set search_path=public as $$
begin
 select coalesce(nullif(trim(full_name),''),'Axiom instructor') into new.instructor_display_name from profiles where id=new.instructor_id;
 return new;
end $$;
create trigger course_instructor_label before insert on public.courses for each row execute function public.course_instructor_label();
commit;
