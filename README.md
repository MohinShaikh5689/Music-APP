<p align="center">
  <img src="assets/images/icon.png" width="104" alt="Tactus app icon" />
</p>

<h1 align="center">Tactus</h1>

<p align="center">
  A music player for Android and iPhone, built with Expo and React Native.
</p>

Tactus finds music through YouTube Music and plays it straight from the phone. Playlists, liked songs and favourite artists are saved to an account, and songs can be downloaded to play offline.

## Features

**Listening**
- Full-screen player that takes its colours from the cover
- Shuffle, repeat the queue, or loop one song
- Reorderable queue, "play next", and autoplay when the queue ends
- Crossfade and a sleep timer
- Lock screen and notification controls
- On Android, pauses for calls and other audio apps

**Lyrics**
- Timed lyrics that follow the song, with a full-screen karaoke view
- Romanised readings for Japanese songs, and English translations

**Finding music**
- Search that shows songs while you type
- "Made for you today", a new mix every day based on what you play
- Explore: new releases, trending songs, moods and genres
- Artist and album pages

**Your library**
- Playlists with covers you can pick from suggestions
- Liked songs
- Import playlists from Spotify and YouTube
- Downloads for offline listening

## Built with

| Part | Uses |
|---|---|
| App | [Expo](https://expo.dev) 57, React Native 0.86, TypeScript, Expo Router |
| Playback | [react-native-track-player](https://rntp.dev) |
| Music data | [YouTube.js](https://github.com/LuanRT/YouTube.js), running on the phone |
| Accounts and playlists | [Supabase](https://supabase.com) |
| Lyrics | YouTube Music, KuGou, LRCLIB and NetEase |
| Over-the-air updates | [EAS Update](https://docs.expo.dev/eas-update/introduction/) |

## Getting started

### You need

- Node.js 22
- A [Supabase](https://supabase.com) project
- For Android: Android Studio with an emulator or a phone, and Java 17
- For iPhone: a Mac with Xcode

Expo Go will not work, because the app has its own native code. The commands below make a development build instead.

### 1. Get the code

```bash
git clone https://github.com/MohinShaikh5689/Music-APP.git
cd Music-APP
npm install
```

On Windows, clone into a short path such as `C:\dev`. If Git says "Filename too long", run `git config --global core.longpaths true` and clone again.

### 2. Set up the database

In the Supabase SQL editor, run each file in [`supabase/migrations`](supabase/migrations) once, in number order. They create the tables and the rules that keep each account's data private.

### 3. Add your settings

Copy `.env.example` to `.env` and fill in these two values from your Supabase project's API settings:

```bash
EXPO_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=your-anon-key
```

Use the **anon** key, never the service role key: anything starting with `EXPO_PUBLIC_` ends up inside the app. `.env` is ignored by Git, so keep it that way.

### 4. Run it

```bash
npm run android
# or, on a Mac
npm run ios
```

After the first build, `npm start` is enough unless native code changes.

## Building on GitHub

The workflows are started by hand from the **Actions** tab.

| Workflow | Makes |
|---|---|
| Build Android Preview APK | An APK to install on a phone |
| Build iOS Preview IPA | An unsigned IPA |
| Build iOS Dev Client | An unsigned development build |

They need these repository secrets, under **Settings → Secrets and variables → Actions**:

| Secret | Needed |
|---|---|
| `EXPO_PUBLIC_SUPABASE_URL` | Yes |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | Yes |
| `EXPO_TOKEN` | Only if `app.json` has no EAS project id |

## Publishing an update

Changes to JavaScript and images can reach installed apps without a new build:

```bash
npx eas-cli@latest login
npx eas-cli@latest update --channel production --environment production --message "What changed"
```

- This goes to everyone on the `version` currently in `app.json`. Add `--platform android` or `--platform ios` to limit it.
- It uses the variables saved on Expo and **ignores your local `.env`**. Check them first with `npx eas-cli@latest env:list --environment production`.
- If native code or a native package changes, raise `version` in `app.json` and make a new build instead.

## Project layout

```
src/app/            Screens, one file per route
src/components/     Player, sheets, lists and shared pieces
src/lib/            Playback, downloads, lyrics, playlists and accounts
src/lib/innertube/  Everything that talks to YouTube Music
modules/            Native code: system volume, music haptics
patches/            Fixes to packages, applied by npm install
supabase/           Database setup
service.js          Background playback and lock screen controls
```

Before sending a change, run:

```bash
npm run lint
npx tsc --noEmit
```

Start the app once before the second command, since Expo creates some of the types it needs.

## Good to know

- **Android and iPhone are the supported platforms.** The web build relies on a separate server that isn't in this repository.
- **Playback can break without warning.** It depends on YouTube Music, which changes often and has no official public API for this.

## Disclaimer

Tactus is an unofficial, personal project. It is not affiliated with or endorsed by YouTube, Google, Spotify, Deezer or any other service it uses. Music, artwork and lyrics belong to their owners. You are responsible for following the terms of those services and the copyright law where you live.

## License

Released under the [MIT License](LICENSE).
