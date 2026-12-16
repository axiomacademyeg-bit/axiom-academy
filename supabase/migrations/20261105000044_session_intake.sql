-- New booking requests are read and sorted by AI before the owner picks a tutor.
alter table public.sessions
 add column ai_brief jsonb,
 add column request_alerted_at timestamptz;
update public.sessions set request_alerted_at=created_at where status<>'requested' or created_at<now();
