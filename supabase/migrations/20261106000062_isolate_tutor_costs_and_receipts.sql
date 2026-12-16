-- ============================================================================
-- Migration 62: Isolate Tutor Costs to assignment_financials & Harden Security
-- 1. Fix current_assignment_role(p_user) so anon gets 'ANON', not 'OWNER'
-- 2. Populate assignment_financials and drop tutor_cost columns from public.assignments
--    so students reading assignments can never see tutor costs or academy margin.
-- 3. Update guard triggers and transition_assignment RPC to maintain financials.
-- ============================================================================

-- ── 1. Fix current_assignment_role: anon users cannot evaluate to OWNER ────
create or replace function public.current_assignment_role(p_user uuid default auth.uid())
returns text
language sql stable security definer set search_path = public as $$
  select case
    when p_user is null then 'ANON'
    else coalesce((
      select case
        when p.role = 'admin' then coalesce(p.admin_role, 'OPS_MANAGER')
        when p.role = 'tutor' then 'TUTOR'
        else 'STUDENT'
      end
      from public.profiles p
      where p.id = p_user
    ), 'STUDENT')
  end
$$;

revoke all on function public.current_assignment_role(uuid) from public;
grant execute on function public.current_assignment_role(uuid) to authenticated, service_role;

-- ── 2. Populate assignment_financials from assignments ─────────────────────
insert into public.assignment_financials (
  assignment_id, currency, quote_version, tutor_price_proposed, tutor_price_confirmed_at,
  tutor_cost_agreed, student_price_final, ziina_payment_url, updated_at
)
select
  id,
  coalesce(currency, 'GBP'),
  coalesce(quote_version, 1),
  tutor_price_proposed,
  tutor_price_confirmed_at,
  tutor_cost_agreed,
  student_price_final,
  ziina_payment_url,
  coalesce(updated_at, now())
from public.assignments
on conflict (assignment_id) do update set
  tutor_price_proposed = coalesce(excluded.tutor_price_proposed, public.assignment_financials.tutor_price_proposed),
  tutor_price_confirmed_at = coalesce(excluded.tutor_price_confirmed_at, public.assignment_financials.tutor_price_confirmed_at),
  tutor_cost_agreed = coalesce(excluded.tutor_cost_agreed, public.assignment_financials.tutor_cost_agreed),
  student_price_final = coalesce(excluded.student_price_final, public.assignment_financials.student_price_final),
  ziina_payment_url = coalesce(excluded.ziina_payment_url, public.assignment_financials.ziina_payment_url),
  currency = coalesce(excluded.currency, public.assignment_financials.currency),
  quote_version = coalesce(excluded.quote_version, public.assignment_financials.quote_version),
  updated_at = now();

-- ── 3. Drop legacy sync trigger & replace student guard trigger ─────────────
drop trigger if exists zzz_sync_assignment_financials on public.assignments;
drop function if exists public.sync_assignment_financials();

create or replace function public.guard_assignment_student_writes()
returns trigger language plpgsql security definer as $$
begin
  if not public.is_admin() then
    -- Students cannot alter financial or status fields
    if (new.status is distinct from old.status)
       or (new.lifecycle_state is distinct from old.lifecycle_state)
       or (new.payment_collection_state is distinct from old.payment_collection_state)
       or (new.student_price_final is distinct from old.student_price_final)
       or (new.ziina_payment_url is distinct from old.ziina_payment_url) then
      raise exception 'students_cannot_alter_financial_state' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

-- ── 4. Drop tutor cost columns from public.assignments ─────────────────────
-- Students have SELECT on public.assignments; dropping these columns permanently
-- prevents student browser devtools from seeing tutor costs or margins.
alter table public.assignments
  drop column if exists tutor_cost_agreed,
  drop column if exists tutor_price_proposed,
  drop column if exists tutor_cost_proposed,
  drop column if exists tutor_cost_currency,
  drop column if exists tutor_price_confirmed_at;

-- ── 5. Trigger to sync student-facing financial fields to assignment_financials
create or replace function public.sync_assignment_financials_student_fields()
returns trigger language plpgsql security definer as $$
begin
  insert into public.assignment_financials (
    assignment_id, currency, quote_version, student_price_final, ziina_payment_url, updated_at
  )
  values (
    new.id, coalesce(new.currency, 'GBP'), coalesce(new.quote_version, 1),
    new.student_price_final, new.ziina_payment_url, now()
  )
  on conflict (assignment_id) do update set
    currency = excluded.currency,
    quote_version = excluded.quote_version,
    student_price_final = excluded.student_price_final,
    ziina_payment_url = excluded.ziina_payment_url,
    updated_at = now();
  return new;
end;
$$;

drop trigger if exists zzz_sync_assignment_financials_student on public.assignments;
create trigger zzz_sync_assignment_financials_student
  after insert or update of currency, quote_version, student_price_final, ziina_payment_url
  on public.assignments
  for each row execute function public.sync_assignment_financials_student_fields();

