-- Session disruptions: every Zoom meeting of a booking (replacement links add part 2, 3 …),
-- the Zoom event timeline, and one open incident per booking at a time.
create table public.session_meetings (
 meeting_id text primary key,
 session_id uuid not null references public.sessions(id) on delete cascade,
 part integer not null,
 join_url text, passcode text,
 started_at timestamptz, ended_at timestamptz,
 recording_url text,
 created_at timestamptz not null default now(),
 unique (session_id, part)
);
insert into public.session_meetings (meeting_id, session_id, part, join_url, passcode, recording_url)
 select zoom_meeting_id, id, 1, zoom_link, zoom_passcode, recording_url from public.sessions where zoom_meeting_id is not null
 on conflict do nothing;

create table public.session_events (
 id bigint generated always as identity primary key,
 dedupe_key text not null unique,                      -- Zoom resends events; the same event is stored once
 session_id uuid not null references public.sessions(id) on delete cascade,
 meeting_id text,
 kind text not null,                                   -- meeting.started | meeting.ended | joined | left | tutor_finished | action
 role text,                                            -- tutor | student | other
 participant text,
 at timestamptz not null,                              -- when it happened in Zoom (events can arrive out of order)
 detail jsonb,
 received_at timestamptz not null default now()
);
create index on public.session_events(session_id, at);

create table public.session_incidents (
 id bigint generated always as identity primary key,
 session_id uuid not null references public.sessions(id) on delete cascade,
 kind text not null,                                   -- early_end | tutor_gone | student_gone | no_show | near_end
 step text not null,
 who text,
 due_at timestamptz,
 status text not null default 'open' check (status in ('open', 'resolved')),
 resolution text,
 admin_alerted_at timestamptz,
 created_at timestamptz not null default now(),
 resolved_at timestamptz
);
create unique index session_incidents_one_open on public.session_incidents(session_id) where status = 'open';

alter table public.sessions
 add column replacement_links integer not null default 0,
 add column replacing_at timestamptz,
 add column attended_seconds integer,
 add column makeup_flag boolean not null default false,
 add column finished_at timestamptz;

-- Who is handling each chat: the bot, or a person until human_until.
create table public.chat_modes (
 line text not null check (line in ('academy', 'tutoring')),
 number text not null,
 human_until timestamptz,
 waiting_since timestamptz,                            -- customer wrote while a person was handling it, no reply yet
 reminded_at timestamptz,
 updated_at timestamptz not null default now(),
 primary key (line, number)
);
insert into public.chat_modes (line, number, human_until)
 select 'academy', number, human_until from public.academy_threads where human_until is not null
 on conflict do nothing;

create table public.chat_mode_log (
 id bigint generated always as identity primary key,
 line text not null, number text not null,
 event text not null,                                  -- human | bot | operational_sent | reminder
 detail text,
 at timestamptz not null default now()
);
create index on public.chat_mode_log(line, number, at);

alter table public.session_meetings enable row level security;
alter table public.session_events enable row level security;
alter table public.session_incidents enable row level security;
alter table public.chat_modes enable row level security;
alter table public.chat_mode_log enable row level security;
revoke all on public.session_meetings, public.session_events, public.session_incidents, public.chat_modes, public.chat_mode_log from public, anon, authenticated;
grant all on public.session_meetings, public.session_events, public.session_incidents, public.chat_modes, public.chat_mode_log to service_role;
grant select on public.session_meetings, public.session_events, public.session_incidents, public.chat_mode_log to authenticated;
grant select, insert, update on public.chat_modes to authenticated;
create policy session_meetings_admin on public.session_meetings for select to authenticated using (public.is_admin());
create policy session_events_admin on public.session_events for select to authenticated using (public.is_admin());
create policy session_incidents_admin on public.session_incidents for select to authenticated using (public.is_admin());
create policy chat_mode_log_admin on public.chat_mode_log for select to authenticated using (public.is_admin());
create policy chat_modes_admin_read on public.chat_modes for select to authenticated using (public.is_admin());
create policy chat_modes_admin_insert on public.chat_modes for insert to authenticated with check (public.is_admin());
create policy chat_modes_admin_update on public.chat_modes for update to authenticated using (public.is_admin()) with check (public.is_admin());

-- Thresholds live here, not in code (minutes; debounce in ms).
insert into public.assistant_state (key, value) values
 ('session_disruption_config', '{"early_end_min":10,"gone_min":3,"no_show_min":10,"reply_wait_min":5,"follow_min":5,"max_links":2,"near_end_min":10}'),
 ('chat_human_config', '{"pause_min":120,"reminder_min":15,"debounce_ms":2500}')
on conflict (key) do nothing;
