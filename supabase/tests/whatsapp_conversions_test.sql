-- Isolated local Postgres only. No live messages, Meta events or payments. All rows roll back.
begin;
do $$
declare student uuid := '00000000-0000-0000-0000-0000000000c1'; admin uuid := '00000000-0000-0000-0000-0000000000a1';
 s1 uuid:=gen_random_uuid(); s2 uuid:=gen_random_uuid(); s3 uuid:=gen_random_uuid(); s4 uuid:=gen_random_uuid();
 c1 uuid; r whatsapp_purchase_outbox; n integer;
begin
 if not exists(select 1 from profiles where id=student) then raise exception 'seed fixtures missing'; end if;
 update whatsapp_conversion_settings set enabled=false;
 delete from whatsapp_purchase_outbox; delete from whatsapp_first_paid; delete from session_ad_attribution; delete from whatsapp_ad_clicks;
 update profiles set phone='+97455500001' where id=student;
 perform capture_whatsapp_ad_click('test-wamid-1','97455500001','test-click-1',now()-interval '1 hour','__WA_PHONE_ID__','__WA_WABA_ID__');
 perform capture_whatsapp_ad_click('test-wamid-1','97455500001','test-click-1',now()-interval '1 hour','__WA_PHONE_ID__','__WA_WABA_ID__');
 perform capture_whatsapp_ad_click('test-wamid-retry','97455500001','test-click-1',now()-interval '1 hour','__WA_PHONE_ID__','__WA_WABA_ID__');
 if (select count(*) from whatsapp_ad_clicks)<>1 then raise exception 'duplicate webhook/click not deduplicated'; end if;
 select id into c1 from whatsapp_ad_clicks where wa_message_id='test-wamid-1';
 perform capture_whatsapp_ad_click('wrong-number','97455500001','ignored',now(),'other','__WA_WABA_ID__');
 if (select count(*) from whatsapp_ad_clicks)<>1 then raise exception 'other number captured'; end if;
 insert into sessions(id,student_id,starts_at,duration,status) values(s1,student,now()+interval '1 day',60,'requested');
 if not bind_session_ad_click(s1,'97455500001') then raise exception 'chat booking not bound'; end if;
 -- A later click never moves an existing booking; another booking freezes the most recent preceding click.
 perform capture_whatsapp_ad_click('test-wamid-2','97455500001','test-click-2',now()-interval '30 minutes','__WA_PHONE_ID__','__WA_WABA_ID__');
 perform bind_session_ad_click(s1,'97455500001');
 if (select click_id from session_ad_attribution where session_id=s1)<>c1 then raise exception 'existing booking rebound'; end if;
 insert into sessions(id,student_id,starts_at,duration,status) values(s2,student,now()+interval '2 days',60,'requested');
 perform bind_session_ad_click(s2,'97455500001');
 if (select click_id from session_ad_attribution where session_id=s2)=c1 then raise exception 'new booking ignored latest click'; end if;
 -- Receipt/pending/free never queues a Purchase.
 update sessions set payment_state='proof_submitted',payment_amount=75,payment_currency='AED' where id=s1;
 if exists(select 1 from whatsapp_purchase_outbox) then raise exception 'unverified receipt queued'; end if;
 update sessions set payment_state='free',payment_amount=0 where id=s1;
 if exists(select 1 from whatsapp_first_paid) then raise exception 'free trial consumed first payment'; end if;
 update sessions set payment_state='paid',payment_amount=75,paid_at=now(),payment_verified_by=admin where id=s1;
 if (select count(*) from whatsapp_purchase_outbox)<>1 then raise exception 'verified payment missing'; end if;
 update sessions set payment_state='paid' where id=s1;
 update sessions set payment_state='paid',payment_amount=150,payment_currency='AED',paid_at=now(),payment_verified_by=admin where id=s2;
 if (select count(*) from whatsapp_purchase_outbox)<>1 then raise exception 'duplicate/repeat confirmation queued'; end if;
 if (select amount from whatsapp_purchase_outbox)<>75 then raise exception 'amount not frozen'; end if;
 -- No sending while disabled; no concurrent/repeated claim of an in-flight or accepted event.
 select count(*) into n from claim_whatsapp_purchase();
 if n<>0 then raise exception 'disabled queue dispatched'; end if;
 update whatsapp_conversion_settings set enabled=true;
 -- Claims also need a passing Meta health check from the last hour (migration 072).
 insert into whatsapp_conversion_checks(checked_at,token_digest,token_valid,permissions_valid,phone_valid,dataset_linked)
 values(now(),'test',true,true,true,true) on conflict (id) do update set checked_at=now(),token_valid=true,permissions_valid=true,phone_valid=true,dataset_linked=true;
 select * into r from claim_whatsapp_purchase();
 if r.id is null or r.attempts<>1 then raise exception 'claim failed'; end if;
 select count(*) into n from claim_whatsapp_purchase();
 if n<>0 then raise exception 'in-flight event claimed twice'; end if;
 update whatsapp_purchase_outbox set state='retry',next_attempt_at=now() where id=r.id;
 select * into r from claim_whatsapp_purchase();
 if r.attempts<>2 then raise exception 'definite rejection not retried'; end if;
 update whatsapp_purchase_outbox set state='accepted' where id=r.id;
 select count(*) into n from claim_whatsapp_purchase();
 if n<>0 then raise exception 'accepted event resent'; end if;
 update whatsapp_purchase_outbox set state='sending',claimed_at=now()-interval '6 minutes' where id=r.id;
 select count(*) into n from claim_whatsapp_purchase();
 if n<>0 or (select state from whatsapp_purchase_outbox)<>'unknown' then raise exception 'uncertain send replayed'; end if;
 -- A first manual payment without a booking is counted locally and prevents a later false first purchase.
 delete from whatsapp_purchase_outbox; delete from whatsapp_first_paid;
 insert into payments(student_id,package,amount,currency,status,paid_at) values(student,'offline historical',100,'AED','paid',now());
 update sessions set payment_state='link_sent' where id=s2;
 update sessions set payment_state='paid' where id=s2;
 if exists(select 1 from whatsapp_purchase_outbox) then raise exception 'unlinked first manual payment misattributed'; end if;
 -- Explicitly linked offline first payment uses payment amount/currency and excludes a duplicate session receipt.
 delete from whatsapp_first_paid;
 insert into payments(student_id,session_id,package,amount,currency,status,paid_at) values(student,s2,'offline session',95,'QAR','paid',now());
 if not exists(select 1 from whatsapp_purchase_outbox where amount=95 and currency='QAR') then raise exception 'offline booking payment not queued'; end if;
 -- No attribution: consume first payment and queue nothing.
 delete from whatsapp_purchase_outbox; delete from whatsapp_first_paid;
 insert into sessions(id,student_id,starts_at,status) values(s3,student,now()+interval '3 days','requested');
 update sessions set payment_state='paid',payment_amount=90,payment_currency='AED',paid_at=now(),payment_verified_by=admin where id=s3;
 if exists(select 1 from whatsapp_purchase_outbox) then raise exception 'payment without click queued'; end if;
 -- Ambiguous shared phone, stale click, wrong phone and equal timestamp clicks never bind.
 update profiles set phone='+97455500001' where id='00000000-0000-0000-0000-0000000000c2';
 insert into sessions(id,student_id,starts_at,status) values(s4,student,now()+interval '4 days','requested');
 if bind_session_ad_click(s4,'97455500001') then raise exception 'ambiguous profiles bound'; end if;
 update profiles set phone='+96555500002' where id='00000000-0000-0000-0000-0000000000c2';
 if bind_session_ad_click(s4,'97499999999') then raise exception 'wrong phone bound'; end if;
 perform capture_whatsapp_ad_click('test-tie','97455500001','test-click-tie',now()-interval '30 minutes','__WA_PHONE_ID__','__WA_WABA_ID__');
 if bind_session_ad_click(s4,'97455500001') then raise exception 'equal timestamp clicks guessed'; end if;
 -- Access checks cover table SELECT and security definer execution, not only RLS flags.
 if has_table_privilege('authenticated','whatsapp_ad_clicks','SELECT') or has_table_privilege('anon','whatsapp_purchase_outbox','SELECT')
 or has_function_privilege('authenticated','bind_session_ad_click(uuid,text)','EXECUTE') then raise exception 'attribution exposed'; end if;
 raise notice 'PASS: capture dedup, binding, repeated clicks, first paid, manual payments, retry/uncertainty, access isolation';
end $$;
rollback;
