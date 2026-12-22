import {
  attributionFromSignals,
  blankAttribution,
  isGoogleAdsCampaignId,
  isGoogleAdsContentId,
  isRecord,
  mergeAttribution,
  receiptAdIdsFromPageUrl,
  sanitizeAttribution,
  sanitizeSignedVisitorId,
  scrubReferrer,
  type AttributionSnapshot,
  type FormName,
} from "./attribution";
import { isUuid, idempotencyStorageKey } from "./idempotency-key";

const ATTRIBUTION_STORAGE_KEY = "sos_attr_v1";
const RECEIPT_AD_STORAGE_KEY = "sos_receipt_attr_v1";
const memoryKeys = new Map<string, string>();
let memoryReceiptAds: ReceiptAdIds | null = null;

export function resetReceiptAdMemory(): void {
  memoryReceiptAds = null;
}

export type ReceiptAdIds = {
  utm_campaign?: string;
  utm_content?: string;
  landing_path?: string;
};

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
  captureReceiptAdIds();
  return merged;
}

function readStoredReceiptAdIds(store: Pick<Storage, "getItem"> | null): ReceiptAdIds | null {
  if (!store) return memoryReceiptAds;
  try {
    const raw = store.getItem(RECEIPT_AD_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return null;
    const stored: ReceiptAdIds = {};
    if (isGoogleAdsCampaignId(parsed.utm_campaign)) stored.utm_campaign = parsed.utm_campaign.trim();
    if (isGoogleAdsContentId(parsed.utm_content)) stored.utm_content = parsed.utm_content.trim();
    if (typeof parsed.landing_path === "string" && parsed.landing_path.startsWith("/")) {
      stored.landing_path = parsed.landing_path;
    }
    return stored.utm_campaign || stored.utm_content ? stored : null;
  } catch {
    return null;
  }
}

function mergeReceiptAdIds(first: ReceiptAdIds | null, next: ReceiptAdIds): ReceiptAdIds {
  if (!first) return next;
  return {
    utm_campaign: first.utm_campaign || next.utm_campaign,
    utm_content: first.utm_content || next.utm_content,
    landing_path: first.landing_path || next.landing_path,
  };
}

/**
 * Persist Google Ads campaign/content for the receipt only.
 * CRM attribution stays on the existing sanitized snapshot.
 */
export function captureReceiptAdIds(
  pageUrl = typeof window === "undefined" ? "" : window.location.href,
  store: Pick<Storage, "getItem" | "setItem"> | null = browserStore(),
): ReceiptAdIds {
  const current = pageUrl ? receiptAdIdsFromPageUrl(pageUrl) : {};
  const merged = mergeReceiptAdIds(readStoredReceiptAdIds(store), current);
  memoryReceiptAds = merged.utm_campaign || merged.utm_content ? merged : memoryReceiptAds;
  if (store && (merged.utm_campaign || merged.utm_content)) {
    try {
      store.setItem(RECEIPT_AD_STORAGE_KEY, JSON.stringify(merged));
    } catch {
      // The in-memory copy still covers this tab if storage is blocked.
    }
  }
  return merged.utm_campaign || merged.utm_content ? merged : {};
}

const TRACKER_VID_KEY = "_tdmg_vid";
const LEAD_EVENT_ID = /^[A-Za-z0-9_-]{8,80}$/;

export type ReceiptClientSignals = {
  browser_event_id?: string;
  tdmg_vid?: string;
  consent_state?: "granted" | "denied";
  opt_out?: true;
  gpc?: true;
  referrer?: string;
  utm_campaign?: string;
  utm_content?: string;
  landing_path?: string;
};

type TrackerWindow = Window & {
  tdmg?: { lastLeadEventId?: () => unknown };
  tdmgConsent?: unknown;
  __tdmgOptOut?: unknown;
};

function trackerWindow(): TrackerWindow | null {
  if (typeof window === "undefined") return null;
  return window as TrackerWindow;
}

/** Current t.js Lead id, or undefined when the tracker is missing or the value is unusable. */
export function readLastLeadEventId(): string | undefined {
  const win = trackerWindow();
  if (!win) return undefined;
  try {
    const value = win.tdmg?.lastLeadEventId?.();
    if (typeof value !== "string") return undefined;
    const trimmed = value.trim();
    if (!LEAD_EVENT_ID.test(trimmed)) return undefined;
    return trimmed;
  } catch {
    return undefined;
  }
}

/**
 * Keep a Lead id only when it is new for this submit.
 * t.js also stores the previous id in sessionStorage, so a stale value must be dropped.
 */
export function freshBrowserLeadEventId(
  current: string | undefined,
  previous: string | undefined,
): string | undefined {
  if (!current) return undefined;
  if (previous && current === previous) return undefined;
  return current;
}

/** Signed visitor id from the tracker localStorage backup. The HttpOnly cookie is not readable here. */
export function readTrackerVisitorId(): string | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    return sanitizeSignedVisitorId(window.localStorage.getItem(TRACKER_VID_KEY));
  } catch {
    return undefined;
  }
}

function readCookieValue(name: string): string | undefined {
  if (typeof document === "undefined") return undefined;
  try {
    for (const part of document.cookie.split(";")) {
      const separator = part.indexOf("=");
      if (separator === -1) continue;
      if (part.slice(0, separator).trim() !== name) continue;
      const raw = part.slice(separator + 1).trim();
      if (!raw) return undefined;
      try {
        return decodeURIComponent(raw);
      } catch {
        return undefined;
      }
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function consentState(): "granted" | "denied" | undefined {
  const value = trackerWindow()?.tdmgConsent;
  if (value === "granted" || value === "denied") return value;
  return undefined;
}

function optedOut(): true | undefined {
  const win = trackerWindow();
  if (win?.__tdmgOptOut === true) return true;
  if (readCookieValue("tdmg_opt_out") === "1") return true;
  return undefined;
}

function gpcEnabled(): true | undefined {
  if (typeof navigator === "undefined") return undefined;
  const nav = navigator as Navigator & { globalPrivacyControl?: unknown };
  if (nav.globalPrivacyControl === true) return true;
  return undefined;
}

/**
 * Receipt-only browser signals for this submit.
 * `previousLeadEventId` is the value of lastLeadEventId() before this submit started.
 */
export function captureReceiptSignals(previousLeadEventId?: string): ReceiptClientSignals {
  const signals: ReceiptClientSignals = {};
  const browserEventId = freshBrowserLeadEventId(readLastLeadEventId(), previousLeadEventId);
  if (browserEventId) signals.browser_event_id = browserEventId;
  const visitorId = readTrackerVisitorId();
  if (visitorId) signals.tdmg_vid = visitorId;
  const consent = consentState();
  if (consent) signals.consent_state = consent;
  if (optedOut()) signals.opt_out = true;
  if (gpcEnabled()) signals.gpc = true;
  if (typeof document !== "undefined") {
    const referrer = scrubReferrer(document.referrer);
    if (referrer) signals.referrer = referrer;
  }
  const ads = captureReceiptAdIds();
  if (ads.utm_campaign) signals.utm_campaign = ads.utm_campaign;
  if (ads.utm_content) signals.utm_content = ads.utm_content;
  if (ads.landing_path) signals.landing_path = ads.landing_path;
  return signals;
}
