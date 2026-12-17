-- Student self-assessment per course + rough timing of the next exam (exact dates are optional, in exams).
alter table public.subjects
  add column if not exists level text check (level in ('lost','review','solid')),
  add column if not exists exam_window text check (exam_window in ('this_week','two_weeks','this_month','unsure')),
  add column if not exists exam_window_set_at timestamptz;
