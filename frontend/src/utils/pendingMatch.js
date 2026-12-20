const validKey = /^[A-Za-z0-9._-]{1,128}$/;

export function pendingMatchStore(storage, apiUrl, accountId, eventId) {
  const scope = JSON.stringify([apiUrl, accountId, eventId]);
  const storageKey = `tys:matching:${scope}`;

  function read() {
    const key = storage.getItem(storageKey);
    return key && validKey.test(key) ? key : null;
  }

  return {
    read,
    begin(makeKey) {
      const existing = read();
      if (existing) return existing;
      const key = makeKey();
      storage.setItem(storageKey, key);
      return key;
    },
    retry(key) {
      if (typeof key !== 'string' || !validKey.test(key)) throw new Error('Invalid matching retry key');
      // Replay the original key even if another tab already cleared it.
      // Don't restore a completed key or replace a newer run in storage.
      return key;
    },
    complete(key) {
      if (read() === key) storage.removeItem(storageKey);
    },
  };
}
