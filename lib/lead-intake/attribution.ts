/**
 * PII-free attribution captured with a lead.
 *
 * Allowed: UTMs, ad click ids, a scrubbed landing path, a coarse device
 * class, and the first-party `tdmg_vid` visitor cookie.
 * Never allowed: name, email, phone, street address, or free-text message.
 */

export type FormName = "quote" | "contact";

export type DeviceClass = "mobile" | "desktop" | "tablet" | "unknown";

export const TRACKING_KEYS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "utm_id",
  "gclid",
  "gbraid",
  "wbraid",
  "fbclid",
] as const;

export type TrackingKey = (typeof TRACKING_KEYS)[number];

export type AttributionSnapshot = {
  landing_path: string;
  device_class: DeviceClass;
} & Partial<Record<TrackingKey | "tdmg_vid", string>>;

const PII_PARAM_NAMES = new Set([
  "email",
  "e-mail",
  "mail",
  "phone",
  "tel",
  "telephone",
  "mobile",
  "name",
  "firstname",
  "first_name",
  "lastname",
  "last_name",
  "fullname",
  "full_name",
  "address",
  "street",
  "street_address",
  "address1",
  "address2",
  "message",
  "description",
  "comments",
  "comment",
  "notes",
  "note",
]);

const CONTROL_CHARS = /[\u0000-\u001F\u007F]/;
const LANDING_ORIGIN = "https://sosplumbingandair.com";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isFormName(value: unknown): value is FormName {
  return value === "quote" || value === "contact";
}

export function blankAttribution(): AttributionSnapshot {
  return { landing_path: "/", device_class: "unknown" };
}

export function readCookie(cookieHeader: string, name: string): string | undefined {
  if (!cookieHeader || !name) return undefined;
  for (const part of cookieHeader.split(";")) {
    const separator = part.indexOf("=");
    if (separator === -1) continue;
    const key = part.slice(0, separator).trim();
    if (key !== name) continue;
    const rawValue = part.slice(separator + 1).trim();
    if (!rawValue) return undefined;
    try {
      return decodeURIComponent(rawValue);
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export function classifyDevice(userAgent: string, maxTouchPoints = 0): DeviceClass {
  const ua = userAgent.trim();
  if (!ua) return "unknown";
  if (/iPad|Tablet|PlayBook|Silk/i.test(ua)) return "tablet";
  if (/Android/i.test(ua) && !/Mobile/i.test(ua)) return "tablet";
  if (/Macintosh/i.test(ua) && maxTouchPoints > 1) return "tablet";
  if (/Mobi|iPhone|iPod|Windows Phone|webOS/i.test(ua)) return "mobile";
  if (/Android/i.test(ua) && /Mobile/i.test(ua)) return "mobile";
  return "desktop";
}

function looksLikePhone(value: string): boolean {
  const digits = value.replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 15) return false;
  const letters = value.replace(/[^A-Za-z]/g, "");
  return letters.length <= 2;
}

/** Drop emails, phone numbers, URLs, and control characters from a tracking value. */
export function sanitizeTrackingValue(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 256) return undefined;
  if (CONTROL_CHARS.test(trimmed)) return undefined;
  if (trimmed.includes("@")) return undefined;
  if (/https?:\/\//i.test(trimmed)) return undefined;
  if (looksLikePhone(trimmed)) return undefined;
  return trimmed;
}

export type GoogleAdsReceiptContext = {
  utm_source?: unknown;
  gclid?: unknown;
  gbraid?: unknown;
  wbraid?: unknown;
};

function formattedPhoneOrEmail(value: string): boolean {
  if (value.includes("@")) return true;
  return /[\s().+-]/.test(value) && looksLikePhone(value);
}

/** Google Ads numeric campaign ids are digits only, 6 to 20 characters. */
export function isGoogleAdsCampaignId(value: unknown): value is string {
  return typeof value === "string" && /^\d{6,20}$/.test(value.trim());
}

/** Google Ads content ids are digit groups joined by underscores. */
export function isGoogleAdsContentId(value: unknown): value is string {
  return typeof value === "string" && /^\d+(?:_\d+)+$/.test(value.trim()) && value.trim().length <= 256;
}

export function isGoogleAdsReceiptContext(context: GoogleAdsReceiptContext): boolean {
  const source = typeof context.utm_source === "string" ? context.utm_source.trim().toLowerCase() : "";
  if (source === "google") return true;
  return Boolean(
    sanitizeTrackingValue(context.gclid) ||
      sanitizeTrackingValue(context.gbraid) ||
      sanitizeTrackingValue(context.wbraid),
  );
}

/**
 * Receipt-only tracking sanitizer. CRM sanitizing stays on sanitizeTrackingValue.
 * Numeric Google Ads campaign and content ids are kept only in a Google Ads context.
 */
export function sanitizeReceiptTrackingValue(
  key: string,
  value: unknown,
  context: GoogleAdsReceiptContext,
): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 256) return undefined;
  if (CONTROL_CHARS.test(trimmed)) return undefined;
  if (trimmed.includes("@")) return undefined;
  if (/https?:\/\//i.test(trimmed)) return undefined;
  if (formattedPhoneOrEmail(trimmed)) return undefined;

  if (isGoogleAdsReceiptContext(context)) {
    if (key === "utm_campaign" && isGoogleAdsCampaignId(trimmed)) return trimmed;
    if (key === "utm_content" && isGoogleAdsContentId(trimmed)) return trimmed;
  }

  return sanitizeTrackingValue(trimmed);
}

export function sanitizeVisitorId(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!/^[A-Za-z0-9._:-]{1,128}$/.test(trimmed)) return undefined;
  return trimmed;
}

