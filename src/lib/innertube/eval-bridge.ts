import type WebView from 'react-native-webview';
import type { WebViewMessageEvent } from 'react-native-webview';

// YouTube's stream URLs require executing their obfuscated player JS to
// decipher signatures/n-params. Hermes has no Function constructor/vm module
// (dynamic code execution from a string is disabled by design), so that one
// step is delegated to a hidden WebView, which has a real JS engine. This
// module is the request/response bridge to that WebView.

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}

const pending = new Map<number, PendingCall>();
let nextRequestId = 0;
let webviewRef: WebView | null = null;
let isReady = false;
let readyWaiters: (() => void)[] = [];
/**
 * Bumped every time the page finishes loading.
 *
 * The WebView can load more than once in a session - the system can discard
 * its content process under memory pressure and reload it, and a dev client
 * reload does the same - and everything anything had defined on `globalThis`
 * goes with it. Nothing about the bridge itself shows that: it is still
 * mounted and still ready. Callers that keep state inside the page compare
 * this against what they built it in, which is the only way to tell a live
 * VM from one that quietly went away.
 */
let generation = 0;

export function setWebViewRef(ref: WebView | null): void {
  webviewRef = ref;
}

/** Which page load the WebView is on. See `generation` above. */
export function getBridgeGeneration(): number {
  return generation;
}

export function markBridgeReady(): void {
  generation += 1;
  isReady = true;
  readyWaiters.forEach((resolve) => resolve());
  readyWaiters = [];
}

// If the WebView never loads (crashes, gets stripped by some OEM battery
// optimizer, etc.) callers would otherwise hang forever with no error and no
// visible symptom beyond a stuck spinner. Time both stages out instead.
const READY_TIMEOUT_MS = 15_000;
const EVAL_TIMEOUT_MS = 10_000;
// BotGuard's attestation runs a large interpreter and takes noticeably longer
// than a signature decipher, so those calls pass their own budget.
export const ATTESTATION_TIMEOUT_MS = 45_000;

function waitUntilReady(): Promise<void> {
  if (isReady) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      readyWaiters = readyWaiters.filter((w) => w !== onReady);
      reject(new Error('Innertube WebView bridge never became ready (timed out)'));
    }, READY_TIMEOUT_MS);
    const onReady = () => {
      clearTimeout(timeout);
      resolve();
    };
    readyWaiters.push(onReady);
  });
}

export async function evalInWebView(
  script: string,
  timeoutMs: number = EVAL_TIMEOUT_MS
): Promise<unknown> {
  await waitUntilReady();
  if (!webviewRef) throw new Error('Innertube WebView bridge is not mounted');

  const requestId = nextRequestId++;
  const resultPromise = new Promise<unknown>((resolve, reject) => {
    const timeout = setTimeout(() => {
      pending.delete(requestId);
      reject(new Error('Innertube WebView eval timed out'));
    }, timeoutMs);
    pending.set(requestId, {
      resolve: (value) => {
        clearTimeout(timeout);
        resolve(value);
      },
      reject: (error) => {
        clearTimeout(timeout);
        reject(error);
      },
    });
  });

  // Results are funnelled through Promise.resolve so a script may be async:
  // the BotGuard steps are, and returning a bare promise would otherwise
  // serialise as {} and look like a silent success.
  webviewRef.injectJavaScript(`
    (function () {
      var post = function (payload) {
        window.ReactNativeWebView.postMessage(JSON.stringify(payload));
      };
      var fail = function (error) {
        post({ requestId: ${requestId}, error: String((error && error.message) || error) });
      };
      try {
        Promise.resolve(new Function(${JSON.stringify(script)})()).then(
          function (result) { post({ requestId: ${requestId}, result: result }); },
          fail
        );
      } catch (error) {
        fail(error);
      }
    })();
    true;
  `);

  return resultPromise;
}

export function handleBridgeMessage(event: WebViewMessageEvent): void {
  let parsed: { requestId: number; result?: unknown; error?: string };
  try {
    parsed = JSON.parse(event.nativeEvent.data);
  } catch {
    return;
  }

  const call = pending.get(parsed.requestId);
  if (!call) return;
  pending.delete(parsed.requestId);

  if (parsed.error) {
    call.reject(new Error(parsed.error));
  } else {
    call.resolve(parsed.result);
  }
}
