import { createMMKV } from 'react-native-mmkv';

// Small, boring settings that belong to this device rather than the account.
const store = createMMKV({ id: 'app-settings' });

export const localStore = {
  get: (key: string) => store.getString(key) ?? null,
  set: (key: string, value: string) => store.set(key, value),
  remove: (key: string) => {
    store.remove(key);
  },
};