/** Signed tracker visitor id (`uuid.signature`). Receipt-only; CRM sanitizing stays on sanitizeVisitorId. */
export function sanitizeSignedVisitorId(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!/^[A-Za-z0-9._:-]{1,200}$/.test(trimmed)) return undefined;
  return trimmed;
}

export const RECEIPT_TRACKING_KEYS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "gclid",
  "gbraid",
  "wbraid",
  "fbclid",
] as const;

export type ReceiptTrackingKey = (typeof RECEIPT_TRACKING_KEYS)[number];

export type ReceiptAttributionSnapshot = {
  landing_path: string;
  device_class: DeviceClass;
} & Partial<Record<ReceiptTrackingKey | "tdmg_vid", string>>;

/** Referring origin only. Path and query are dropped so a referrer cannot carry contact details. */
export function scrubReferrer(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
  if (!url.hostname || url.hostname.includes("@")) return undefined;
  return `${url.protocol}//${url.hostname}/`;
}

function receiptContextFrom(source: GoogleAdsReceiptContext): GoogleAdsReceiptContext {
  return {
    utm_source: source.utm_source,
    gclid: source.gclid,
    gbraid: source.gbraid,
    wbraid: source.wbraid,
  };
}

/** Receipt landing path. Numeric Google Ads ids stay when the Google Ads condition holds. */
export function receiptLandingPathFromPageUrl(
  pageUrl: string,
  context: GoogleAdsReceiptContext = {},
): string {
  let url: URL;
  try {
    url = new URL(pageUrl, LANDING_ORIGIN);
  } catch {
    return "/";
  }

  const pathname = sanitizePathname(url.pathname);
  const mergedContext: GoogleAdsReceiptContext = {
    utm_source: context.utm_source ?? url.searchParams.get("utm_source") ?? undefined,
    gclid: context.gclid ?? url.searchParams.get("gclid") ?? undefined,
    gbraid: context.gbraid ?? url.searchParams.get("gbraid") ?? undefined,
    wbraid: context.wbraid ?? url.searchParams.get("wbraid") ?? undefined,
  };
  const params = new URLSearchParams();
  for (const key of RECEIPT_TRACKING_KEYS) {
    const clean = sanitizeReceiptTrackingValue(key, url.searchParams.get(key) ?? undefined, mergedContext);
    if (clean) params.set(key, clean);
  }

  const query = params.toString();
  const path = query ? `${pathname}?${query}` : pathname;
  return path.length > 512 ? pathname : path;
}

