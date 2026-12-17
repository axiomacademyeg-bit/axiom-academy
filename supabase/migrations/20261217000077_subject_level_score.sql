-- Self-assessment becomes a 1–10 scale (1 = lost, 10 = excellent). The old 3-step `level` stays unused.
alter table public.subjects add column if not exists level_score smallint check (level_score between 1 and 10);
