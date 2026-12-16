-- Owner confirmed non-receipt of this legacy neutral-line send and receipt of its email.
-- Requeue its current offer once; the updated sender selector uses the student's active chat.
with recovered as (
 update public.session_coordination_jobs j set status='pending',
 email_sent_at=coalesce(j.email_sent_at,j.created_at),wa_message_id=null,sender_phone_id=null,
 delivery_state='unknown',whatsapp_error=null,retry_after=null,error=null
 from public.session_coordination c
 where j.id='40beeb3a-c314-470e-845e-b468b7b3eed2'
 and j.session_id=c.session_id and j.revision=c.revision and c.state='open' and c.expected_party='student'
 and j.kind='offer' and j.status='sent' and j.sender_phone_id is null
 and j.wa_message_id='wamid.HBgMMjAxMTQxMDE2MTMxFQIAERgUQ0U3MTgxMjU0MkQ5MDVBMzk0NzIA'
 returning j.session_id,j.revision
)
insert into public.session_coordination_events(session_id,revision,kind,payload)
select session_id,revision,'sender_recovery',jsonb_build_object('reason','Owner reported non-receipt; resend through active student business-number chat','prior_wa_message_id','wamid.HBgMMjAxMTQxMDE2MTMxFQIAERgUQ0U3MTgxMjU0MkQ5MDVBMzk0NzIA','legacy_email_timestamp','Job creation time; email receipt confirmed by owner') from recovered;
