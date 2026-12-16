-- Join details, recording and notes reach the student on WhatsApp, email and the app.
alter table public.sessions
 add column zoom_passcode text,
 add column recording_wa_sent_at timestamptz,
 add column notes_drive_id text,
 add column notes_wa_sent_at timestamptz;
