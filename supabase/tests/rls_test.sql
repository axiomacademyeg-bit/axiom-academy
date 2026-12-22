-- RLS test suite. Run after migrations + seed:
--   psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls_test.sql
-- Everything runs in one transaction and is rolled back. Any failed expectation aborts with an error.

begin;

create schema tests;
grant usage on schema tests to anon, authenticated;

-- Impersonate a user exactly like PostgREST does: switch role + set JWT claims.
create function tests.login(p_role text, p_sub uuid default null) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_sub, 'role', p_role)::text, true);
  execute format('set local role %I', p_role);
end $$;

create function tests.eq(actual bigint, expected bigint, label text) returns void language plpgsql as $$
begin
  if actual is distinct from expected then
    raise exception 'FAIL: % (expected %, got %)', label, expected, actual;
  end if;
  raise notice 'ok  %', label;
end $$;

-- Passes when the statement is rejected (permission / RLS / check violation).
create function tests.denied(stmt text, label text) returns void language plpgsql as $$
begin
  begin
    execute stmt;
  exception when others then
    raise notice 'ok  % (rejected: %)', label, sqlerrm;
    return;
  end;
  raise exception 'FAIL: % was allowed', label;
end $$;

-- Number of rows a write actually touched (0 = silently filtered by RLS).
create function tests.affected(stmt text) returns bigint language plpgsql as $$
declare n bigint;
begin
  execute stmt;
  get diagnostics n = row_count;
  return n;
end $$;

grant execute on all functions in schema tests to anon, authenticated;

-- Test-only storage objects matching the seeded files row (inserted as superuser).
insert into storage.objects (bucket_id, name) values
  ('student-materials', '00000000-0000-0000-0000-0000000000c1/10000000-0000-0000-0000-000000000001/20000000-0000-0000-0000-000000000001.pdf');

\set admin    '''00000000-0000-0000-0000-0000000000a1'''
\set tutor    '''00000000-0000-0000-0000-0000000000b1'''
\set student1 '''00000000-0000-0000-0000-0000000000c1'''
\set student2 '''00000000-0000-0000-0000-0000000000c2'''

-- ════════════ anon (public website) ════════════
select tests.login('anon');
select tests.eq(tests.affected($$insert into public.leads (name, phone, subject) values ('Web Visitor', '+97400000000', 'Physics')$$), 1, 'anon can submit an inquiry');
select tests.denied($$select * from public.leads$$, 'anon cannot read leads');
select tests.denied($$insert into public.leads (name, status) values ('x', 'paid')$$, 'anon cannot set lead status');
select tests.denied($$insert into public.leads (name, notes) values ('x', 'vip')$$, 'anon cannot set lead notes');
select tests.denied($$select * from public.profiles$$, 'anon cannot read profiles');
select tests.denied($$select * from public.files$$, 'anon cannot read files');
select tests.denied($$select * from storage.objects$$, 'anon cannot read storage');
reset role;

-- ════════════ student 1 (Omar) ════════════
select tests.login('authenticated', :student1);
select tests.eq((select count(*) from public.profiles), 1, 'student1 sees only own profile');
select tests.eq((select count(*) from public.subjects), 1, 'student1 sees only own subjects');
select tests.eq((select count(*) from public.files), 1, 'student1 sees only own files');
select tests.eq((select count(*) from public.sessions), 1, 'student1 sees only own sessions');
select tests.eq((select count(*) from public.payments), 1, 'student1 sees only own payments');
select tests.eq((select count(*) from public.follow_ups), 0, 'student1 sees no follow-ups');
select tests.eq((select count(*) from public.leads), 0, 'student1 cannot read leads');
select tests.eq((select count(*) from storage.objects where bucket_id = 'student-materials'), 1, 'student1 sees own storage object');

select tests.denied($$update public.profiles set role = 'admin' where id = auth.uid()$$, 'student1 cannot promote self');
select tests.eq(tests.affected($$update public.profiles set phone = '+97411111111' where id = auth.uid()$$), 1, 'student1 can edit own phone');
select tests.eq(tests.affected($$update public.profiles set full_name = 'hacked' where id = '00000000-0000-0000-0000-0000000000c2'$$), 0, 'student1 cannot edit student2 profile');

