begin;
create table public.material_folders (
 id uuid primary key default gen_random_uuid(), student_id uuid not null references public.profiles(id) on delete cascade,
 subject_id uuid not null references public.subjects(id) on delete cascade,
 parent_id uuid references public.material_folders(id) on delete cascade,
 name text not null check (name = btrim(name) and char_length(name) between 1 and 80),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create unique index material_folders_name_unique on public.material_folders(student_id,subject_id,coalesce(parent_id,'00000000-0000-0000-0000-000000000000'::uuid),lower(name));
alter table public.files add column folder_id uuid references public.material_folders(id) on delete set null;
alter table public.material_folders enable row level security;
grant select,insert,update,delete on public.material_folders to authenticated;

create policy material_folders_read on public.material_folders for select to authenticated using(student_id=auth.uid() or public.is_admin());
create policy material_folders_insert on public.material_folders for insert to authenticated with check(student_id=auth.uid() and (public.is_admin() or exists(select 1 from subjects s where s.id=subject_id and s.student_id=auth.uid())));
create policy material_folders_update on public.material_folders for update to authenticated using(student_id=auth.uid() or public.is_admin()) with check(student_id=auth.uid() or public.is_admin());
create policy material_folders_delete on public.material_folders for delete to authenticated using(student_id=auth.uid() or public.is_admin());
create function public.guard_material_folder() returns trigger language plpgsql security definer set search_path=public as $$
declare p material_folders%rowtype; cursor_id uuid;
begin
 if new.parent_id is not null then
  select * into p from material_folders where id=new.parent_id;
  if not found or p.student_id<>new.student_id or p.subject_id<>new.subject_id then raise exception 'folder_parent_mismatch'; end if;
  cursor_id:=new.parent_id;
  while cursor_id is not null loop
   if cursor_id=new.id then raise exception 'folder_cycle'; end if;
   select parent_id into cursor_id from material_folders where id=cursor_id;
  end loop;
 end if;
 if tg_op='UPDATE' and (new.student_id<>old.student_id or new.subject_id<>old.subject_id) then raise exception 'folder_identity_immutable'; end if;
 return new;
end $$;
create trigger material_folders_guard before insert or update on public.material_folders for each row execute function public.guard_material_folder();
create function public.guard_file_folder() returns trigger language plpgsql security definer set search_path=public as $$
declare f material_folders%rowtype; s subjects%rowtype;
begin
 if new.folder_id is not null then
  select * into f from material_folders where id=new.folder_id;
  select * into s from subjects where id=new.subject_id;
  if not found or f.student_id<>new.student_id or f.subject_id<>new.subject_id then raise exception 'file_folder_mismatch'; end if;
 end if;
 return new;
end $$;
create trigger files_folder_guard before insert or update on public.files for each row execute function public.guard_file_folder();
create function public.move_files_before_folder_delete() returns trigger language plpgsql security definer set search_path=public as $$
begin update files set folder_id=old.parent_id where folder_id=old.id; return old; end $$;
create trigger material_folders_move_files before delete on public.material_folders for each row execute function public.move_files_before_folder_delete();
commit;
