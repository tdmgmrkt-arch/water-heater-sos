/**
 * Server-side lead intake. Do not import this module from client components.
 *
 * Accepted inquiries get one stable `submission_id` and one stable `event_id`.
 * The same idempotency key reuses those ids for 24 hours on this server
 * instance and does not send another CRM notification or intake receipt.
 * Validation failures, honeypot hits, and notification errors are not accepted.
 *
 * The id map lives in process memory. A cold start or another instance can
 * miss a retry; the window above is what a single warm instance guarantees.
 */

import {
  isFormName,
  isRecord,
  readCookie,
  receiptAttributionSnapshot,
  sanitizeAttribution,
  sanitizeSignedVisitorId,
  sanitizeVisitorId,
  scrubReferrer,
  type AttributionSnapshot,
  type FormName,
  type ReceiptAttributionSnapshot,
} from "./attribution";
import { isUuid } from "./idempotency-key";

export const SITE_ID = "sos-plumbing-air" as const;

/** Existing Lead Connector hook the quote form posted to directly. */
export const DEFAULT_LEADCONNECTOR_WEBHOOK_URL =
  "https://services.leadconnectorhq.com/hooks/afEqVDyvYdwwENWgmTcC/webhook-trigger/5a9afcec-2903-4b2d-a14a-174f64f7adbc";

export const IDEMPOTENCY_WINDOW_MS = 24 * 60 * 60 * 1000;

const RECEIPT_TIMEOUT_MS = 2000;
const RECEIPT_ATTEMPTS = 3;
const CRM_TIMEOUT_MS = 8000;
const MAX_BODY_CHARS = 40_000;
const CONTROL_CHARS = /[\u0000-\u001F\u007F]/;
const BROWSER_EVENT_ID = /^[A-Za-z0-9_-]{8,80}$/;
const INTAKE_PATH = "/webhooks/intake/sos-plumbing-air";

const URGENCY_VALUES: Record<string, string> = {
  emergency: "Emergency",
  soon: "Soon",
  planning: "Planning",
};

export type IntakeReceipt = {
  site_id: typeof SITE_ID;
  submission_id: string;
  event_id: string;
  occurred_at: string;
  form_name?: FormName;
  browser_event_id?: string;
  attribution_snapshot: ReceiptAttributionSnapshot;
  consent_state?: "granted" | "denied";
  opt_out?: true;
  gpc?: true;
  referrer?: string;
  test?: true;
};

type ReceiptSignals = {
  browserEventId?: string;
  visitorId?: string;
  consentState?: "granted" | "denied";
  optOut?: true;
  gpc?: true;
  referrer?: string;
  utmCampaign?: string;
  utmContent?: string;
  landingPath?: string;
};

export type CrmLeadPayload = {
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  full_address: string;
  street_address: string;
  city: string;
  state: string;
  zipCode: string;
  serviceCategory: string;
  specificService: string;
  urgency: string;
  description: string;
  smsConsent: boolean;
  recaptchaToken: string;
  submittedAt: string;
  submission_id: string;
  event_id: string;
  form_name: FormName;
  idempotency_key: string;
  attribution: AttributionSnapshot;
};

type AcceptedLead = {
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  fullAddress: string;
  streetAddress: string;
  city: string;
  state: string;
  zipCode: string;
  serviceCategory: string;
  specificService: string;
  urgency: string;
  description: string;
  smsConsent: boolean;
  recaptchaToken: string;
  formName: FormName;
  idempotencyKey: string;
  attribution: AttributionSnapshot;
};

type IdempotencyRecord = {
  submissionId: string;
  eventId: string;
  occurredAt: string;
};

type StoreEntry = {
  record: IdempotencyRecord;
  expiresAt: number;
};

