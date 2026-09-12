import { getChallenge } from 'bgutils-js/botguard';
import { buildURL, getHeaders } from 'bgutils-js/utils';
import { BOTGUARD_BUNDLE } from './botguard-bundle';
import { ATTESTATION_TIMEOUT_MS, evalInWebView, getBridgeGeneration } from './eval-bridge';

// YouTube's media servers serve only about the first megabyte of a stream URL
// (~60s of audio) and answer 403 to every range past that unless the URL
// carries a GVS proof-of-origin token. Measured directly: without `pot`, a
// fresh URL returns 403 for a first request at 30%/50%/80% into the file and
// for any single range longer than ~1MB; with `pot`, all of those return 206.
// That - not our HLS layout, and not AVPlayer - is what ended playback partway
// through a track.
//
// Minting a token means running BotGuard's attestation, which only works in a
// real browser engine, so the interpreter runs in the same hidden WebView that
// already handles signature deciphering. Every network request stays here on
// the React Native side, so there is no CORS surface and no third-party
// runtime dependency: the bgutils bundle is vendored (botguard-bundle.ts).
const REQUEST_KEY = 'O43z0dpjhgX20SCx4KAo';

// Refresh a little before the token actually lapses rather than discovering it
// mid-track, when the symptom would be an unexplained 403 again.
const EXPIRY_MARGIN_MS = 5 * 60 * 1000;

interface IntegrityTokenResponse {
  integrityToken: string;
  estimatedTtlSecs: number;
  mintRefreshThreshold: number;
  websafeFallbackToken: string;
}

let sessionPromise: Promise<void> | null = null;
let sessionExpiresAt = 0;
/** The WebView page the attestation lives in. See getBridgeGeneration. */
let sessionGeneration = -1;

async function runInWebView(expression: string): Promise<unknown> {
  return evalInWebView(`return ${expression};`, ATTESTATION_TIMEOUT_MS);
}

async function createSession(): Promise<void> {
  // Idempotent: re-injecting simply redefines globalThis.__po.
  await evalInWebView(`${BOTGUARD_BUNDLE}\nreturn !!globalThis.__po;`, ATTESTATION_TIMEOUT_MS);

  const challenge = await getChallenge({
    requestKey: REQUEST_KEY,
    fetchFunction: fetch,
    useYouTubeAPI: true,
  });

  const { program, globalName } = challenge;
  if (!program || !globalName) throw new Error('BotGuard challenge is missing its program');

  // The challenge either embeds the interpreter or points at it.
  let interpreterJavascript =
    challenge.interpreterJavascript?.privateDoNotAccessOrElseSafeScriptWrappedValue;
  if (!interpreterJavascript) {
    const interpreterUrl =
      challenge.interpreterUrl?.privateDoNotAccessOrElseTrustedResourceUrlWrappedValue;
    if (!interpreterUrl) throw new Error('BotGuard challenge has no interpreter');
    interpreterJavascript = await (await fetch(`https:${interpreterUrl}`)).text();
  }

  const snapshot = await runInWebView(
    `globalThis.__po.initVm(${JSON.stringify({ interpreterJavascript, program, globalName })})`
  );

  const response = await fetch(buildURL('GenerateIT', true), {
    method: 'POST',
    headers: getHeaders(),
    body: JSON.stringify([REQUEST_KEY, snapshot]),
  });
  if (!response.ok) {
    throw new Error(`Integrity token request failed with status ${response.status}`);
  }
  const [integrityToken, estimatedTtlSecs, mintRefreshThreshold, websafeFallbackToken] =
    (await response.json()) as [string, number, number, string];

  const integrityTokenData: IntegrityTokenResponse = {
    integrityToken,
    estimatedTtlSecs,
    mintRefreshThreshold,
    websafeFallbackToken,
  };
  await runInWebView(`globalThis.__po.setIntegrityToken(${JSON.stringify(integrityTokenData)})`);

  sessionExpiresAt = Date.now() + estimatedTtlSecs * 1000 - EXPIRY_MARGIN_MS;
  sessionGeneration = getBridgeGeneration();
}

function ensureSession(): Promise<void> {
  // A reloaded page took the attestation with it, however long the token had
  // left to run: the token is minted by code that no longer exists.
  if (sessionPromise && sessionGeneration !== getBridgeGeneration()) sessionPromise = null;
  // sessionExpiresAt is still its unset 0 while the very first createSession()
  // is in flight, so a concurrent second caller - two tracks downloading at
  // once, both minting for the first time - has to read that as "a session is
  // being made, wait for it" rather than "expired, start another". Two
  // createSession() calls running at once both write to the one WebView's
  // globalThis.__po, and whichever finishes second leaves the VM initialised
  // against a challenge the other's integrity token was never minted for -
  // every token after that mints as a plausible-looking string that YouTube's
  // servers simply reject.
  if (sessionPromise && (sessionExpiresAt === 0 || Date.now() < sessionExpiresAt)) {
    return sessionPromise;
  }
  sessionExpiresAt = 0;
  sessionPromise = createSession().catch((err) => {
    // Don't cache a failed attestation: the next track should try again.
    sessionPromise = null;
    throw err;
  });
  return sessionPromise;
}

/**
 * Mints a proof-of-origin token bound to one identifier.
 *
 * YouTube wants two different tokens, minted the same way and differing only
 * in what they are bound to. A *session* token is bound to the visitor id and
 * is sent with the request that asks for a video's formats, which is what
 * makes the stream URLs that come back trusted ones. A *content* token is
 * bound to a video id and is appended to that video's stream URL as `&pot=`.
 * A stream needs both: without the session token the URL is untrusted however
 * good the content token appended to it is.
 */
export async function mintPoToken(identifier: string): Promise<string> {
  try {
    return await mintOnce(identifier);
  } catch (err) {
    // The page can go away between the check above and the call itself, and
    // the symptom is `globalThis.__po` being undefined rather than anything
    // that reads as a reload. One rebuild and one retry, so a track that could
    // have played is not cut off at a megabyte over a race.
    if (!isMissingVm(err)) throw err;
    sessionPromise = null;
    sessionExpiresAt = 0;
    return await mintOnce(identifier);
  }
}

async function mintOnce(identifier: string): Promise<string> {
  await ensureSession();
  const token = await runInWebView(`globalThis.__po.mint(${JSON.stringify(identifier)})`);
  if (typeof token !== 'string' || !token) throw new Error('BotGuard returned no token');
  return token;
}

/** The shape a vanished attestation comes back as, on either engine. */
function isMissingVm(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return message.includes('__po');
}
