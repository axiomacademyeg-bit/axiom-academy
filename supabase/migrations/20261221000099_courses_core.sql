begin;

create table public.course_categories (
 id uuid primary key default gen_random_uuid(), name_ar text not null, name_en text not null,
 slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'), position integer not null default 0,
 created_at timestamptz not null default now()
);
create table public.courses (
 id uuid primary key default gen_random_uuid(), slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
 title text not null, subtitle text not null default '', description text not null default '',
 language text not null default 'ar' check (language in ('ar','en')),
 level text not null default 'all' check (level in ('beginner','intermediate','advanced','all')),
 category_id uuid references public.course_categories(id) on delete set null,
 instructor_id uuid not null references public.profiles(id),
 price_egp numeric(10,2) not null default 0 check (price_egp >= 0),
 compare_at_price_egp numeric(10,2) check (compare_at_price_egp is null or compare_at_price_egp >= price_egp),
 cover_path text, trailer_lecture_id uuid,
 status text not null default 'draft' check (status in ('draft','in_review','published','archived')),
 rejection_note text, learning_points text[] not null default '{}', requirements text[] not null default '{}',
 rating_avg numeric(3,2) not null default 0 check (rating_avg between 0 and 5),
 rating_count integer not null default 0 check (rating_count >= 0), students_count integer not null default 0 check (students_count >= 0),
 instructor_share_percent numeric(5,2) check (instructor_share_percent between 0 and 100),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(), published_at timestamptz
);
create table public.course_sections (
 id uuid primary key default gen_random_uuid(), course_id uuid not null references public.courses(id) on delete cascade,
 title text not null, position integer not null default 0, created_at timestamptz not null default now(),
 unique(id,course_id)
);
create table public.lectures (
 id uuid primary key default gen_random_uuid(), section_id uuid not null, course_id uuid not null references public.courses(id) on delete cascade,
 title text not null, type text not null check (type in ('video','pdf','text')),
 position integer not null default 0, duration_seconds integer not null default 0 check(duration_seconds >= 0),
 video_key text, file_path text, body text, is_preview boolean not null default false,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 foreign key(section_id,course_id) references public.course_sections(id,course_id) on delete cascade,
 unique(id,course_id),
 check ((type='video' and file_path is null) or (type='pdf' and video_key is null and body is null) or (type='text' and video_key is null and file_path is null))
);
alter table public.courses add constraint courses_trailer_fk foreign key(trailer_lecture_id,id) references public.lectures(id,course_id) deferrable initially deferred;
create table public.coupons (
 id uuid primary key default gen_random_uuid(), code text not null unique check(code=upper(code) and length(code) between 3 and 32),
 percent_off numeric(5,2) check(percent_off > 0 and percent_off <= 100), amount_off numeric(10,2) check(amount_off > 0),
 max_uses integer check(max_uses is null or max_uses > 0), uses integer not null default 0 check(uses >= 0),
 course_id uuid references public.courses(id) on delete cascade, expires_at timestamptz, active boolean not null default true,
 created_at timestamptz not null default now(), check ((percent_off is null) <> (amount_off is null))
);
create table public.course_orders (
 id uuid primary key default gen_random_uuid(), student_id uuid not null references public.profiles(id),
 course_id uuid not null references public.courses(id), amount_egp numeric(10,2) not null check(amount_egp >= 0),
 coupon_id uuid references public.coupons(id), status text not null default 'pending' check(status in ('pending','awaiting_receipt','paid','rejected','refunded')),
 payment_method text check(payment_method in ('vodafone_cash','instapay')), receipt_path text, admin_note text,
 created_at timestamptz not null default now(), paid_at timestamptz, reviewed_by uuid references public.profiles(id),
 unique(id,student_id,course_id)
);
create unique index course_one_open_order on public.course_orders(student_id,course_id) where status in ('pending','awaiting_receipt');
create table public.enrollments (
 id uuid primary key default gen_random_uuid(), student_id uuid not null references public.profiles(id),
 course_id uuid not null references public.courses(id), source text not null check(source in ('purchase','admin','coupon','free')),
 order_id uuid unique references public.course_orders(id), created_at timestamptz not null default now(),
 unique(student_id,course_id)
);
create table public.lecture_progress (
 student_id uuid not null references public.profiles(id), lecture_id uuid not null references public.lectures(id) on delete cascade,
 seconds_watched integer not null default 0 check(seconds_watched >= 0), position_seconds integer not null default 0 check(position_seconds >= 0),
 completed_at timestamptz, updated_at timestamptz not null default now(), primary key(student_id,lecture_id)
);
create table public.course_audit_logs (
 id bigserial primary key, course_id uuid references public.courses(id), order_id uuid references public.course_orders(id),
 actor_id uuid references public.profiles(id), event text not null, detail jsonb not null default '{}', created_at timestamptz not null default now()
);