export class IdempotencyStore {
  private readonly entries = new Map<string, StoreEntry>();
  private readonly inflight = new Map<string, Promise<IdempotencyRecord>>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly maxEntries = 5000,
  ) {}

  async claim(
    key: string,
    ttlMs: number,
    factory: () => Promise<IdempotencyRecord>,
  ): Promise<{ record: IdempotencyRecord; duplicate: boolean }> {
    const existing = this.read(key);
    if (existing) return { record: existing, duplicate: true };

    const pending = this.inflight.get(key);
    if (pending) {
      const record = await pending;
      return { record, duplicate: true };
    }

    const pendingClaim = this.createClaim(key, ttlMs, factory);
    this.inflight.set(key, pendingClaim);
    try {
      const record = await pendingClaim;
      return { record, duplicate: false };
    } finally {
      this.inflight.delete(key);
    }
  }

  private createClaim(
    key: string,
    ttlMs: number,
    factory: () => Promise<IdempotencyRecord>,
  ): Promise<IdempotencyRecord> {
    return (async () => {
      const record = await factory();
      this.entries.set(key, { record, expiresAt: this.now() + ttlMs });
      this.evict();
      return record;
    })();
  }

  private read(key: string): IdempotencyRecord | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= this.now()) {
      this.entries.delete(key);
      return undefined;
    }
    return entry.record;
  }

  private evict(): void {
    const now = this.now();
    for (const [key, entry] of this.entries) {
      if (entry.expiresAt <= now) this.entries.delete(key);
    }
    if (this.entries.size <= this.maxEntries) return;
    const ordered = [...this.entries.entries()].sort((a, b) => a[1].expiresAt - b[1].expiresAt);
    while (this.entries.size > this.maxEntries && ordered.length > 0) {
      const next = ordered.shift();
      if (next) this.entries.delete(next[0]);
    }
  }
}

const globalForIntake = globalThis as typeof globalThis & {
  __sosLeadIntakeStore?: IdempotencyStore;
};

export function getIntakeStore(): IdempotencyStore {
  if (!globalForIntake.__sosLeadIntakeStore) {
    globalForIntake.__sosLeadIntakeStore = new IdempotencyStore();
  }
  return globalForIntake.__sosLeadIntakeStore;
}

export function leadConnectorWebhookUrl(): string {
  const override = process.env.LEADCONNECTOR_WEBHOOK_URL?.trim();
  return override || DEFAULT_LEADCONNECTOR_WEBHOOK_URL;
}

export async function notifyLeadConnector(
  payload: CrmLeadPayload,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const response = await fetchImpl(leadConnectorWebhookUrl(), {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(CRM_TIMEOUT_MS),
    cache: "no-store",
  });
  if (!response.ok) {
    throw new Error(`lead_notification_${response.status}`);
  }
}

function isBoundedId(value: string): boolean {
  return value.length > 0 && value.length <= 80 && !CONTROL_CHARS.test(value);
}

function isIsoTimestamp(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value);
}

function sanitizeBrowserEventId(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!BROWSER_EVENT_ID.test(trimmed)) return undefined;
  return trimmed;
}

function receiptVisitorId(cookieHeader: string, clientVisitorId: unknown): string | undefined {
  return (
    sanitizeSignedVisitorId(readCookie(cookieHeader, "_tdmg_vid")) ??
    sanitizeSignedVisitorId(clientVisitorId)
  );
}

function receiptSignalsFromRequest(body: Record<string, unknown>, request: Request): ReceiptSignals {
  const raw = isRecord(body.receipt) ? body.receipt : {};
  const signals: ReceiptSignals = {};
  const browserEventId = sanitizeBrowserEventId(raw.browser_event_id);
  if (browserEventId) signals.browserEventId = browserEventId;
  const visitorId = receiptVisitorId(request.headers.get("cookie") ?? "", raw.tdmg_vid);
  if (visitorId) signals.visitorId = visitorId;
  if (raw.consent_state === "granted" || raw.consent_state === "denied") {
    signals.consentState = raw.consent_state;
  }
  if (raw.opt_out === true || readCookie(request.headers.get("cookie") ?? "", "tdmg_opt_out") === "1") {
    signals.optOut = true;
  }
  if (raw.gpc === true || request.headers.get("sec-gpc") === "1") {
    signals.gpc = true;
  }
  const referrer = scrubReferrer(raw.referrer);
  if (referrer) signals.referrer = referrer;
  if (typeof raw.utm_campaign === "string") signals.utmCampaign = raw.utm_campaign;
  if (typeof raw.utm_content === "string") signals.utmContent = raw.utm_content;
  if (typeof raw.landing_path === "string") signals.landingPath = raw.landing_path;
  const attribution = isRecord(body.attribution) ? body.attribution : {};
  if (!signals.utmCampaign && typeof attribution.utm_campaign === "string") {
    signals.utmCampaign = attribution.utm_campaign;
  }
  if (!signals.utmContent && typeof attribution.utm_content === "string") {
    signals.utmContent = attribution.utm_content;
  }
  if (!signals.landingPath && typeof attribution.landing_path === "string") {
    signals.landingPath = attribution.landing_path;
  }
  return signals;
}

