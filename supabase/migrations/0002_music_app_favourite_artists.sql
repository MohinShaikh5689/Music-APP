-- The artists someone wants to hear about. The home page is built from these
-- rather than from what they have played: they are asked once, and can change
-- the answer whenever they like. Run this once in the Supabase SQL editor.

create table if not exists public.music_app_favourite_artists (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  -- YouTube Music's channel id for the artist, which is what their page is
  -- fetched by.
  artist_id text not null,
  name text not null,
  thumbnail_url text,
  added_at timestamptz not null default now(),
  unique (user_id, artist_id)
);

create index if not exists music_app_favourite_artists_user_idx
  on public.music_app_favourite_artists (user_id, added_at);

alter table public.music_app_favourite_artists enable row level security;

create policy "own favourite artists" on public.music_app_favourite_artists
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