select tests.eq(tests.affected($$insert into public.subjects (id, student_id, title) values ('10000000-0000-0000-0000-0000000000f1', auth.uid(), 'Dynamics')$$), 1, 'student1 adds own subject');
select tests.denied($$insert into public.subjects (student_id, title) values ('00000000-0000-0000-0000-0000000000c2', 'Planted')$$, 'student1 cannot add subject for student2');

-- valid upload flow: files row first, then the object with the exact same path
select tests.eq(tests.affected($$insert into public.files (id, subject_id, student_id, original_name, storage_path, mime_type, size)
  values ('20000000-0000-0000-0000-0000000000f1', '10000000-0000-0000-0000-0000000000f1', auth.uid(), 'my notes (final).docx',
  '00000000-0000-0000-0000-0000000000c1/10000000-0000-0000-0000-0000000000f1/20000000-0000-0000-0000-0000000000f1.docx',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 1000)$$), 1, 'student1 registers a file');
select tests.eq(tests.affected($$insert into storage.objects (bucket_id, name) values ('student-materials',
  '00000000-0000-0000-0000-0000000000c1/10000000-0000-0000-0000-0000000000f1/20000000-0000-0000-0000-0000000000f1.docx')$$), 1, 'student1 uploads to own folder');

select tests.denied($$insert into public.files (subject_id, student_id, original_name, storage_path, mime_type, size)
  values ('10000000-0000-0000-0000-000000000001', auth.uid(), 'x.pdf', '00000000-0000-0000-0000-0000000000c1/10000000-0000-0000-0000-000000000001/../../evil.pdf', 'application/pdf', 10)$$,
  'file path must be <student>/<subject>/<file_id>.<ext>');
select tests.denied($$insert into public.files (id, subject_id, student_id, original_name, storage_path, mime_type, size)
  values ('20000000-0000-0000-0000-0000000000f2', '10000000-0000-0000-0000-000000000001', auth.uid(), 'x.exe',
  '00000000-0000-0000-0000-0000000000c1/10000000-0000-0000-0000-000000000001/20000000-0000-0000-0000-0000000000f2.exe', 'application/x-msdownload', 10)$$,
  'disallowed file type rejected');
select tests.denied($$insert into public.files (id, subject_id, student_id, original_name, storage_path, mime_type, size)
  values ('20000000-0000-0000-0000-0000000000f3', '10000000-0000-0000-0000-000000000001', auth.uid(), 'big.pdf',
  '00000000-0000-0000-0000-0000000000c1/10000000-0000-0000-0000-000000000001/20000000-0000-0000-0000-0000000000f3.pdf', 'application/pdf', 52428801)$$,
  'file over 50 MB rejected');
select tests.denied($$insert into public.files (id, subject_id, student_id, original_name, storage_path, mime_type, size)
  values ('20000000-0000-0000-0000-0000000000f4', '10000000-0000-0000-0000-000000000002', auth.uid(), 'x.pdf',
  '00000000-0000-0000-0000-0000000000c1/10000000-0000-0000-0000-000000000002/20000000-0000-0000-0000-0000000000f4.pdf', 'application/pdf', 10)$$,
  'student1 cannot attach file to student2 subject');
select tests.denied($$insert into storage.objects (bucket_id, name) values ('student-materials',
  '00000000-0000-0000-0000-0000000000c2/10000000-0000-0000-0000-000000000002/anything.pdf')$$, 'student1 cannot upload into student2 folder');
select tests.denied($$insert into storage.objects (bucket_id, name) values ('student-materials',
  '00000000-0000-0000-0000-0000000000c1/10000000-0000-0000-0000-000000000001/unregistered.pdf')$$, 'upload without a files row rejected');

select tests.denied($$insert into public.sessions (student_id, starts_at) values (auth.uid(), now())$$, 'student1 cannot book sessions directly');
select tests.denied($$insert into public.payments (student_id, package, amount) values (auth.uid(), 'free', 0)$$, 'student1 cannot create payments');
select tests.eq(tests.affected($$update public.payments set status = 'paid'$$), 0, 'student1 cannot mark payments paid');
reset role;