/** Rebuild a receipt from allowlisted fields so extra PII cannot ride along. */
export function sealIntakeReceipt(input: {
  submissionId: string;
  eventId: string;
  formName: string;
  occurredAt: string;
  attribution: unknown;
  visitorId?: unknown;
  browserEventId?: unknown;
  consentState?: unknown;
  optOut?: unknown;
  gpc?: unknown;
  referrer?: unknown;
  test?: unknown;
  utmCampaign?: unknown;
  utmContent?: unknown;
  landingPath?: unknown;
}): IntakeReceipt | null {
  if (!isFormName(input.formName)) return null;
  if (!isBoundedId(input.submissionId) || !isBoundedId(input.eventId)) return null;
  if (!isIsoTimestamp(input.occurredAt)) return null;
  const attribution = sanitizeAttribution(input.attribution);
  const receipt: IntakeReceipt = {
    site_id: SITE_ID,
    submission_id: input.submissionId,
    event_id: input.eventId,
    occurred_at: input.occurredAt,
    form_name: input.formName,
    attribution_snapshot: receiptAttributionSnapshot(attribution, input.visitorId, {
      utm_campaign: input.utmCampaign,
      utm_content: input.utmContent,
      landing_path: input.landingPath,
    }),
  };
  const browserEventId = sanitizeBrowserEventId(input.browserEventId);
  if (browserEventId) receipt.browser_event_id = browserEventId;
  if (input.consentState === "granted" || input.consentState === "denied") {
    receipt.consent_state = input.consentState;
  }
  if (input.optOut === true) receipt.opt_out = true;
  if (input.gpc === true) receipt.gpc = true;
  const referrer = scrubReferrer(input.referrer);
  if (referrer) receipt.referrer = referrer;
  if (input.test === true) receipt.test = true;
  return receipt;
}

function resolveIntakeUrl(raw: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  const path = parsed.pathname.replace(/\/+$/, "") || "/";
  if (path === "/") parsed.pathname = INTAKE_PATH;
  return parsed.toString();
}

/**
 * Optional TDMG receipt. Requires both `TDMG_INTAKE_WEBHOOK_URL` (https) and
 * `TDMG_INTAKE_SECRET`. A missing config, a non-https URL, a timeout, or a
 * network error is ignored so the visitor's inquiry still succeeds.
 * The JSON body is the sealed receipt only — no name, email, phone, street
 * address, or message. The secret is sent only in `X-TDMG-Intake-Key`.
 * Retries reuse the same submission_id and event_id.
 */
export async function deliverIntakeReceipt(
  receipt: IntakeReceipt,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const url = process.env.TDMG_INTAKE_WEBHOOK_URL?.trim();
  const secret = process.env.TDMG_INTAKE_SECRET?.trim();
  if (!url || !secret) return;

  const target = resolveIntakeUrl(url);
  if (!target) return;

  const sealed = sealIntakeReceipt({
    submissionId: receipt.submission_id,
    eventId: receipt.event_id,
    formName: receipt.form_name ?? "",
    occurredAt: receipt.occurred_at,
    attribution: receipt.attribution_snapshot,
    visitorId: receipt.attribution_snapshot.tdmg_vid,
    browserEventId: receipt.browser_event_id,
    consentState: receipt.consent_state,
    optOut: receipt.opt_out,
    gpc: receipt.gpc,
    referrer: receipt.referrer,
    test: receipt.test,
    utmCampaign: receipt.attribution_snapshot.utm_campaign,
    utmContent: receipt.attribution_snapshot.utm_content,
    landingPath: receipt.attribution_snapshot.landing_path,
  });
  if (!sealed) return;

  const body = JSON.stringify(sealed);
  for (let attempt = 0; attempt < RECEIPT_ATTEMPTS; attempt += 1) {
    try {
      const response = await fetchImpl(target, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "X-TDMG-Intake-Key": secret,
        },
        body,
        signal: AbortSignal.timeout(RECEIPT_TIMEOUT_MS),
        cache: "no-store",
      });
      if (response.ok || (response.status >= 400 && response.status < 500)) return;
    } catch {
      // The receipt is optional. Swallow timeouts and transport failures.
    }
  }
}

