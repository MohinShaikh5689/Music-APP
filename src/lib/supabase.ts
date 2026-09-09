import 'react-native-url-polyfill/auto';

import { createClient } from '@supabase/supabase-js';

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