-- ════════════ student 2 (Layla) ════════════
select tests.login('authenticated', :student2);
select tests.eq((select count(*) from public.profiles), 1, 'student2 sees only own profile');
select tests.eq((select count(*) from public.subjects), 1, 'student2 sees only own subjects');
select tests.eq((select count(*) from public.files), 0, 'student2 sees none of student1 files');
select tests.eq((select count(*) from public.sessions), 1, 'student2 sees only own sessions');
select tests.eq((select count(*) from public.payments), 1, 'student2 sees only own payments');
select tests.eq((select count(*) from storage.objects), 0, 'student2 cannot see student1 storage objects');
select tests.eq(tests.affected($$delete from public.subjects where student_id = '00000000-0000-0000-0000-0000000000c1'$$), 0, 'student2 cannot delete student1 subjects');
select tests.eq(tests.affected($$delete from storage.objects$$), 0, 'student2 cannot delete student1 objects');
reset role;

-- ════════════ tutor (Sara → assigned to Omar only) ════════════
select tests.login('authenticated', :tutor);
select tests.eq((select count(*) from public.profiles), 1, 'tutor sees only self (students come through the tutor function)');
select tests.eq((select count(*) from public.subjects), 0, 'tutor has no direct access to subjects');
select tests.eq((select count(*) from public.files where student_id = '00000000-0000-0000-0000-0000000000c2'), 0, 'tutor cannot see unassigned student files');
select tests.eq((select count(*) from storage.objects), 0, 'tutor has no direct access to student storage');
select tests.eq((select count(*) from public.sessions), 0, 'tutor cannot read session rows (they carry price and payment)');
select tests.eq((select count(*) from public.payments), 0, 'tutor sees no payments');
select tests.eq((select count(*) from public.leads), 0, 'tutor cannot read leads');
select tests.eq(tests.affected($$update public.sessions set notes = 'Covered entropy', recording_url = 'https://rec.example/1'$$), 0, 'tutor cannot write session rows');
select tests.eq(tests.affected($$update public.sessions set student_id = '00000000-0000-0000-0000-0000000000c2'$$), 0, 'tutor cannot reassign a session');
select tests.denied($$update public.profiles set role = 'admin' where id = auth.uid()$$, 'tutor cannot promote self');
reset role;

-- ════════════ admin ════════════
select tests.login('authenticated', :admin);
select tests.eq((select count(*) from public.profiles), 4, 'admin sees all profiles');
select tests.eq((select count(*) from public.leads), 4, 'admin sees all leads (incl. anon one)');
select tests.eq((select count(*) from public.subjects), 3, 'admin sees all subjects');
select tests.eq((select count(*) from public.sessions), 2, 'admin sees all sessions');
select tests.eq((select count(*) from public.payments), 2, 'admin sees all payments');
select tests.eq((select count(*) from public.follow_ups), 2, 'admin sees all follow-ups');
select tests.eq((select count(*) from storage.objects), 2, 'admin reads all storage');
select tests.eq(tests.affected($$update public.leads set status = 'contacted' where status = 'new'$$), 2, 'admin moves leads through pipeline');
select tests.eq(tests.affected($$update public.profiles set role = 'tutor' where id = '00000000-0000-0000-0000-0000000000c2'$$), 1, 'admin can change roles');
select tests.eq(tests.affected($$insert into public.sessions (student_id, tutor_id, starts_at) values ('00000000-0000-0000-0000-0000000000c2', '00000000-0000-0000-0000-0000000000b1', now())$$), 1, 'admin books sessions');
reset role;

-- ════════════ signup can't smuggle a role ════════════
insert into auth.users (id, email, raw_user_meta_data) values ('00000000-0000-0000-0000-0000000000d1', 'sneaky@test', '{"role":"admin","full_name":"Sneaky"}');
select tests.eq((select count(*) from public.profiles where id = '00000000-0000-0000-0000-0000000000d1' and role = 'student'), 1, 'new signup is always student, metadata role ignored');

-- ════════════ staff invites ════════════
select tests.login('authenticated', :student1);
select tests.denied($$insert into public.staff_invites (email, role) values ('me@evil.test', 'admin')$$, 'student cannot create staff invites');
select tests.eq((select count(*) from public.staff_invites), 0, 'student cannot read staff invites');
reset role;

select tests.login('authenticated', :tutor);
select tests.denied($$insert into public.staff_invites (email, role) values ('friend@evil.test', 'admin')$$, 'tutor cannot create staff invites');
reset role;

select tests.login('authenticated', :admin);
select tests.eq(tests.affected($$insert into public.staff_invites (email, role) values ('  New.Tutor@Axiom.test ', 'tutor')$$), 1, 'admin invites a tutor (email normalised)');
select tests.denied($$insert into public.staff_invites (email, role) values ('kid@axiom.test', 'student')$$, 'invites are only for tutor/admin');
reset role;

insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000e1', 'new.tutor@axiom.test');
select tests.eq((select count(*) from public.profiles where id = '00000000-0000-0000-0000-0000000000e1' and role = 'tutor'), 1, 'invited email signs up as tutor');
select tests.eq((select count(*) from public.staff_invites where email = 'new.tutor@axiom.test' and accepted_at is not null), 1, 'invite marked accepted');

insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000e2', 'late@axiom.test');
select tests.login('authenticated', :admin);
select tests.eq(tests.affected($$insert into public.staff_invites (email, role) values ('late@axiom.test', 'admin')$$), 1, 'admin invites an existing student');
reset role;
select tests.eq((select count(*) from public.profiles where id = '00000000-0000-0000-0000-0000000000e2' and role = 'admin'), 1, 'existing student promoted by invite');

-- ════════════ booking (flexible: any future time, no seat limit) ════════════
select tests.login('authenticated', :student1);
select tests.eq(tests.affected($$insert into public.sessions (id, student_id, subject_id, starts_at, duration, status, request_note, student_timezone)
  values ('40000000-0000-0000-0000-000000000001', auth.uid(), '10000000-0000-0000-0000-000000000001', now() + interval '3 days', 60, 'requested', 'Chapter 4 problems', 'Africa/Cairo')$$), 1, 'student books any future time');
select tests.eq(tests.affected($$insert into public.sessions (student_id, starts_at, duration, status) values (auth.uid(), date_trunc('day', now() + interval '2 days') + interval '3 hours 10 minutes', 45, 'requested')$$), 1, 'any hour/minute and duration is accepted (03:10, 45 min)');
select tests.eq(tests.affected($$insert into public.sessions (student_id, starts_at, duration, status) values (auth.uid(), now() + interval '20 minutes', 60, 'requested')$$), 1, 'short notice is accepted');
select tests.eq(tests.affected($$insert into public.sessions (student_id, starts_at, duration, status) values (auth.uid(), now() + interval '200 days', 60, 'requested')$$), 1, 'far-future booking is accepted');
select tests.denied($$insert into public.sessions (student_id, starts_at, duration, status) values (auth.uid(), now() - interval '1 hour', 60, 'requested')$$, 'booking in the past rejected');
select tests.denied($$insert into public.sessions (student_id, starts_at, duration, status) values (auth.uid(), now() + interval '1 day', 5, 'requested')$$, 'absurd duration rejected');
select tests.denied($$insert into public.sessions (student_id, tutor_id, starts_at, duration, status) values (auth.uid(), '00000000-0000-0000-0000-0000000000b1', now() + interval '1 day', 60, 'requested')$$, 'student cannot pick their own tutor');
select tests.denied($$insert into public.sessions (student_id, starts_at, duration, status) values (auth.uid(), now() + interval '1 day', 60, 'scheduled')$$, 'student cannot self-confirm a session');
select tests.denied($$insert into public.sessions (student_id, starts_at, duration, status) values ('00000000-0000-0000-0000-0000000000c2', now() + interval '1 day', 60, 'requested')$$, 'student cannot book for someone else');
select tests.eq(tests.affected($$insert into public.files (id, subject_id, student_id, session_id, original_name, storage_path, mime_type, size)
  values ('20000000-0000-0000-0000-0000000000a1', '10000000-0000-0000-0000-000000000001', auth.uid(), '40000000-0000-0000-0000-000000000001', 'past paper.pdf',
  '00000000-0000-0000-0000-0000000000c1/10000000-0000-0000-0000-000000000001/20000000-0000-0000-0000-0000000000a1.pdf', 'application/pdf', 5000)$$), 1, 'student attaches a file to their booking');
select tests.denied($$update public.sessions set status = 'scheduled' where id = '40000000-0000-0000-0000-000000000001'$$, 'student cannot confirm their own request');
select tests.denied($$update public.sessions set starts_at = starts_at + interval '1 hour', status = 'cancelled' where id = '40000000-0000-0000-0000-000000000001'$$, 'student cannot move a booking');
reset role;

select tests.login('authenticated', :student2);
select tests.eq(tests.affected($$insert into public.sessions (student_id, starts_at, duration, status)
  select auth.uid(), now() + interval '3 days' + g * interval '0 seconds', 60, 'requested' from generate_series(1, 5) g$$), 5, 'many students/requests can share the same time (no seat or request limit)');
