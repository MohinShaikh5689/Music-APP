// Browsers have localStorage, which is what supabase-js reaches for on its
// own, so the web build hands it nothing and lets it do that.
export const authStorage = undefined;
