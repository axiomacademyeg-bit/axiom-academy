-- A session closed automatically after a disruption, without the tutor confirming it finished.
alter type public.session_status add value if not exists 'needs_review';
alter table public.sessions
 add column review_reason text,
 add column review_choice text check (review_choice in ('makeup', 'finished', 'cancelled')),
 add column reviewed_at timestamptz;
