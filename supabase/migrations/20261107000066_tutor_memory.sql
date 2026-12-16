-- Admin-written notes that shape how the bot talks to one tutor.
-- The bot reads only `approved`; a `draft` never reaches a real conversation.
create table public.tutor_memory (
  tutor_id uuid primary key references public.profiles(id) on delete cascade,
  draft text not null default '' check (char_length(draft) <= 6000),
  approved text check (char_length(approved) <= 6000),
  approved_at timestamptz,
  approved_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table public.tutor_memory enable row level security;
create policy tutor_memory_admin on public.tutor_memory for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

grant select, insert, update, delete on public.tutor_memory to authenticated;
grant all on public.tutor_memory to service_role;
