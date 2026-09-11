import type { Session } from '@supabase/supabase-js';
import { createContext, use, useEffect, useMemo, useState, type ReactNode } from 'react';

import { loadLikes } from './likes';
import { stopAndForgetQueue } from './player';

import { supabase } from './supabase';

interface AuthValue {
  session: Session | null;
  /** False until the stored session has been read, so nothing flashes. */
  ready: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  /** True if the account was signed in outright, false if it needs confirming. */
  signUp: (email: string, password: string) => Promise<boolean>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setReady(true);
    });
    // Covers sign in, sign out and token refreshes alike, so the app never
    // holds a session that has quietly expired underneath it.
    const { data } = supabase.auth.onAuthStateChange((_event, next) => setSession(next));
    return () => data.subscription.unsubscribe();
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
  useEffect(() => {
    loadLikes(session?.user.id).catch(() => {
      // A library that could not be read leaves every heart empty, which is
      // recoverable by tapping one; failing to start the app is not.
    });
  }, [session?.user.id]);

  return <AuthContext value={value}>{children}</AuthContext>;
}

export function useAuth(): AuthValue {
  const value = use(AuthContext);
  if (!value) throw new Error('useAuth must be used inside AuthProvider');
  return value;
}
