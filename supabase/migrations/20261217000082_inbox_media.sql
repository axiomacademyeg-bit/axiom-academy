-- Inbox media (voice notes, photos, files) copied from WhatsApp, private; the inbox function hands out short signed links.
insert into storage.buckets (id, name, public, file_size_limit)
values ('inbox-media', 'inbox-media', false, 16777216)
on conflict (id) do nothing;
