import { createMMKV } from 'react-native-mmkv';

// Supabase keeps the session wherever it is told to. MMKV is already a
// dependency (InnerTube caches through it) and is synchronous, so there is no
// window on launch where the app thinks it is signed out.
const store = createMMKV({ id: 'supabase-auth' });

export const authStorage = {
  getItem: (key: string) => store.getString(key) ?? null,
  setItem: (key: string, value: string) => store.set(key, value),
  removeItem: (key: string) => {
    store.remove(key);
  },
};
