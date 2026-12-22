-- Zoom capacity tables are reached from the admin CRM (RLS keeps them admin-only; students use zoom_busy_times()).
grant select, insert, update, delete on public.zoom_hosts to authenticated;
grant select on public.zoom_busy to authenticated;
