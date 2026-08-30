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
    clientPromise = Innertube.create({ generate_session_locally: true });
  }
  return clientPromise;
}
