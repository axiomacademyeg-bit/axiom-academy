begin;
do $$
declare sid uuid:=gen_random_uuid(); jid uuid:=gen_random_uuid(); jid2 uuid:=gen_random_uuid(); student uuid; r jsonb; stamp timestamptz:=now();
begin
 select id into student from profiles where role='student' limit 1;
 insert into sessions(id,student_id,starts_at,status) values(sid,student,now()+interval '20 days','requested');
 insert into session_coordination_jobs(id,session_id,revision,kind,status,wa_message_id,delivery_state) values(jid,sid,1,'offer','sent','test-delivery-id','accepted');
 r:=record_whatsapp_delivery('test-delivery-id','failed',stamp,'201111111111','test-neutral',131047,'Window closed');
 if not (r->>'new_failure')::boolean or (select delivery_state from session_coordination_jobs where id=jid)<>'failed' then raise exception 'provider failure not recorded'; end if;
 r:=record_whatsapp_delivery('test-delivery-id','failed',stamp,'201111111111','test-neutral',131047,'Window closed');
 if (r->>'new_failure')::boolean or (select count(*) from whatsapp_delivery_receipts where wa_message_id='test-delivery-id')<>1 then raise exception 'duplicate status not idempotent'; end if;
 perform record_whatsapp_delivery('test-delivery-id','delivered',stamp+interval '1 second','201111111111','test-neutral');
 perform record_whatsapp_delivery('test-delivery-id','sent',stamp-interval '1 second','201111111111','test-neutral');
 perform record_whatsapp_delivery('test-delivery-id','failed',stamp+interval '2 seconds','201111111111','test-neutral',131047,'Late failure');
 if (select delivery_state from session_coordination_jobs where id=jid)<>'delivered' then raise exception 'late status downgraded delivery'; end if;
 perform record_whatsapp_delivery('test-delivery-id','read',stamp+interval '3 seconds','201111111111','test-neutral');
 if (select delivery_state from session_coordination_jobs where id=jid)<>'read' then raise exception 'read state missing'; end if;
 -- Webhook can beat the worker's message-id update.
 perform record_whatsapp_delivery('test-early-id','delivered',stamp,'201111111111','test-public');
 insert into session_coordination_jobs(id,session_id,revision,kind,status,wa_message_id,delivery_state) values(jid2,sid,2,'offer','sent','test-early-id','accepted');
 perform reconcile_schedule_delivery(jid2);
 if (select delivery_state from session_coordination_jobs where id=jid2)<>'delivered' then raise exception 'early receipt lost'; end if;
 if has_function_privilege('authenticated','public.record_whatsapp_delivery(text,text,timestamptz,text,text,integer,text)','EXECUTE') or has_table_privilege('anon','whatsapp_delivery_receipts','SELECT') then raise exception 'unsafe receipt grants'; end if;
end $$;
rollback;
