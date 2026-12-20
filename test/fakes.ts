// Shared test doubles. Values are obviously fake.
export const FAKE_TOKEN = "123456:TEST";

export function fakeKV() {
  const store = new Map<string, string>();
  return {
    store,
    async get(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    async put(key: string, value: string, _opts?: any) {
      store.set(key, value);
    },
    async delete(key: string) {
      store.delete(key);
    },
    async list(opts: { prefix?: string } = {}) {
      const keys = [...store.keys()].filter(k => !opts.prefix || k.startsWith(opts.prefix)).map(name => ({ name }));
      return { keys, list_complete: true };
    },
  };
}

export function fakeEnv(extra: Record<string, any> = {}): any {
  return { PAPER_KV: fakeKV(), TELEGRAM_BOT_TOKEN: FAKE_TOKEN, LOG_LEVEL: "error", ...extra };
}
