-- The browse id of a track's artist, so a saved track can open its artist
-- page. Tracks saved before this column existed have it null; the app resolves
-- those from the track itself when the player needs one. Run this once in the
-- SQL editor.

alter table public.music_app_playlist_tracks
  add column if not exists artist_id text;
