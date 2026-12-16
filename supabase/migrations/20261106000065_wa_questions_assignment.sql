-- Buttons about an assignment could not be saved: session_id only accepts sessions, so the press later
-- found nothing and answered "expired". Assignment buttons now use their own column.
alter table public.wa_questions
  add column if not exists assignment_id uuid references public.assignments(id) on delete cascade;
create index if not exists wa_questions_assignment_id_idx on public.wa_questions (assignment_id) where assignment_id is not null;
