-- Students may edit their own booking request while it is still waiting for approval:
-- date/time, length, subject and note. It stays a request; tutor, Zoom, status and notes stay untouched.
-- Once the admin confirms (status leaves 'requested') the booking is locked again, as before.

create or replace function public.guard_session_update()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.is_admin() then return new; end if;

  -- Deleting a subject clears it from bookings (ON DELETE SET NULL). Allow exactly that, nothing else.
  if new.subject_id is null and old.subject_id is not null
     and (new.student_id, new.tutor_id, new.starts_at, new.duration, new.status, new.zoom_link, new.recording_url, new.notes, new.request_note)
         is not distinct from
         (old.student_id, old.tutor_id, old.starts_at, old.duration, old.status, old.zoom_link, old.recording_url, old.notes, old.request_note)
     and not exists (select 1 from public.subjects x where x.id = old.subject_id) then
    return new;
  end if;

  if old.student_id = auth.uid() and old.tutor_id is distinct from auth.uid() then
    -- Editing a pending request.
    if old.status = 'requested' and new.status = 'requested' then
      if (new.student_id, new.tutor_id, new.zoom_link, new.zoom_meeting_id, new.recording_url, new.notes)
         is distinct from
         (old.student_id, old.tutor_id, old.zoom_link, old.zoom_meeting_id, old.recording_url, old.notes) then
        raise exception 'Students can only change the time, length, subject and note of a request' using errcode = '42501';
      end if;
      if new.starts_at is distinct from old.starts_at and new.starts_at <= now() then
        raise exception 'in_past' using errcode = 'P0001';
      end if;
      if new.subject_id is not null and new.subject_id is distinct from old.subject_id
         and not exists (select 1 from public.subjects x where x.id = new.subject_id and x.student_id = auth.uid()) then
        raise exception 'Not your subject' using errcode = '42501';
      end if;
      return new;
    end if;

    -- Otherwise the only change a student can make is cancelling.
    if new.status <> 'cancelled'
       or (new.student_id, new.tutor_id, new.subject_id, new.starts_at, new.duration, new.zoom_link, new.recording_url, new.notes, new.request_note)
          is distinct from
          (old.student_id, old.tutor_id, old.subject_id, old.starts_at, old.duration, old.zoom_link, old.recording_url, old.notes, old.request_note) then
      raise exception 'Students can only cancel a booking' using errcode = '42501';
    end if;
    if old.status = 'scheduled' and old.starts_at < now() + interval '24 hours' then
      raise exception 'late_cancel' using errcode = 'P0001';
    end if;
    return new;
  end if;

  if new.student_id is distinct from old.student_id
     or new.tutor_id is distinct from old.tutor_id
     or new.starts_at is distinct from old.starts_at then
    raise exception 'Only admins can reschedule or reassign sessions' using errcode = '42501';
  end if;
  return new;
end $$;