function optionalText(value: unknown, max: number): string | null {
  if (value == null) return "";
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length > max) return null;
  if (CONTROL_CHARS.test(trimmed)) return null;
  return trimmed;
}

function requiredText(value: unknown, max: number): string | null {
  const text = optionalText(value, max);
  if (text == null || text.length === 0) return null;
  return text;
}

function honeypotTripped(body: Record<string, unknown>): boolean {
  if (!Object.prototype.hasOwnProperty.call(body, "company_website")) return false;
  const value = body.company_website;
  if (typeof value !== "string") return true;
  return value.trim().length > 0;
}

function attributionFromBody(body: Record<string, unknown>, cookieHeader: string): AttributionSnapshot {
  const raw = isRecord(body.attribution) ? { ...body.attribution } : {};
  if (raw.tdmg_vid == null) {
    raw.tdmg_vid = readCookie(cookieHeader, "tdmg_vid");
  }
  const snapshot = sanitizeAttribution(raw);
  if (snapshot.tdmg_vid) return snapshot;
  const fromCookie = sanitizeVisitorId(readCookie(cookieHeader, "tdmg_vid"));
  if (!fromCookie) return snapshot;
  return { ...snapshot, tdmg_vid: fromCookie };
}

function validateLead(body: unknown, cookieHeader: string): { ok: true; lead: AcceptedLead } | { ok: false } {
  if (!isRecord(body) || honeypotTripped(body)) return { ok: false };

  const firstName = requiredText(body.firstName, 80);
  const lastName = requiredText(body.lastName, 80);
  const phone = requiredText(body.phone, 40);
  const email = requiredText(body.email, 254);
  const fullAddress = requiredText(body.full_address, 300);
  const streetAddress = optionalText(body.street_address, 200);
  const city = optionalText(body.city, 80);
  const state = optionalText(body.state, 40);
  const zipCode = optionalText(body.zipCode, 20);
  const serviceCategory = requiredText(body.serviceCategory, 120);
  const specificService = requiredText(body.specificService, 120);
  const urgencyRaw = requiredText(body.urgency, 40);
  const description = requiredText(body.description, 5000);
  const idempotencyKey = typeof body.idempotency_key === "string" ? body.idempotency_key.trim().toLowerCase() : "";

  if (
    !firstName ||
    !lastName ||
    !phone ||
    !email ||
    !fullAddress ||
    streetAddress == null ||
    city == null ||
    state == null ||
    zipCode == null ||
    !serviceCategory ||
    !specificService ||
    !urgencyRaw ||
    !description ||
    !isUuid(idempotencyKey) ||
    !isFormName(body.form_name)
  ) {
    return { ok: false };
  }

  const phoneDigits = phone.replace(/\D/g, "");
  if (phoneDigits.length < 10 || phoneDigits.length > 15) return { ok: false };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false };

  const urgency = URGENCY_VALUES[urgencyRaw.toLowerCase()];
  if (!urgency) return { ok: false };

  if (body.smsConsent !== undefined && typeof body.smsConsent !== "boolean") return { ok: false };

  let recaptchaToken = "";
  if (typeof body.recaptchaToken === "string") {
    const token = body.recaptchaToken.trim();
    if (token.length <= 4000 && !CONTROL_CHARS.test(token)) recaptchaToken = token;
  }

  return {
    ok: true,
    lead: {
      firstName,
      lastName,
      phone,
      email,
      fullAddress,
      streetAddress,
      city,
      state,
      zipCode,
      serviceCategory,
      specificService,
      urgency,
      description,
      smsConsent: body.smsConsent === true,
      recaptchaToken,
      formName: body.form_name,
      idempotencyKey,
      attribution: attributionFromBody(body, cookieHeader),
    },
  };
}