function withReceiptAdIds(
  landingPath: string,
  campaign: string | undefined,
  content: string | undefined,
): string {
  let url: URL;
  try {
    url = new URL(landingPath, LANDING_ORIGIN);
  } catch {
    return landingPath;
  }
  if (campaign && !url.searchParams.get("utm_campaign")) url.searchParams.set("utm_campaign", campaign);
  if (content && !url.searchParams.get("utm_content")) url.searchParams.set("utm_content", content);
  const query = url.searchParams.toString();
  const path = query ? `${url.pathname}?${query}` : url.pathname;
  return path.length > 512 ? url.pathname : path;
}

/**
 * Receipt snapshot: contract tracking fields plus the signed `_tdmg_vid`.
 * Does not copy CRM-only keys such as `utm_id`, and does not read `tdmg_vid`.
 * `receiptIds` carries Google Ads campaign/content that CRM sanitizing drops.
 */
export function receiptAttributionSnapshot(
  attribution: AttributionSnapshot,
  visitorId: unknown,
  receiptIds: { utm_campaign?: unknown; utm_content?: unknown; landing_path?: unknown } = {},
): ReceiptAttributionSnapshot {
  const context = receiptContextFrom(attribution);
  const campaign =
    sanitizeReceiptTrackingValue("utm_campaign", receiptIds.utm_campaign, context) ??
    sanitizeReceiptTrackingValue("utm_campaign", attribution.utm_campaign, context);
  const content =
    sanitizeReceiptTrackingValue("utm_content", receiptIds.utm_content, context) ??
    sanitizeReceiptTrackingValue("utm_content", attribution.utm_content, context);

  const landingSource =
    typeof receiptIds.landing_path === "string" && receiptIds.landing_path
      ? receiptIds.landing_path
      : attribution.landing_path || "/";
  const snapshot: ReceiptAttributionSnapshot = {
    landing_path: withReceiptAdIds(receiptLandingPathFromPageUrl(landingSource, context), campaign, content),
    device_class: sanitizeDeviceClass(attribution.device_class),
  };
  for (const key of RECEIPT_TRACKING_KEYS) {
    if (key === "utm_campaign" || key === "utm_content") continue;
    const clean = sanitizeReceiptTrackingValue(key, attribution[key], context);
    if (clean) snapshot[key] = clean;
  }
  if (campaign) snapshot.utm_campaign = campaign;
  if (content) snapshot.utm_content = content;
  const signed = sanitizeSignedVisitorId(visitorId);
  if (signed) snapshot.tdmg_vid = signed;
  return snapshot;
}

/** Read Google Ads campaign/content from a landing URL for the receipt only. */
export function receiptAdIdsFromPageUrl(pageUrl: string): {
  utm_campaign?: string;
  utm_content?: string;
  landing_path?: string;
} {
  let url: URL;
  try {
    url = new URL(pageUrl, LANDING_ORIGIN);
  } catch {
    return {};
  }
  const context: GoogleAdsReceiptContext = {
    utm_source: url.searchParams.get("utm_source") ?? undefined,
    gclid: url.searchParams.get("gclid") ?? undefined,
    gbraid: url.searchParams.get("gbraid") ?? undefined,
    wbraid: url.searchParams.get("wbraid") ?? undefined,
  };
  const campaign = sanitizeReceiptTrackingValue("utm_campaign", url.searchParams.get("utm_campaign"), context);
  const content = sanitizeReceiptTrackingValue("utm_content", url.searchParams.get("utm_content"), context);
  const result: { utm_campaign?: string; utm_content?: string; landing_path?: string } = {};
  if (campaign && isGoogleAdsCampaignId(campaign)) result.utm_campaign = campaign;
  if (content && isGoogleAdsContentId(content)) result.utm_content = content;
  if (result.utm_campaign || result.utm_content) {
    result.landing_path = receiptLandingPathFromPageUrl(`${url.pathname}${url.search}`, context);
  }
  return result;
}

