begin;

-- EGP payment stage (Vodafone Cash first, InstaPay later) after a session time is agreed.
alter table public.sessions
  add column if not exists payment_due_at timestamptz,
  add column if not exists payment_reminder_sent_at timestamptz,
  add column if not exists payment_overdue_alerted_at timestamptz,
  add column if not exists payment_reject_reason text,
  add column if not exists student_count int not null default 1 check (student_count >= 1);

-- Extend payment_state check to allow 'awaiting_price'
alter table public.sessions drop constraint if exists sessions_payment_state_check;
alter table public.sessions
  add constraint sessions_payment_state_check
  check (payment_state = any (array['none','awaiting_price','link_sent','proof_submitted','rejected','paid','pay_later','free']));

-- Seed empty payment destination settings in assistant_state (never hardcoded in code)
insert into public.assistant_state (key, value, updated_at)
values
  ('payment_vodafone_cash', '', now()),
  ('payment_instapay', '', now())
on conflict (key) do nothing;

-- Private storage bucket for student payment receipts (image or PDF, 10 MB limit, admin-only read)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'session-receipts',
  'session-receipts',
  false,
  10485760,
  array['image/png','image/jpeg','image/webp','image/heic','application/pdf']
)
on conflict (id) do nothing;

-- Storage RLS: student can upload ONLY into <own_uid>/..., ONLY admins can read/download.
drop policy if exists "session_receipts: student upload own" on storage.objects;
create policy "session_receipts: student upload own"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'session-receipts'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "session_receipts: admin read" on storage.objects;
create policy "session_receipts: admin read"
  on storage.objects for select to authenticated
  using (bucket_id = 'session-receipts' and public.is_admin());

drop policy if exists "session_receipts: admin delete" on storage.objects;
create policy "session_receipts: admin delete"
  on storage.objects for delete to authenticated
  using (bucket_id = 'session-receipts' and public.is_admin());

-- Safe read-only RPC so a student sees payment instructions ONLY when they have a session awaiting payment.
create or replace function public.student_payment_instructions()
returns jsonb language sql security definer stable set search_path = public as $$
  select case
    when auth.uid() is null then '{}'::jsonb
    when exists (
      select 1 from public.sessions
      where student_id = auth.uid()
        and payment_state in ('link_sent', 'rejected', 'proof_submitted')
        and status <> 'cancelled'
    ) then jsonb_build_object(
      'vodafone_cash', coalesce((select value from public.assistant_state where key = 'payment_vodafone_cash'), ''),
      'instapay', coalesce((select value from public.assistant_state where key = 'payment_instapay'), '')
    )
    else '{}'::jsonb
  end;
$$;
revoke all on function public.student_payment_instructions() from public;
grant execute on function public.student_payment_instructions() to authenticated;

-- Extend payment guard trigger to also protect new payment columns from non-admin writes.
create or replace function public.guard_session_payment()
returns trigger language plpgsql as $$
begin
  if auth.uid() is not null and not public.is_admin() then
    if new.payment_state is distinct from old.payment_state
       or new.payment_amount is distinct from old.payment_amount
       or new.payment_currency is distinct from old.payment_currency
       or new.payment_url is distinct from old.payment_url
       or new.payment_link_sent_at is distinct from old.payment_link_sent_at
       or new.payment_proof_drive_id is distinct from old.payment_proof_drive_id
       or new.payment_proof_at is distinct from old.payment_proof_at
       or new.payment_verified_by is distinct from old.payment_verified_by
       or new.paid_at is distinct from old.paid_at
       or new.payment_due_at is distinct from old.payment_due_at
       or new.payment_reminder_sent_at is distinct from old.payment_reminder_sent_at
       or new.payment_overdue_alerted_at is distinct from old.payment_overdue_alerted_at
       or new.payment_reject_reason is distinct from old.payment_reject_reason then
      raise exception 'only admins may update session payment fields';
    end if;
  end if;
  return new;
end;
$$;

commit;
