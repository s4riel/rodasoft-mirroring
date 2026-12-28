/** Reading or writing storage throws in some browsers (blocked, private mode, full): callers then keep their data in memory. */
export function safeStorage(window: Window | null, kind: 'sessionStorage' | 'localStorage'): Storage | null {
  try {
    return window?.[kind] ?? null;
  } catch {
    return null;
  }
}

export function readJson(storage: Pick<Storage, 'getItem'> | null, key: string): unknown {
  try {
    return JSON.parse(storage?.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}

/** @returns false when the value could not be kept */
export function writeJson(storage: Pick<Storage, 'setItem'> | null, key: string, value: unknown): boolean {
  try {
    if (!storage) return false;
    storage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function removeItem(storage: Pick<Storage, 'removeItem'> | null, key: string): void {
  try {
    storage?.removeItem(key);
  } catch {
    // nothing to remove
  }
}