function toCrmPayload(lead: AcceptedLead, record: IdempotencyRecord): CrmLeadPayload {
  return {
    firstName: lead.firstName,
    lastName: lead.lastName,
    phone: lead.phone,
    email: lead.email,
    full_address: lead.fullAddress,
    street_address: lead.streetAddress,
    city: lead.city,
    state: lead.state,
    zipCode: lead.zipCode,
    serviceCategory: lead.serviceCategory,
    specificService: lead.specificService,
    urgency: lead.urgency,
    description: lead.description,
    smsConsent: lead.smsConsent,
    recaptchaToken: lead.recaptchaToken,
    submittedAt: record.occurredAt,
    submission_id: record.submissionId,
    event_id: record.eventId,
    form_name: lead.formName,
    idempotency_key: lead.idempotencyKey,
    attribution: lead.attribution,
  };
}

export type LeadIntakeDeps = {
  store?: IdempotencyStore;
  now?: () => Date;
  createId?: () => string;
  notify?: (payload: CrmLeadPayload) => Promise<void>;
  scheduleReceipt?: (receipt: IntakeReceipt) => void;
  ttlMs?: number;
};

function jsonResponse(body: Record<string, string>, status: number): Response {
  return Response.json(body, {
    status,
    headers: { "cache-control": "no-store" },
  });
}

function rejectedResponse(): Response {
  return jsonResponse({ error: "validation_failed" }, 400);
}

/**
 * Accept a quote or contact POST. Schedules an intake receipt only after the
 * CRM notification succeeds for a new idempotency key.
 */
export async function respondToLead(request: Request, deps: LeadIntakeDeps = {}): Promise<Response> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) return rejectedResponse();

  let text: string;
  try {
    text = await request.text();
  } catch {
    return rejectedResponse();
  }
  if (!text || text.length > MAX_BODY_CHARS) return rejectedResponse();

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return rejectedResponse();
  }

  const validated = validateLead(parsed, request.headers.get("cookie") ?? "");
  if (!validated.ok) return rejectedResponse();

  const lead = validated.lead;
  const receiptSignals = isRecord(parsed)
    ? receiptSignalsFromRequest(parsed, request)
    : {};
  const store = deps.store ?? getIntakeStore();
  const now = deps.now ?? (() => new Date());
  const createId = deps.createId ?? (() => crypto.randomUUID());
  const notify = deps.notify ?? ((payload: CrmLeadPayload) => notifyLeadConnector(payload));
  const ttlMs = deps.ttlMs ?? IDEMPOTENCY_WINDOW_MS;

  let claimed: { record: IdempotencyRecord; duplicate: boolean };
  try {
    claimed = await store.claim(`${lead.formName}:${lead.idempotencyKey}`, ttlMs, async () => {
      const submissionId = createId();
      let eventId = createId();
      if (eventId === submissionId) eventId = createId();
      const record: IdempotencyRecord = {
        submissionId,
        eventId,
        occurredAt: now().toISOString(),
      };
      await notify(toCrmPayload(lead, record));
      return record;
    });
  } catch {
    console.error("Lead intake notification failed");
    return jsonResponse({ error: "intake_failed" }, 500);
  }

  if (!claimed.duplicate && deps.scheduleReceipt) {
    const receipt = sealIntakeReceipt({
      submissionId: claimed.record.submissionId,
      eventId: claimed.record.eventId,
      formName: lead.formName,
      occurredAt: claimed.record.occurredAt,
      attribution: lead.attribution,
      visitorId: receiptSignals.visitorId,
      browserEventId: receiptSignals.browserEventId,
      consentState: receiptSignals.consentState,
      optOut: receiptSignals.optOut,
      gpc: receiptSignals.gpc,
      referrer: receiptSignals.referrer,
      utmCampaign: receiptSignals.utmCampaign,
      utmContent: receiptSignals.utmContent,
      landingPath: receiptSignals.landingPath,
    });
    if (receipt) {
      try {
        deps.scheduleReceipt(receipt);
      } catch {
        console.error("Lead intake receipt scheduling failed");
      }
    }
  }

  return jsonResponse(
    {
      submission_id: claimed.record.submissionId,
      event_id: claimed.record.eventId,
    },
    200,
  );
}
