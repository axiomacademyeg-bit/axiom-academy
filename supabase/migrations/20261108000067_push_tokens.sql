-- Phone push notifications: one row per app install. iOS rows hold an APNs device token, Android rows an FCM token.
create table if not exists public.push_tokens (
  token text primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  platform text not null check (platform in ('ios', 'android')),
  lang text not null default 'en' check (lang in ('en', 'ar')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists push_tokens_user_idx on public.push_tokens(user_id);
alter table public.push_tokens enable row level security;
-- No direct client access: the app goes through the two functions below; edge functions use the service role.

-- A device moves to whoever signs in on it (one phone, one account at a time).
create or replace function public.register_push_token(p_token text, p_platform text, p_lang text default 'en')
returns void language sql security definer set search_path = public as $$
  insert into push_tokens (token, user_id, platform, lang)
  values (p_token, auth.uid(), p_platform, coalesce(nullif(p_lang, ''), 'en'))
  on conflict (token) do update set user_id = excluded.user_id, platform = excluded.platform, lang = excluded.lang, updated_at = now();
$$;

create or replace function public.unregister_push_token(p_token text)
returns void language sql security definer set search_path = public as $$
  delete from push_tokens where token = p_token and user_id = auth.uid();
$$;

revoke all on function public.register_push_token(text, text, text) from public, anon;
revoke all on function public.unregister_push_token(text) from public, anon;
grant execute on function public.register_push_token(text, text, text) to authenticated;
grant execute on function public.unregister_push_token(text) to authenticated;