select tests.denied($$insert into public.files (subject_id, student_id, session_id, original_name, storage_path, mime_type, size, id)
  values ('10000000-0000-0000-0000-000000000002', auth.uid(), '40000000-0000-0000-0000-000000000001', 'x.pdf',
  '00000000-0000-0000-0000-0000000000c2/10000000-0000-0000-0000-000000000002/20000000-0000-0000-0000-0000000000a2.pdf', 'application/pdf', 10, '20000000-0000-0000-0000-0000000000a2')$$,
  'student cannot attach files to someone else''s booking');
select tests.eq(tests.affected($$update public.sessions set status = 'cancelled' where id = '40000000-0000-0000-0000-000000000001'$$), 0, 'student cannot cancel someone else''s booking');
select tests.eq((select count(*) from public.sessions where id = '40000000-0000-0000-0000-000000000001'), 0, 'student cannot see someone else''s booking');
reset role;

select tests.login('authenticated', :student1);
select tests.eq(tests.affected($$update public.sessions set status = 'cancelled' where id = '40000000-0000-0000-0000-000000000001'$$), 1, 'student cancels own request');
reset role;

select tests.login('authenticated', :admin);
select tests.denied($$update public.sessions set status = 'scheduled', tutor_id = '00000000-0000-0000-0000-0000000000b1', zoom_link = 'https://zoom.us/j/1'
  where student_id = '00000000-0000-0000-0000-0000000000c1' and status = 'requested'$$, 'admin cannot confirm by editing the row; approval goes through coordinate_session');
reset role;

select tests.login('authenticated', :student1);
select tests.eq((select count(*) from pg_proc where proname = 'my_tutors'), 0, 'no function gives a student their tutor''s name');
select tests.eq((select count(*) from public.profiles where id = '00000000-0000-0000-0000-0000000000b1'), 0, 'student still cannot read tutor profile row (email/phone)');
reset role;

-- ════════════ deleting a subject that has bookings ════════════
select tests.login('authenticated', :student1);
select tests.eq(tests.affected($$delete from public.subjects where id = '10000000-0000-0000-0000-000000000001'$$), 1, 'student deletes a subject that has sessions');
select tests.eq((select count(*) from public.sessions where student_id = auth.uid() and subject_id = '10000000-0000-0000-0000-000000000001'), 0, 'its sessions are kept with the subject cleared');
reset role;
select set_config('request.jwt.claims', '{}', true);  -- act as the service role for test setup
select set_config('academy.approving_admin', '00000000-0000-0000-0000-0000000000a1', true);
insert into public.sessions (id, student_id, subject_id, starts_at, status, admin_approval_status, admin_approved_by, admin_approved_at, admin_approval_revision, lifecycle_state, schedule_state, payment_state, free_reason)
  values ('40000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000c1', '10000000-0000-0000-0000-0000000000f1', now() + interval '5 days', 'scheduled', 'APPROVED', '00000000-0000-0000-0000-0000000000a1', now(), 1, 'CONFIRMED', 'confirmed', 'free', 'RLS fixture');
select set_config('academy.approving_admin', '', true);
select tests.login('authenticated', :student1);
select tests.denied($$update public.sessions set subject_id = null where id = '40000000-0000-0000-0000-0000000000d1'$$, 'student still cannot edit subject on a session directly');
reset role;

-- ════════════ WhatsApp workflow: share links + new-request email ════════════
select tests.login('authenticated', :admin);
select tests.eq(tests.affected($$insert into public.share_links (token, session_id, payload) select '50000000-0000-0000-0000-000000000001', id, '{"subject":"Thermo"}' from public.sessions limit 1$$), 1, 'admin creates a share link');
reset role;
select tests.login('authenticated', :student1);
select tests.eq((select count(*) from public.share_links), 0, 'students cannot list share links');
select tests.denied($$insert into public.share_links (session_id, payload) select id, '{}' from public.sessions where student_id = auth.uid() limit 1$$, 'students cannot create share links');
reset role;
select tests.login('anon');
select tests.eq((select count(*) from public.shared_session('50000000-0000-0000-0000-000000000001') x where x->>'subject' = 'Thermo'), 1, 'anyone with the token can open the shared page');
select tests.eq((select count(*) from public.shared_session('50000000-0000-0000-0000-0000000000ff') x where x is not null), 0, 'a wrong token returns nothing');
select tests.denied($$select * from public.share_links$$, 'anon cannot list share links');
reset role;
update public.share_links set expires_at = now() - interval '1 minute' where token = '50000000-0000-0000-0000-000000000001';
select tests.login('anon');
select tests.eq((select count(*) from public.shared_session('50000000-0000-0000-0000-000000000001') x where x is not null), 0, 'expired link returns nothing');
reset role;

