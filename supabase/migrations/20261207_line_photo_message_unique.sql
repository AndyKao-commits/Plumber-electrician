-- Preserve existing rows; fail safely if historical duplicates exist.
create unique index if not exists photo_uploads_line_message_uidx
  on public.photo_uploads (line_message_id)
  where line_message_id is not null;
