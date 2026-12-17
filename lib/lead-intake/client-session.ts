import {
  attributionFromSignals,
  blankAttribution,
  isRecord,
  mergeAttribution,
  sanitizeAttribution,
  type AttributionSnapshot,
  type FormName,
} from "./attribution";
import { isUuid, idempotencyStorageKey } from "./idempotency-key";

const ATTRIBUTION_STORAGE_KEY = "sos_attr_v1";
const memoryKeys = new Map<string, string>();

export function formNameFromPathname(pathname: string): FormName {
  const path = pathname.split(/[?#]/)[0] || "/";
  if (path === "/contact" || path.startsWith("/contact/")) return "contact";
  return "quote";
}

function browserStore(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    const probe = "__sos_storage_probe__";
    window.sessionStorage.setItem(probe, "1");
    window.sessionStorage.removeItem(probe);
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/** Stable for this form session until a confirmed submit or an explicit reset. */
export function ensureFormIdempotencyKey(formName: FormName): string {
  const storageKey = idempotencyStorageKey(formName);
  const store = browserStore();
  if (store) {
    try {
      const existing = store.getItem(storageKey);
      if (existing && isUuid(existing)) {
        memoryKeys.set(formName, existing);
        return existing;
      }
    } catch {
      // sessionStorage can throw even after a successful probe. Fall through.
    }
  }

  const cached = memoryKeys.get(formName);
  if (cached && isUuid(cached)) return cached;

  const created = crypto.randomUUID();
  memoryKeys.set(formName, created);
  if (store) {
    try {
      store.setItem(storageKey, created);
    } catch {
      // The in-memory key still dedupes this tab if storage is blocked.
    }
  }
  return created;
}

export function rotateFormIdempotencyKey(formName: FormName): string {
  const created = crypto.randomUUID();
  memoryKeys.set(formName, created);
  const store = browserStore();
  if (store) {
    try {
      store.setItem(idempotencyStorageKey(formName), created);
    } catch {
      // Rotation still applies for the rest of this page view.
    }
  }
  return created;
}

function readStoredAttribution(): AttributionSnapshot | null {
  const store = browserStore();
  if (!store) return null;
  try {
    const raw = store.getItem(ATTRIBUTION_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return null;
    return sanitizeAttribution(parsed);
  } catch {
    return null;
  }
}

/**
 * Record the landing snapshot, then keep it across in-app navigations.
 * Safe to call on every page. Returns a scrubbed snapshot for the form POST.
 */
export function captureAttribution(): AttributionSnapshot {
  if (typeof window === "undefined") return blankAttribution();

  const current = attributionFromSignals({
    pageUrl: window.location.href,
    userAgent: window.navigator?.userAgent ?? "",
    maxTouchPoints: window.navigator?.maxTouchPoints ?? 0,
    cookie: document.cookie,
  });
  const merged = mergeAttribution(readStoredAttribution(), current);
  const store = browserStore();
  if (store) {
    try {
      store.setItem(ATTRIBUTION_STORAGE_KEY, JSON.stringify(merged));
    } catch {
      // The snapshot is still returned for this submission.
    }
  }
  return merged;
}
