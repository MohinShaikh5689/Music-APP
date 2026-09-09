-- Cover art for a playlist, held as a link rather than a file: the app has no
-- storage bucket and uploads would need one. Run this once in the SQL editor.

alter table public.music_app_playlists
  add column if not exists image_url text;
