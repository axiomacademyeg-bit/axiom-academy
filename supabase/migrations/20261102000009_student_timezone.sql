-- Remember where the student is, so staff see each booking in both the academy's time and the student's.
alter table public.sessions add column student_timezone text check (char_length(student_timezone) <= 64);
alter table public.profiles add column timezone text check (char_length(timezone) <= 64);
