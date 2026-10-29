import 'react-native-url-polyfill/auto';

import { createClient, type Session } from '@supabase/supabase-js';

import { authStorage } from './auth-storage';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

if (!url || !anonKey) {
  throw new Error(
    'Missing EXPO_PUBLIC_SUPABASE_URL or EXPO_PUBLIC_SUPABASE_ANON_KEY - see .env.example'
  );
}

/**
 * This app's tables share a Supabase project with other work, so everything
 * it owns is prefixed. See supabase/migrations for their definitions.
 */
export const PLAYLISTS_TABLE = 'music_app_playlists';
export const PLAYLIST_TRACKS_TABLE = 'music_app_playlist_tracks';
export const FAVOURITE_ARTISTS_TABLE = 'music_app_favourite_artists';

/** Where supabase-js keeps the session: its own default, worked out the same way. */
const SESSION_KEY = `sb-${new URL(url).hostname.split('.')[0]}-auth-token`;

/**
 * The session as it was last written to the device, read with no network.
 *
 * supabase.auth.getSession() is not that. Once the access token has expired -
 * which it has after an hour away from the app - it refreshes before it
 * answers, and with no connection the refresh fails and the answer is "no
 * session" even though the session is still on disk and still good for as
 * long as the refresh token is. That turned every launch without signal into
 * the sign in screen, with the downloads locked behind it. Who is signed in is
 * a question this device can answer by itself.
 */
export function storedSession(): Session | null {
  const raw = authStorage.getItem(SESSION_KEY);
  if (!raw) return null;
  try {
    const session = JSON.parse(raw) as Session;
    return session?.user?.id && session.refresh_token ? session : null;
  } catch {
    return null;
  }
}

export const supabase = createClient(url, anonKey, {
  auth: {
    storage: authStorage,
    autoRefreshToken: true,
    persistSession: true,
    // There is no OAuth redirect to read a session out of: sign in is email
    // and password, and on native there is no URL to parse in the first place.
    detectSessionInUrl: false,
  },
});