select set_config('request.jwt.claims', '{}', true);
insert into vault.decrypted_secrets values ('resend_api_key', 're_test_key');
delete from net.calls;
select tests.login('authenticated', :student1);
select tests.eq(tests.affected($$insert into public.sessions (student_id, subject_id, starts_at, duration, status, student_timezone, request_note)
  values (auth.uid(), '10000000-0000-0000-0000-0000000000f1', now() + interval '2 days', 60, 'requested', 'Asia/Qatar', 'Help with ch.4')$$), 1, 'booking with email configured');
reset role;
select tests.eq((select count(*) from net.calls where url = 'https://api.resend.com/emails' and body->>'subject' like 'New request: %' and body->'to' ? 'admin@axiom.test'), 1, 'admins are emailed about the new request');
select tests.eq((select count(*) from net.calls where body->>'html' like '%Qatar (student)%'), 1, 'email shows the student''s own time');
delete from vault.decrypted_secrets;
select tests.login('authenticated', :student1);
select tests.eq(tests.affected($$insert into public.sessions (student_id, starts_at, duration, status) values (auth.uid(), now() + interval '3 days', 60, 'requested')$$), 1, 'booking still works when email is not configured');
reset role;

-- ════════════ Students edit a pending request ════════════
reset role;
select set_config('request.jwt.claims', '{}', true);
insert into public.sessions (id, student_id, subject_id, starts_at, duration, status)
  values ('40000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000c1', '10000000-0000-0000-0000-0000000000f1', now() + interval '6 days', 60, 'requested');
select tests.login('authenticated', :student1);
select tests.eq(tests.affected($$update public.sessions set starts_at = now() + interval '8 days', duration = 90, request_note = 'Moved, please' where id = '40000000-0000-0000-0000-0000000000e1'$$), 1, 'student edits time, length and note of own request');
select tests.denied($$update public.sessions set starts_at = now() - interval '1 day' where id = '40000000-0000-0000-0000-0000000000e1'$$, 'student cannot move a request into the past');
select tests.denied($$update public.sessions set zoom_link = 'https://evil.example' where id = '40000000-0000-0000-0000-0000000000e1'$$, 'student cannot set the Zoom link on a request');
select tests.denied($$update public.sessions set tutor_id = '00000000-0000-0000-0000-0000000000b1' where id = '40000000-0000-0000-0000-0000000000e1'$$, 'student cannot pick the tutor on a request');
select tests.denied($$update public.sessions set status = 'scheduled' where id = '40000000-0000-0000-0000-0000000000e1'$$, 'student cannot approve own request');
select tests.denied($$update public.sessions set subject_id = '10000000-0000-0000-0000-000000000002' where id = '40000000-0000-0000-0000-0000000000e1'$$, 'student cannot attach someone else''s subject');
reset role;
select set_config('request.jwt.claims', '{}', true);
select set_config('academy.approving_admin', '00000000-0000-0000-0000-0000000000a1', true);
update public.sessions set status = 'scheduled', admin_approval_status = 'APPROVED', admin_approved_by = '00000000-0000-0000-0000-0000000000a1', admin_approved_at = now(), admin_approval_revision = 1 where id = '40000000-0000-0000-0000-0000000000e1';
select set_config('academy.approving_admin', '', true);
select tests.login('authenticated', :student1);
select tests.denied($$update public.sessions set starts_at = now() + interval '9 days' where id = '40000000-0000-0000-0000-0000000000e1'$$, 'confirmed sessions are locked for students');
reset role;

