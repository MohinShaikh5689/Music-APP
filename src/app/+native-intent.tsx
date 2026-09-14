/**
 * Links the system hands the app, before the router tries to match them.
 *
 * Android's Now Playing notification opens the app with
 * `trackplayer://notification.click` - the player library tags the intent that
 * way so an app can tell a notification tap apart. It is not a route, so the
 * router matched nothing and showed its not-found page, with the sitemap of
 * every screen underneath.
 *
 * A tap on the notification means "take me back to the app", nothing more.
 * With the app already open that is where the listener is, so the link is
 * dropped and they stay on the screen they left. On a cold start there is no
 * such screen, so they land on home.
 */
export function redirectSystemPath({
  path,
  initial,
}: {
  path: string;
  initial: boolean;
}): string | null {
  try {
    if (path.startsWith('trackplayer://')) return initial ? '/' : null;
    return path;
  } catch {
    // Nothing thrown here may reach the router: it runs before any screen
    // exists, and an error at that point is a crash on launch.
    return '/';
  }
}
