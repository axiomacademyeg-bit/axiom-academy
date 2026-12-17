-- Unified inbox: WhatsApp, Messenger and Instagram DMs in one CRM view.
-- academy_messages gains a channel; for Messenger/Instagram, number holds the PSID / IGSID.
alter table public.academy_messages
  add column if not exists channel text not null default 'whatsapp',
  add column if not exists media_url text;

do $$ begin
  alter table public.academy_messages add constraint academy_messages_channel_check check (channel in ('whatsapp', 'messenger', 'instagram'));
exception when duplicate_object then null; end $$;

create index if not exists academy_messages_thread_idx on public.academy_messages (channel, number, created_at desc);
create index if not exists academy_messages_mid_idx on public.academy_messages (wa_message_id);

-- Messenger / Instagram contacts (WhatsApp contacts stay in academy_threads).
create table if not exists public.social_threads (
  channel text not null check (channel in ('messenger', 'instagram')),
  ext_id text not null,
  name text,
  username text,
  avatar_url text,
  last_in_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (channel, ext_id)
);

-- When the admin last opened each conversation (any channel), for unread counts.
create table if not exists public.inbox_reads (
  channel text not null check (channel in ('whatsapp', 'messenger', 'instagram')),
  ext_id text not null,
  read_at timestamptz not null default now(),
  primary key (channel, ext_id)
);

alter table public.social_threads enable row level security;
alter table public.inbox_reads enable row level security;
drop policy if exists "social_threads: admin" on public.social_threads;
create policy "social_threads: admin" on public.social_threads for select using (public.is_admin());
drop policy if exists "inbox_reads: admin" on public.inbox_reads;
create policy "inbox_reads: admin" on public.inbox_reads for select using (public.is_admin());
grant all on public.social_threads, public.inbox_reads to service_role;