create or replace function public.course_is_instructor(cid uuid) returns boolean language sql stable security definer set search_path=public as $$
 select exists(select 1 from courses c join profiles p on p.id=c.instructor_id where c.id=cid and c.instructor_id=auth.uid() and p.role='tutor')
$$;
create or replace function public.course_is_enrolled(cid uuid) returns boolean language sql stable security definer set search_path=public as $$
 select exists(select 1 from enrollments e where e.course_id=cid and e.student_id=auth.uid())
$$;
revoke all on function public.course_is_instructor(uuid),public.course_is_enrolled(uuid) from public,anon;
grant execute on function public.course_is_instructor(uuid),public.course_is_enrolled(uuid) to authenticated,service_role;

alter table public.course_categories enable row level security;
alter table public.courses enable row level security;
alter table public.course_sections enable row level security;
alter table public.lectures enable row level security;
alter table public.coupons enable row level security;
alter table public.course_orders enable row level security;
alter table public.enrollments enable row level security;
alter table public.lecture_progress enable row level security;
alter table public.course_audit_logs enable row level security;
create policy course_categories_read on public.course_categories for select to anon,authenticated using(true);
create policy course_categories_admin on public.course_categories for all to authenticated using(public.is_admin()) with check(public.is_admin());
create policy courses_read on public.courses for select to anon,authenticated using(status='published' or public.is_admin() or instructor_id=auth.uid() and status in ('draft','in_review'));
create policy courses_admin on public.courses for all to authenticated using(public.is_admin()) with check(public.is_admin());
create policy course_sections_read on public.course_sections for select to anon,authenticated using(exists(select 1 from courses c where c.id=course_id and (c.status='published' or public.is_admin() or public.course_is_instructor(c.id))));
create policy course_sections_admin on public.course_sections for all to authenticated using(public.is_admin()) with check(public.is_admin());
create policy lectures_read on public.lectures for select to anon,authenticated using(
 exists(select 1 from courses c where c.id=course_id and (public.is_admin() or public.course_is_instructor(c.id) or c.status='published' and (is_preview or public.course_is_enrolled(c.id))))
);
create policy lectures_admin on public.lectures for all to authenticated using(public.is_admin()) with check(public.is_admin());
create policy coupons_admin on public.coupons for all to authenticated using(public.is_admin()) with check(public.is_admin());
create policy orders_read on public.course_orders for select to authenticated using(student_id=auth.uid() or public.is_admin());
create policy orders_admin on public.course_orders for all to authenticated using(public.is_admin()) with check(public.is_admin());
create policy enrollments_read on public.enrollments for select to authenticated using(student_id=auth.uid() or public.is_admin() or public.course_is_instructor(course_id));
create policy enrollments_admin on public.enrollments for all to authenticated using(public.is_admin()) with check(public.is_admin());
create policy progress_read on public.lecture_progress for select to authenticated using(student_id=auth.uid() or public.is_admin() or exists(select 1 from lectures l where l.id=lecture_id and public.course_is_instructor(l.course_id)));
create policy progress_admin on public.lecture_progress for all to authenticated using(public.is_admin()) with check(public.is_admin());
create policy course_audit_admin on public.course_audit_logs for select to authenticated using(public.is_admin());
grant all on public.course_categories,public.courses,public.course_sections,public.lectures,public.coupons,public.course_orders,public.enrollments,public.lecture_progress,public.course_audit_logs to service_role;
grant usage,select on sequence public.course_audit_logs_id_seq to service_role;
grant select on public.course_categories,public.courses,public.course_sections to anon,authenticated;
-- Media keys and raw body/PDF paths stay server-only. API surfaces use explicit safe lecture columns.
grant select(id,section_id,course_id,title,type,position,duration_seconds,is_preview,created_at,updated_at) on public.lectures to anon,authenticated;
grant select,insert,update,delete on public.course_categories to authenticated;
grant insert,update,delete on public.courses,public.course_sections,public.lectures to authenticated;
grant select on public.course_orders,public.enrollments,public.lecture_progress,public.coupons,public.course_audit_logs to authenticated;
grant insert,update,delete on public.coupons,public.course_orders,public.enrollments,public.lecture_progress to authenticated;

