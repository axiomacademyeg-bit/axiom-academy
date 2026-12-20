insert into auth.users(id,aud,role,email,raw_user_meta_data,created_at) values
 ('11111111-1111-4111-8111-111111111111','authenticated','authenticated','student@local.test','{"full_name":"Salma Test"}',now()),
 ('22222222-2222-4222-8222-222222222222','authenticated','authenticated','tutor@local.test','{"full_name":"Karim Test"}',now()),
 ('44444444-4444-4444-8444-444444444444','authenticated','authenticated','tutor2@local.test','{"full_name":"Nour Test"}',now()),
 ('33333333-3333-4333-8333-333333333333','authenticated','authenticated','admin@local.test','{"full_name":"Admin Test"}',now());
insert into profiles(id,email,full_name) select id,email,raw_user_meta_data->>'full_name' from auth.users where email like '%@local.test' on conflict (id) do nothing;
alter table profiles disable trigger user;
update profiles set full_name='Salma Test', phone='201000000011', university='AUC', major='Business' where id='11111111-1111-4111-8111-111111111111';
update profiles set role='tutor', full_name='Karim Test', phone='201000000022' where id='22222222-2222-4222-8222-222222222222';
update profiles set role='tutor', full_name='Nour Test', phone='201000000044' where id='44444444-4444-4444-8444-444444444444';
update profiles set role='admin', full_name='Admin Test', phone='201000000001' where id='33333333-3333-4333-8333-333333333333';
alter table profiles enable trigger user;
insert into subjects(title) select 'Corporate Finance' where not exists (select 1 from subjects);
insert into sessions(student_id,tutor_id,subject_id,starts_at,duration,status) select '11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222',(select id from subjects limit 1),now()-interval '9 days',60,'completed';
insert into assistant_state(key,value,updated_at) values('academy_phone_id','999',now()) on conflict(key) do update set value='999';
insert into academy_threads(number,name) values('201000000099','Hana Waiting'),('201000000098','Old Chat');
insert into academy_messages(channel,number,direction,author,kind,body,created_at) values
 ('whatsapp','201000000099','in','customer','text','عايزة أحجز حصة محاسبة بكرة',now()-interval '25 min'),
 ('whatsapp','201000000098','in','customer','text','شكراً',now()-interval '3 days'),
 ('whatsapp','201000000011','in','customer','text','hi',now()-interval '1 hour'),
 ('whatsapp','201000000022','in','customer','text','hi',now()-interval '1 hour');
insert into inbox_desk(ext_id,waiting_since) values('201000000099',now()-interval '25 min');
-- v2
do $$ declare st uuid:='11111111-1111-4111-8111-111111111111'; t uuid:='22222222-2222-4222-8222-222222222222'; n uuid:='44444444-4444-4444-8444-444444444444'; sub uuid:=(select id from subjects limit 1);
 a uuid:='a0000000-0000-4000-8000-000000000001'; b uuid:='a0000000-0000-4000-8000-000000000002'; c uuid:='a0000000-0000-4000-8000-000000000003'; d uuid:='a0000000-0000-4000-8000-000000000004'; x timestamptz:=date_trunc('hour',now())+interval '2 days';
begin
 insert into sessions(id,student_id,tutor_id,subject_id,starts_at,duration,status,request_note) values(a,st,t,sub,now()+interval '2 hours',60,'requested','عايز أراجع الفصل التالت');
 perform coordinate_session(a,st,0,'start'); perform coordinate_session(a,t,1,'propose',now()+interval '15 minutes'); update session_coordination set proposed_at=now()+interval '9 minutes' where session_id=a;
 insert into sessions(id,student_id,tutor_id,subject_id,starts_at,duration,status) values(b,st,t,sub,x,60,'requested'); perform coordinate_session(b,st,0,'start'); perform coordinate_session(b,t,1,'propose',x+interval '3 hours');
 insert into sessions(id,student_id,subject_id,starts_at,duration,status) values(c,st,sub,x+interval '1 day',60,'requested');
 insert into sessions(id,student_id,tutor_id,subject_id,starts_at,duration,status) values(d,st,n,sub,x+interval '2 days',60,'requested'); perform coordinate_session(d,st,0,'start');
end $$;
select set_config('academy.approving_admin','33333333-3333-4333-8333-333333333333',false);
insert into sessions(id,student_id,tutor_id,starts_at,duration,status,schedule_state,lifecycle_state,admin_approval_status,admin_approved_by,admin_approved_at,admin_approval_revision) values('a0000000-0000-4000-8000-000000000009','11111111-1111-4111-8111-111111111111','44444444-4444-4444-8444-444444444444',date_trunc('hour',now())+interval '6 days',60,'scheduled','confirmed','CONFIRMED','APPROVED','33333333-3333-4333-8333-333333333333',now(),1);
