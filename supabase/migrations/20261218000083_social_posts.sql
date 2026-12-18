-- Posting tracker (CRM → Posting): copy of what is live on Instagram and Facebook, filled by the `posting` function.
create table if not exists public.social_posts (
  platform text not null check (platform in ('instagram', 'facebook')),
  post_id text not null,
  kind text not null default 'post',
  caption text,
  permalink text,
  thumb_url text,
  posted_at timestamptz not null,
  likes integer,
  comments integer,
  synced_at timestamptz not null default now(),
  primary key (platform, post_id)
);
create index if not exists social_posts_posted_idx on public.social_posts (posted_at desc);

-- Last read of each platform, so the CRM can say when Meta refuses instead of showing a false zero.
create table if not exists public.social_sync (
  platform text primary key check (platform in ('instagram', 'facebook')),
  tried_at timestamptz not null default now(),
  ok_at timestamptz,
  error text
);

alter table public.social_posts enable row level security;
alter table public.social_sync enable row level security;
drop policy if exists "social_posts: admin" on public.social_posts;
create policy "social_posts: admin" on public.social_posts for select using (public.is_admin());
drop policy if exists "social_sync: admin" on public.social_sync;
create policy "social_sync: admin" on public.social_sync for select using (public.is_admin());
grant all on public.social_posts, public.social_sync to service_role;
grant select on public.social_posts, public.social_sync to authenticated;