-- ════════════ Reusing My-materials files on a booking ════════════
select tests.login('authenticated', :student1);
select tests.eq(tests.affected($$insert into public.session_files (session_id, file_id) values ('40000000-0000-0000-0000-0000000000e1', '20000000-0000-0000-0000-0000000000f1')$$), 1, 'student attaches an existing file to own booking');
select tests.eq((select count(*) from public.session_files where session_id = '40000000-0000-0000-0000-0000000000e1'), 1, 'student sees the attachment');
reset role;
select tests.login('authenticated', :student2);
select tests.eq((select count(*) from public.session_files), 0, 'other students cannot see it');
select tests.denied($$insert into public.session_files (session_id, file_id) values ('40000000-0000-0000-0000-0000000000e1', '20000000-0000-0000-0000-0000000000f1')$$, 'others cannot attach to someone else''s booking');
reset role;
select set_config('request.jwt.claims', '{}', true);
insert into public.files (id, subject_id, student_id, original_name, storage_path, mime_type, size)
  values ('20000000-0000-0000-0000-0000000000c2', '10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000c2', 'theirs.pdf',
          '00000000-0000-0000-0000-0000000000c2/10000000-0000-0000-0000-000000000002/20000000-0000-0000-0000-0000000000c2.pdf', 'application/pdf', 10);
select tests.login('authenticated', :student1);
select tests.denied($$insert into public.session_files (session_id, file_id) values ('40000000-0000-0000-0000-0000000000e1', '20000000-0000-0000-0000-0000000000c2')$$, 'student cannot attach someone else''s file');
select tests.eq(tests.affected($$delete from public.session_files where session_id = '40000000-0000-0000-0000-0000000000e1'$$), 1, 'student detaches own attachment');
reset role;

-- ════════════ Materials on Google Drive ════════════
select tests.login('authenticated', :student1);
select tests.denied($$insert into public.files (subject_id, student_id, original_name, storage_path, mime_type, size)
  values ('10000000-0000-0000-0000-0000000000f1', auth.uid(), 'x.pdf', 'drive:1AbCdEfGhIjKlMnOp', 'application/pdf', 10)$$, 'students cannot write Drive rows directly (only the server can)');
reset role;
select set_config('request.jwt.claims', '{}', true);
select tests.eq(tests.affected($$insert into public.files (subject_id, student_id, original_name, storage_path, mime_type, size)
  values ('10000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000c1', 'x.pdf', 'drive:1AbCdEfGhIjKlMnOp', 'application/pdf', 10)$$), 1, 'server records a Drive file');
select tests.denied($$insert into public.files (subject_id, student_id, original_name, storage_path, mime_type, size)
  values ('10000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000c1', 'y.pdf', 'drive:bad id!', 'application/pdf', 10)$$, 'malformed Drive ids are rejected');

