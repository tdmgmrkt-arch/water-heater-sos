import { isRecord, type FormName } from "./attribution";

/**
 * Lead conversion event pushed only after the backend accepts an inquiry.
 *
 * This repo has no pre-existing dataLayer lead event. GTM-PBSQZB4X, loaded
 * by the Stape custom loader in `app/layout.tsx`, can map this GA4-standard
 * `generate_lead` event. `event_id` and `submission_id` are included so Web
 * GTM, Google Ads, GA4, and Server GTM / Meta CAPI can deduplicate.
 *
 * PII policy: name, email, phone, street address, and free-text message are
 * never placed on this event. Enhanced Conversions are not sent from the
 * site today — do not add unhashed PII here. If Enhanced Conversions are
 * introduced later, send only the hashed fields GTM already expects and
 * document that exception beside this push.
 */
export const LEAD_DATALAYER_EVENT = "generate_lead" as const;

export type LeadDataLayerEvent = {
  event: typeof LEAD_DATALAYER_EVENT;
  event_id: string;
  submission_id: string;
  form_name: FormName;
};

const CONTROL_CHARS = /[\u0000-\u001F\u007F]/;

function isBoundedId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 80 && !CONTROL_CHARS.test(value);
}

export function leadDataLayerEvent(input: {
  eventId: string;
  submissionId: string;
  formName: FormName;
}): LeadDataLayerEvent {
  return {
    event: LEAD_DATALAYER_EVENT,
    event_id: input.eventId,
    submission_id: input.submissionId,
    form_name: input.formName,
  };
}

/**
 * Build the dataLayer payload from a confirmed intake response.
 * Validation errors and any extra response fields are ignored.
 */
export function trackingEventFromAcceptance(
  body: unknown,
  formName: FormName,
): LeadDataLayerEvent | null {
  if (!isRecord(body)) return null;
  const submissionId = body.submission_id;
  const eventId = body.event_id;
  if (!isBoundedId(submissionId) || !isBoundedId(eventId)) return null;
  if (formName !== "quote" && formName !== "contact") return null;
  return leadDataLayerEvent({ eventId, submissionId, formName });
}

export function pushLeadEventOnce(
  event: LeadDataLayerEvent,
  target: { dataLayer?: Record<string, unknown>[] },
  seen: Set<string>,
): boolean {
  if (event.form_name !== "quote" && event.form_name !== "contact") return false;
  if (!isBoundedId(event.event_id) || !isBoundedId(event.submission_id)) return false;
  if (seen.has(event.event_id)) return false;
  seen.add(event.event_id);
  const dataLayer = target.dataLayer ?? [];
  target.dataLayer = dataLayer;
  dataLayer.push(
    leadDataLayerEvent({
      eventId: event.event_id,
      submissionId: event.submission_id,
      formName: event.form_name,
    }),
  );
  return true;
}

const seenLeadEventIds = new Set<string>();

export function pushConfirmedLead(event: LeadDataLayerEvent): boolean {
  if (typeof window === "undefined") return false;
  window.dataLayer = window.dataLayer ?? [];
  return pushLeadEventOnce(event, window, seenLeadEventIds);
}

declare global {
  interface Window {
    dataLayer?: Record<string, unknown>[];
  }
}