-- Client writes to orders/enrollments are blocked even when a future RLS policy changes.
create function public.course_guard_server_writes() returns trigger language plpgsql set search_path=public as $$
begin
 if auth.uid() is not null then raise exception 'course_server_action_required' using errcode='42501'; end if;
 return new;
end $$;
create trigger course_orders_server before insert or update or delete on public.course_orders for each row execute function public.course_guard_server_writes();
create trigger enrollments_server before insert or update or delete on public.enrollments for each row execute function public.course_guard_server_writes();
create trigger coupons_server before insert or update or delete on public.coupons for each row execute function public.course_guard_server_writes();

create function public.course_order_paid() returns trigger language plpgsql security definer set search_path=public as $$
begin
 if new.status='paid' and old.status is distinct from 'paid' then
  if new.paid_at is null or new.reviewed_by is null or (new.amount_egp > 0 and new.receipt_path is null) then
   raise exception 'payment_review_required' using errcode='42501';
  end if;
  insert into enrollments(student_id,course_id,source,order_id) values(new.student_id,new.course_id,case when new.amount_egp=0 then 'coupon' else 'purchase' end,new.id)
   on conflict(student_id,course_id) do nothing;
  if new.amount_egp>0 then
   insert into payments(student_id,package,amount,currency,status,paid_at)
    select new.student_id,'COURSE-'||new.id::text,new.amount_egp,'EGP','paid',new.paid_at
    where not exists(select 1 from payments where student_id=new.student_id and package='COURSE-'||new.id::text);
  end if;
  update courses set students_count=(select count(*) from enrollments where course_id=new.course_id) where id=new.course_id;
 end if;
 return new;
end $$;
create trigger course_order_paid after update of status on public.course_orders for each row execute function public.course_order_paid();

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values
 ('course-covers','course-covers',true,5242880,array['image/jpeg','image/png','image/webp']),
 ('course-receipts','course-receipts',false,10485760,array['image/jpeg','image/png','image/webp','application/pdf']),
 ('course-files','course-files',false,52428800,array['application/pdf'])
on conflict(id) do nothing;
-- Uploads are finalized by trusted Edge Functions; paths alone do not grant access.
create policy course_receipts_upload on storage.objects for insert to authenticated
 with check(bucket_id='course-receipts' and name like auth.uid()::text||'/%');
create policy course_receipts_admin_read on storage.objects for select to authenticated
 using(bucket_id='course-receipts' and public.is_admin());
create policy course_covers_read on storage.objects for select to anon,authenticated using(bucket_id='course-covers');
create policy course_covers_tutor_upload on storage.objects for insert to authenticated
 with check(bucket_id='course-covers' and exists(select 1 from courses c where c.id::text=split_part(name,'/',1) and c.instructor_id=auth.uid() and c.status in ('draft','in_review')));
create policy course_files_tutor_upload on storage.objects for insert to authenticated
 with check(bucket_id='course-files' and exists(select 1 from courses c where c.id::text=split_part(name,'/',1) and c.instructor_id=auth.uid() and c.status in ('draft','in_review')));

commit;