-- ════════════ Assignments & relayed messages ════════════
select tests.login('authenticated', :student1);
select tests.eq(tests.affected($$insert into public.assignments (id, student_id, title) values ('a0000000-0000-0000-0000-000000000001', auth.uid(), 'Essay')$$), 1, 'student requests an assignment');
select tests.denied($$insert into public.assignments (student_id, title) values ('00000000-0000-0000-0000-0000000000c2', 'Not mine')$$, 'student cannot request for someone else');
select tests.denied($$insert into public.assignments (student_id, title, tutor_id) values (auth.uid(), 'Pick tutor', '00000000-0000-0000-0000-0000000000b1')$$, 'student cannot pick a tutor');
select tests.denied($$insert into public.assignments (student_id, title, lifecycle_state) values (auth.uid(), 'Skip', 'TUTOR_OFFERED')$$, 'student cannot skip the request step');
reset role;
select set_config('request.jwt.claims', '{}', true);
insert into public.assignment_messages (id, assignment_id, sender, body, moderation, to_party) values
  ('a1000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'tutor', 'ok question', 'clean', 'student'),
  ('a1000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'tutor', null, 'held', 'student'),
  ('a1000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'student', 'my reply', 'held', 'tutor'),
  ('a1000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000001', 'team', 'to tutor only', 'clean', 'tutor');
insert into public.assignment_messages (assignment_id, sender, body, moderation, to_party, auto_answered) values ('a0000000-0000-0000-0000-000000000001', 'tutor', 'word count?', 'clean', 'student', true);
insert into public.message_reviews (message_id, original, reason) values ('a1000000-0000-0000-0000-000000000002', 'call me 01001234567', 'phone');
select tests.login('authenticated', :student1);
select tests.eq((select count(*) from public.assignment_messages), 2, 'student sees clean tutor messages and own messages, not held or AI-answered ones');
select tests.eq((select count(*) from public.message_reviews), 0, 'student never sees originals');
select tests.eq(tests.affected($$update public.assignment_messages set body = 'x'$$), 0, 'student cannot edit messages');
select tests.eq(tests.affected($$update public.assignments set status = 'cancelled' where id = 'a0000000-0000-0000-0000-000000000001'$$), 1, 'student cancels own request');
reset role;
select tests.login('authenticated', :student2);
select tests.eq((select count(*) from public.assignments), 0, 'other students see no assignments');
select tests.eq((select count(*) from public.assignment_messages), 0, 'other students see no messages');
reset role;
select tests.login('authenticated', :tutor);
select tests.eq((select count(*) from public.assignments), 0, 'tutors have no portal access to assignments');
reset role;
select tests.login('authenticated', :admin);
select tests.eq((select count(*) from public.message_reviews), 1, 'admin reads originals');
select tests.eq((select count(*) from public.assignment_messages), 5, 'admin reads every message');
reset role;

-- ════════════ WhatsApp linking ════════════
select tests.login('authenticated', :student1);
select tests.denied($$update public.profiles set wa_user_id = 'EG.1' where id = auth.uid()$$, 'students cannot set their WhatsApp id');
select tests.denied($$update public.profiles set wa_link_code = '123456' where id = auth.uid()$$, 'students cannot create link codes');
reset role;
select tests.login('authenticated', :admin);
select tests.eq(tests.affected($$update public.profiles set wa_link_code = '654321', wa_link_code_at = now() where id = '00000000-0000-0000-0000-0000000000b1'$$), 1, 'admin creates a link code');
select tests.denied($$update public.profiles set wa_user_id = 'EG.2' where id = '00000000-0000-0000-0000-0000000000b1'$$, 'even admins cannot set the id by hand');
reset role;

-- ════════════ In-app account deletion ════════════
select tests.login('anon');
select tests.denied($$select public.delete_my_account()$$, 'anon cannot call account deletion');
reset role;
select tests.login('authenticated', :tutor);
select tests.denied($$select public.delete_my_account()$$, 'staff cannot self-delete');
reset role;
select tests.login('authenticated', :admin);
select tests.denied($$select public.delete_my_account()$$, 'admin cannot self-delete');
reset role;
-- System pulse strip: admins only.
select tests.login('authenticated', :student1);
select tests.denied($$select public.system_pulse()$$, 'student cannot read the system pulse');
reset role;
select tests.login('authenticated', :admin);
select tests.eq((select (public.system_pulse()->>'errors_15m')::int), 0, 'admin reads the system pulse');
reset role;
-- Zoom capacity: students see busy times only; licences are admin-only.
insert into public.zoom_busy (meeting_id, host_id, starts_at, ends_at) select 'zt-1', id, now() + interval '300 days', now() + interval '300 days 1 hour' from public.zoom_hosts where zoom_user_id = 'me';
select tests.login('authenticated', :student1);
select tests.eq((select count(*) from public.zoom_hosts), 0::bigint, 'student cannot see Zoom licences');
select tests.eq((select count(*) from public.zoom_busy), 0::bigint, 'student cannot read the Zoom mirror');
select tests.denied($$insert into public.zoom_hosts (label, zoom_user_id) values ('x', 'x@y.z')$$, 'student cannot add a Zoom licence');
select tests.eq((select (public.zoom_busy_times(now(), now() + interval '7 days')->>'capacity')::int), 1, 'one licence by default');
select tests.eq((select json_array_length(public.zoom_busy_times(now() + interval '299 days', now() + interval '301 days')->'busy')), 1, 'student sees the busy window, no details');
reset role;
select tests.login('authenticated', :admin);
insert into public.zoom_hosts (label, zoom_user_id, priority) values ('Zoom 2', 'second@example.com', 110);
select tests.eq((select (public.zoom_busy_times(now(), now() + interval '7 days')->>'capacity')::int), 2, 'a second licence doubles capacity');
update public.zoom_hosts set active = false where zoom_user_id = 'second@example.com';
select tests.eq(public.zoom_capacity(), 1, 'a switched-off licence does not count');
reset role;

select tests.login('authenticated', :student1);
select public.delete_my_account();
reset role;
select tests.eq((select count(*) from auth.users where id = :student1), 0, 'student deletes own login');
select tests.eq((select count(*) from public.profiles where id = :student1), 0, 'their profile is gone');
select tests.eq((select count(*) from public.subjects where student_id = :student1), 0, 'their subjects are gone');
select tests.eq((select count(*) from auth.users where id = :admin), 1, 'other accounts are untouched');

\echo ALL RLS TESTS PASSED
rollback;
