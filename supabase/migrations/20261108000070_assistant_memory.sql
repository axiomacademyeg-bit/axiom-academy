-- Migration 70: the assistant's running notes per WhatsApp number (2026-11-08).
-- brain.ts keeps short facts that outlive the 40-message window: who they are, preferences, what we promised,
-- what we are waiting for. Read into every reply's context; written only by the server (update_memory tool) or an admin.
create table if not exists public.assistant_memory (
  number text primary key,
  notes text not null default '',
  updated_at timestamptz not null default now()
);
alter table public.assistant_memory enable row level security;
drop policy if exists "assistant_memory_admin" on public.assistant_memory;
create policy "assistant_memory_admin" on public.assistant_memory
  for all using (public.is_admin()) with check (public.is_admin());
