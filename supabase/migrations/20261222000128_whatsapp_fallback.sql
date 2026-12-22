-- Scenarios 50 / 7: a WhatsApp message that Meta could not deliver is re-sent by email (students) and app notification,
-- and the person is flagged for the admin until a message reaches them again (whatsapp-delivery.ts).
begin;
alter table public.wa_message_status add column if not exists body text;
alter table public.profiles
  add column if not exists whatsapp_failed_at timestamptz,
  add column if not exists whatsapp_fail_reason text;
commit;
