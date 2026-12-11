import * as SecureStore from "expo-secure-store";

// Stores the Supabase session in the iOS Keychain (encrypted by the OS), not plain storage.
// Some iOS versions reject Keychain values over ~2 KB and a session can be larger, so long
// values are split into chunks. Only the user's own session lives here: no Plaid tokens,
// no API keys.

const CHUNK = 1800;
const safeKey = (key: string) => key.replace(/[^A-Za-z0-9._-]/g, "_");
const countKey = (key: string) => `${safeKey(key)}.n`;
const partKey = (key: string, i: number) => `${safeKey(key)}.${i}`;
const opts: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };

export const secureStorage = {
  async getItem(key: string): Promise<string | null> {
    const n = Number(await SecureStore.getItemAsync(countKey(key), opts));
    if (!n) return null;
    const parts: string[] = [];
    for (let i = 0; i < n; i++) {
      const part = await SecureStore.getItemAsync(partKey(key, i), opts);
      if (part === null) return null;
      parts.push(part);
    }
    return parts.join("");
  },

  async setItem(key: string, value: string): Promise<void> {
    await this.removeItem(key);
    const n = Math.max(1, Math.ceil(value.length / CHUNK));
    for (let i = 0; i < n; i++) {
      await SecureStore.setItemAsync(partKey(key, i), value.slice(i * CHUNK, (i + 1) * CHUNK), opts);
    }
    await SecureStore.setItemAsync(countKey(key), String(n), opts);
  },

  async removeItem(key: string): Promise<void> {
    const n = Number(await SecureStore.getItemAsync(countKey(key), opts));
    await SecureStore.deleteItemAsync(countKey(key), opts);
    for (let i = 0; i < n; i++) await SecureStore.deleteItemAsync(partKey(key, i), opts);
  },
};
