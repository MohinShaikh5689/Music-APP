-- Music-app's own tables. This Supabase project is shared with other work, so
-- every table here is prefixed rather than taking a plain name like
-- "playlists". Run this once in the Supabase SQL editor.

create table if not exists public.music_app_playlists (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 120),
  created_at timestamptz not null default now()
);

create table if not exists public.music_app_playlist_tracks (
  id uuid primary key default gen_random_uuid(),
  playlist_id uuid not null references public.music_app_playlists (id) on delete cascade,
  video_id text not null,
  title text not null,
  artist text not null,
  album text,
  duration_seconds integer,
  thumbnail_url text,
  -- Ordering within the playlist. Sparse on purpose: adding at the end only
  -- needs the current maximum, and removing a track leaves the rest alone.
  position double precision not null default 0,
  added_at timestamptz not null default now(),
  -- The same song twice in one playlist is a mistake, not a feature.
  unique (playlist_id, video_id)
);

create index if not exists music_app_playlists_user_idx
  on public.music_app_playlists (user_id, created_at desc);
create index if not exists music_app_playlist_tracks_playlist_idx
  on public.music_app_playlist_tracks (playlist_id, position);

alter table public.music_app_playlists enable row level security;
alter table public.music_app_playlist_tracks enable row level security;

-- A playlist is private to whoever made it. The anon key is public, so these
-- policies are the only thing standing between one account and another's
-- library; nothing is enforced in the app.
create policy "own playlists" on public.music_app_playlists
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Tracks inherit their owner from the playlist they belong to.
create policy "own playlist tracks" on public.music_app_playlist_tracks
  for all to authenticated
  using (
    exists (
      select 1 from public.music_app_playlists p
      where p.id = playlist_id and p.user_id = (select auth.uid())
    )
  )
  with check (
    exists (
      select 1 from public.music_app_playlists p
      where p.id = playlist_id and p.user_id = (select auth.uid())
    )
  );
