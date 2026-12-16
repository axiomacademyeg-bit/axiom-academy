-- Booking system, part 1. A new enum value can't be used in the same transaction that adds it,
-- so it gets its own migration; 0007 builds on it.
alter type public.session_status add value if not exists 'requested' before 'scheduled';
