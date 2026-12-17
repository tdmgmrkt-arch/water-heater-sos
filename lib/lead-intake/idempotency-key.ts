const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

export type KeyValueStore = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

export function idempotencyStorageKey(formName: string): string {
  return `sos_idempotency:${formName}`;
}

/**
 * One key per form session. A refresh or retry reads the same key.
 * Call `rotateIdempotencyKey` only after the backend accepts the lead
 * or the visitor resets the form.
 */
export function ensureIdempotencyKey(
  store: KeyValueStore,
  formName: string,
  createId: () => string,
): string {
  const storageKey = idempotencyStorageKey(formName);
  const existing = store.getItem(storageKey);
  if (existing && isUuid(existing)) return existing;
  const created = createId();
  store.setItem(storageKey, created);
  return created;
}

export function rotateIdempotencyKey(
  store: KeyValueStore,
  formName: string,
  createId: () => string,
): string {
  const created = createId();
  store.setItem(idempotencyStorageKey(formName), created);
  return created;
}
