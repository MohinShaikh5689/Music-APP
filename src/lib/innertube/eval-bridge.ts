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

export function setWebViewRef(ref: WebView | null): void {
  webviewRef = ref;
}

export function markBridgeReady(): void {
  isReady = true;
  readyWaiters.forEach((resolve) => resolve());
  readyWaiters = [];
}

// If the WebView never loads (crashes, gets stripped by some OEM battery
// optimizer, etc.) callers would otherwise hang forever with no error and no
// visible symptom beyond a stuck spinner. Time both stages out instead.
const READY_TIMEOUT_MS = 15_000;
const EVAL_TIMEOUT_MS = 10_000;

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

export async function evalInWebView(script: string): Promise<unknown> {
  await waitUntilReady();
  if (!webviewRef) throw new Error('Innertube WebView bridge is not mounted');

  const requestId = nextRequestId++;
  const resultPromise = new Promise<unknown>((resolve, reject) => {
    const timeout = setTimeout(() => {
      pending.delete(requestId);
      reject(new Error('Innertube WebView eval timed out'));
    }, EVAL_TIMEOUT_MS);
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

  webviewRef.injectJavaScript(`
    (function () {
      try {
        var result = new Function(${JSON.stringify(script)})();
        window.ReactNativeWebView.postMessage(JSON.stringify({ requestId: ${requestId}, result: result }));
      } catch (error) {
        window.ReactNativeWebView.postMessage(JSON.stringify({ requestId: ${requestId}, error: String((error && error.message) || error) }));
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