export function sanitizeDeviceClass(value: unknown): DeviceClass {
  if (value === "mobile" || value === "desktop" || value === "tablet" || value === "unknown") {
    return value;
  }
  return "unknown";
}

function sanitizePathname(pathname: string): string {
  if (!pathname.startsWith("/") || pathname.startsWith("//")) return "/";
  let decoded = pathname;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return "/";
  }
  if (!decoded.startsWith("/") || decoded.startsWith("//")) return "/";
  if (decoded.includes("@") || decoded.includes("\\") || decoded.includes("..")) return "/";
  if (CONTROL_CHARS.test(decoded)) return "/";
  if (decoded.length > 300) return "/";
  return decoded;
}

/**
 * Keep the path plus allowlisted tracking params. Query keys that can carry
 * name, email, phone, street address, or a message are removed.
 */
export function landingPathFromPageUrl(pageUrl: string): string {
  let url: URL;
  try {
    url = new URL(pageUrl, LANDING_ORIGIN);
  } catch {
    return "/";
  }

  const pathname = sanitizePathname(url.pathname);
  const params = new URLSearchParams();
  for (const key of TRACKING_KEYS) {
    if (PII_PARAM_NAMES.has(key)) continue;
    const clean = sanitizeTrackingValue(url.searchParams.get(key) ?? undefined);
    if (clean) params.set(key, clean);
  }

  const query = params.toString();
  const path = query ? `${pathname}?${query}` : pathname;
  return path.length > 512 ? pathname : path;
}

export function sanitizeAttribution(input: unknown): AttributionSnapshot {
  const source = isRecord(input) ? input : {};
  const snapshot: AttributionSnapshot = {
    landing_path: landingPathFromPageUrl(
      typeof source.landing_path === "string" ? source.landing_path : "/",
    ),
    device_class: sanitizeDeviceClass(source.device_class),
  };

  for (const key of TRACKING_KEYS) {
    const clean = sanitizeTrackingValue(source[key]);
    if (clean) snapshot[key] = clean;
  }

  const visitorId = sanitizeVisitorId(source.tdmg_vid);
  if (visitorId) snapshot.tdmg_vid = visitorId;
  return snapshot;
}

export function attributionFromSignals(signals: {
  pageUrl: string;
  userAgent?: string;
  maxTouchPoints?: number;
  cookie?: string;
}): AttributionSnapshot {
  let url: URL;
  try {
    url = new URL(signals.pageUrl, LANDING_ORIGIN);
  } catch {
    url = new URL(LANDING_ORIGIN);
  }

  const draft: Record<string, unknown> = {
    landing_path: `${url.pathname}${url.search}`,
    device_class: classifyDevice(signals.userAgent ?? "", signals.maxTouchPoints ?? 0),
    tdmg_vid: readCookie(signals.cookie ?? "", "tdmg_vid"),
  };

  for (const key of TRACKING_KEYS) {
    const value = url.searchParams.get(key);
    if (value) draft[key] = value;
  }

  return sanitizeAttribution(draft);
}

/** First touch wins. Later pages only fill tracking fields that are still empty. */
export function mergeAttribution(
  first: AttributionSnapshot | null,
  next: AttributionSnapshot,
): AttributionSnapshot {
  if (!first) return next;

  const merged: AttributionSnapshot = {
    landing_path: first.landing_path || next.landing_path || "/",
    device_class: first.device_class !== "unknown" ? first.device_class : next.device_class,
  };

  for (const key of TRACKING_KEYS) {
    const kept = first[key] || next[key];
    if (kept) merged[key] = kept;
  }

  const visitorId = first.tdmg_vid || next.tdmg_vid;
  if (visitorId) merged.tdmg_vid = visitorId;
  return merged;
}
