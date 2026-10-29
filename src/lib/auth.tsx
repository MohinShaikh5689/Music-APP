import type { Session } from '@supabase/supabase-js';
import { createContext, use, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';

import { loadLikes } from './likes';
import { isOffline, subscribeToNetwork } from './network';
import { stopAndForgetQueue } from './player';

import { storedSession, supabase } from './supabase';

interface AuthValue {
  session: Session | null;
  /**
   * Always true now: the stored session is read synchronously before the first
   * render. Kept so the screens that wait on it need not change.
   */
  ready: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  /** True if the account was signed in outright, false if it needs confirming. */
  signUp: (email: string, password: string) => Promise<boolean>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  // Read from the device before the first render: MMKV is synchronous, so
  // someone signed in goes straight to their music, with or without signal.
  const [session, setSession] = useState<Session | null>(storedSession);
  const ready = true;

  useEffect(() => {
    // Asked anyway, for the refreshed tokens when there is a connection. Its
    // "no session" is only believed when the device agrees: offline with an
    // expired access token it says none while the session is still on disk,
    // and it is supabase-js itself that removes it when the refresh token is
    // genuinely rejected.
    supabase.auth
      .getSession()
      .then(({ data }) => setSession(data.session ?? storedSession()))
      .catch(() => {});
    // Covers sign in, sign out and token refreshes alike, so the app never
    // holds a session that has quietly expired underneath it.
    const { data } = supabase.auth.onAuthStateChange((event, next) => {
      if (next) setSession(next);
      else if (event === 'SIGNED_OUT' || !storedSession()) setSession(null);
    });

    // React Native has no page visibility for supabase-js to follow, so its
    // token refresh only ticks while the app is in front, as its docs ask.
    if (AppState.currentState === 'active') supabase.auth.startAutoRefresh();
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') supabase.auth.startAutoRefresh();
      else supabase.auth.stopAutoRefresh();
    });
    return () => {
      data.subscription.unsubscribe();
      appState.remove();
      supabase.auth.stopAutoRefresh();
    };
  }, []);

  const value = useMemo<AuthValue>(
    () => ({
      session,
      ready,
      signIn: async (email, password) => {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
      },
      signUp: async (email, password) => {
        const { data, error } = await supabase.auth.signUp({ email, password });
        if (error) throw error;
        // With confirmations off this comes back signed in. Reported rather
        // than assumed: that is a setting on the project, and if it is ever
        // turned on the form has to say so instead of appearing to do nothing.
        return !!data.session;
      },
      signOut: async () => {
        const { error } = await supabase.auth.signOut();
        if (error) throw error;
        // After the sign out rather than before it: a sign out that fails
        // should leave the music exactly where it was.
        await stopAndForgetQueue();
      },
    }),
    [session, ready]
  );

  // The liked songs follow the account, and a heart can be tapped from the
  // mini player on any tab - so they are read here rather than by whichever
  // screen happens to be open. Signing out empties them.
  const userId = session?.user.id;
  useEffect(() => {
    const load = () =>
      loadLikes(userId).catch(() => {
        // A library that could not be read leaves every heart empty, which is
        // recoverable by tapping one; failing to start the app is not.
      });
    load();
    // Tried again when the connection comes back, in case there was nothing
    // on the device to start from. A no-op once they have loaded.
    return subscribeToNetwork(() => {
      if (!isOffline()) load();
    });
  }, [userId]);

  return <AuthContext value={value}>{children}</AuthContext>;
}

export function useAuth(): AuthValue {
  const value = use(AuthContext);
  if (!value) throw new Error('useAuth must be used inside AuthProvider');
  return value;
}
