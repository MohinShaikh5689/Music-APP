import { install as installQuickCrypto } from 'react-native-quick-crypto';
import { createMMKV } from 'react-native-mmkv';
import { Innertube, Platform as YTPlatform } from 'youtubei.js';
import { evalInWebView } from './eval-bridge';

// youtubei.js's react-native platform build expects a constructable
// `globalThis.mmkvStorage` matching its old Cache shape (getBuffer/set/delete).
// react-native-mmkv v4 replaced the MMKV class with a createMMKV() factory
// and renamed delete -> remove, so we adapt it here.
class MmkvStorageAdapter {
  #mmkv: ReturnType<typeof createMMKV>;

  constructor(options: { id: string }) {
    this.#mmkv = createMMKV({ id: options.id });
  }

  getBuffer(key: string): Uint8Array | undefined {
    const buffer = this.#mmkv.getBuffer(key);
    return buffer ? new Uint8Array(buffer) : undefined;
  }

  set(key: string, value: Uint8Array): void {
    this.#mmkv.set(key, value.buffer as ArrayBuffer);
  }

  delete(key: string): void {
    this.#mmkv.remove(key);
  }
}

installQuickCrypto();
(globalThis as unknown as { mmkvStorage: typeof MmkvStorageAdapter }).mmkvStorage =
  MmkvStorageAdapter;

YTPlatform.shim.eval = async (data) => {
  const result = await evalInWebView(data.output);
  if (typeof result !== 'object' || result === null) {
    return undefined;
  }
  return result as Record<string, unknown>;
};

let clientPromise: Promise<Innertube> | null = null;

export function getClient(): Promise<Innertube> {
  if (!clientPromise) {
    // The session is fetched from YouTube rather than generated locally, which
    // costs one request at startup and is not optional: a locally made visitor
    // id is one YouTube has never issued, and it now answers requests carrying
    // one with "Sign in to confirm you're not a bot" and no formats at all.
    // Measured on the same video, same minute: a local session gets
    // LOGIN_REQUIRED, a real one gets the whole file.
    clientPromise = Innertube.create().catch((err) => {
      // Don't cache a session that never came up; the next call should retry.
      clientPromise = null;
      throw err;
    });
  }
  return clientPromise;
}
