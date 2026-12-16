begin;
do $$
declare r jsonb;
begin
 insert into wa_message_status(wa_message_id,kind,to_number) values('test-status-id','button','0000');
 r:=advance_wa_message_status('test-status-id','failed',131047,'Window closed');
 if not (r->>'new_failure')::boolean then raise exception 'first failure must claim alert'; end if;
 r:=advance_wa_message_status('test-status-id','failed',131047,'Window closed');
 if (r->>'new_failure')::boolean then raise exception 'duplicate alert'; end if;
 perform advance_wa_message_status('test-status-id','sent');
 if (select status from wa_message_status where wa_message_id='test-status-id') <> 'failed' then raise exception 'late sent hid failure'; end if;
 perform advance_wa_message_status('test-status-id','delivered');
 r:=advance_wa_message_status('test-status-id','failed',131047,'Late failure');
 if coalesce((r->>'new_failure')::boolean,false) then raise exception 'late failure alerted'; end if;
 if (select status from wa_message_status where wa_message_id='test-status-id') <> 'delivered' then raise exception 'late failure hid delivery'; end if;
 perform advance_wa_message_status('test-status-id','read');
 perform advance_wa_message_status('test-status-id','delivered');
 if (select status from wa_message_status where wa_message_id='test-status-id') <> 'read' then raise exception 'read downgraded'; end if;
 if (select error_code is not null or error is not null from wa_message_status where wa_message_id='test-status-id') then raise exception 'stale failure detail'; end if;
 if has_function_privilege('authenticated','public.advance_wa_message_status(text,text,integer,text)','EXECUTE') or has_table_privilege('anon','wa_message_status','SELECT') then raise exception 'unsafe grants'; end if;
end $$;
rollback;
