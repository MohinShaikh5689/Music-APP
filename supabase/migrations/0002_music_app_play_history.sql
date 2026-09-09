-- What the home page is personalised from. Append-only: one row per play,
-- deduplicated when read, so "recently played" and "played most" both come
-- out of the same table. Run this once in the Supabase SQL editor.

create table if not exists public.music_app_play_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  video_id text not null,
  title text not null,
  artist text not null,
  album text,
  duration_seconds integer,
  thumbnail_url text,
  played_at timestamptz not null default now()
);

create index if not exists music_app_play_history_user_idx
  on public.music_app_play_history (user_id, played_at desc);

alter table public.music_app_play_history enable row level security;

-- Listening history is private to the account that made it.
create policy "own play history" on public.music_app_play_history
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
