-- Students move their own files between library folders (drag and drop / "move to").
-- files has no UPDATE policy, so the move goes through this function: it only
-- touches the caller's own files, and the files_folder_guard trigger still
-- rejects a folder of another student or another subject.
begin;
create or replace function public.move_material_files(p_files uuid[], p_folder uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  update files set folder_id = p_folder
   where id = any(p_files)
     and student_id = auth.uid()
     and from_tutor is not true
     and folder_id is distinct from p_folder;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.move_material_files(uuid[], uuid) from public, anon;
grant execute on function public.move_material_files(uuid[], uuid) to authenticated;
commit;
