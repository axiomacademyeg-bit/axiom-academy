-- Local seed data (runs after migrations on `supabase db reset`). Never run against production.
-- Users: 1 admin, 1 tutor, 2 students. Log in locally with magic link; emails appear in Inbucket (http://127.0.0.1:54324).

do $$
declare
  u record;
begin
  for u in
    select * from (values
      ('00000000-0000-0000-0000-0000000000a1'::uuid, 'admin@axiom.test',    'Axiom Admin'),
      ('00000000-0000-0000-0000-0000000000b1'::uuid, 'tutor@axiom.test',    'Sara Tutor'),
      ('00000000-0000-0000-0000-0000000000c1'::uuid, 'student1@axiom.test', 'Omar Student'),
      ('00000000-0000-0000-0000-0000000000c2'::uuid, 'student2@axiom.test', 'Layla Student')
    ) as t(id, email, full_name)
  loop
    insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                            raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    values ('00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated', u.email,
            crypt('password123', gen_salt('bf')), now(),
            '{"provider":"email","providers":["email"]}', jsonb_build_object('full_name', u.full_name), now(), now())
    on conflict (id) do nothing;

    insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    values (gen_random_uuid(), u.id, u.id::text,
            jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true),
            'email', now(), now(), now())
    on conflict do nothing;
  end loop;
end $$;

-- The signup trigger made everyone a student; promote staff here (seed runs as postgres, so the role guard allows it).
update public.profiles set role = 'admin', admin_role = 'OWNER' where id = '00000000-0000-0000-0000-0000000000a1';
update public.profiles set role = 'tutor' where id = '00000000-0000-0000-0000-0000000000b1';
update public.profiles set country = 'Qatar', university = 'Qatar University', major = 'Mechanical Engineering', phone = '+97455500001'
  where id = '00000000-0000-0000-0000-0000000000c1';
update public.profiles set country = 'Kuwait', university = 'Kuwait University', major = 'Finance', phone = '+96555500002'
  where id = '00000000-0000-0000-0000-0000000000c2';

-- Sara tutors Omar only.
insert into public.tutor_students (tutor_id, student_id)
values ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000c1');

insert into public.subjects (id, student_id, title, course_code, university) values
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c1', 'Thermodynamics', 'MECH 301', 'Qatar University'),
  ('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000c2', 'Corporate Finance', 'FIN 210', 'Kuwait University');

insert into public.files (id, subject_id, student_id, original_name, storage_path, mime_type, size) values
  ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c1',
   'Week 3 – entropy notes.pdf',
   '00000000-0000-0000-0000-0000000000c1/10000000-0000-0000-0000-000000000001/20000000-0000-0000-0000-000000000001.pdf',
   'application/pdf', 248000);

-- The approval gate only accepts APPROVED rows while an admin approval is being recorded.
select set_config('academy.approving_admin', '00000000-0000-0000-0000-0000000000a1', false);

insert into public.sessions (
  student_id, tutor_id, subject_id, starts_at, duration, status,
  admin_approval_status, admin_approved_by, admin_approved_at, admin_approval_revision,
  lifecycle_state, schedule_state, zoom_link, payment_state, free_reason
) values
  ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000b1', '10000000-0000-0000-0000-000000000001',
   now() + interval '2 days', 60, 'scheduled',
   'APPROVED', '00000000-0000-0000-0000-0000000000a1', now(), 1,
   'CONFIRMED', 'confirmed', 'https://zoom.us/j/0000000000', 'free', 'Local seed fixture'),
  ('00000000-0000-0000-0000-0000000000c2', null, '10000000-0000-0000-0000-000000000002',
   now() + interval '3 days', 90, 'requested',
   'PENDING', null, null, null,
   'AWAITING_ADMIN_ASSIGNMENT', 'awaiting_tutor', null, 'none', null);

select set_config('academy.approving_admin', '', false);

insert into public.payments (student_id, package, amount, currency, status, paid_at) values
  ('00000000-0000-0000-0000-0000000000c1', '8 sessions', 1200, 'QAR', 'paid', now() - interval '5 days'),
  ('00000000-0000-0000-0000-0000000000c2', 'Trial', 0, 'KWD', 'pending', null);

insert into public.leads (id, source, name, phone, email, country, subject, message, status) values
  ('30000000-0000-0000-0000-000000000001', 'website',   'Yousef K.', '+97455501234', 'yousef@example.com', 'Qatar',  'Calculus II', 'Need help before finals', 'new'),
  ('30000000-0000-0000-0000-000000000002', 'whatsapp',  'Noor A.',   '+96555504321', null,                 'Kuwait', 'Accounting',  null,                       'contacted'),
  ('30000000-0000-0000-0000-000000000003', 'instagram', 'Hamad S.',  '+97455509876', 'hamad@example.com',  'Qatar',  'Statistics',  'Trial session please',     'trial');

insert into public.follow_ups (lead_id, due_at, note) values
  ('30000000-0000-0000-0000-000000000002', now() + interval '1 day', 'Send package prices on WhatsApp');
insert into public.follow_ups (student_id, due_at, note) values
  ('00000000-0000-0000-0000-0000000000c2', now() + interval '2 days', 'Confirm trial time with Layla');
