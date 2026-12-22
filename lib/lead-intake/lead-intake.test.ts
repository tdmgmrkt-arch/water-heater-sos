import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  attributionFromSignals,
  classifyDevice,
  mergeAttribution,
  receiptAttributionSnapshot,
  sanitizeAttribution,
  sanitizeReceiptTrackingValue,
  scrubReferrer,
} from "./attribution";
import {
  captureReceiptAdIds,
  captureReceiptSignals,
  formNameFromPathname,
  freshBrowserLeadEventId,
  resetReceiptAdMemory,
} from "./client-session";
import { LEAD_DATALAYER_EVENT, pushLeadEventOnce, trackingEventFromAcceptance } from "./datalayer";
import { ensureIdempotencyKey, rotateIdempotencyKey, type KeyValueStore } from "./idempotency-key";
import {
  DEFAULT_LEADCONNECTOR_WEBHOOK_URL,
  IDEMPOTENCY_WINDOW_MS,
  IdempotencyStore,
  deliverIntakeReceipt,
  leadConnectorWebhookUrl,
  notifyLeadConnector,
  respondToLead,
  type CrmLeadPayload,
  type IntakeReceipt,
} from "./intake";

const PII = [
  "PiiFirstNamezz",
  "PiiLastNamezz",
  "pii.lead@example.com",
  "(909) 555-0199",
  "9095550199",
  "123 Secret Pine Street",
  "PiiMessagezz",
];

const IDEMPOTENCY_KEY = "11111111-1111-4111-8111-111111111111";

function memoryStore(): KeyValueStore {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
  };
}

function idFactory(): () => string {
  let n = 0;
  return () => {
    n += 1;
    return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  };
}

function leadBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    firstName: "PiiFirstNamezz",
    lastName: "PiiLastNamezz",
    phone: "(909) 555-0199",
    email: "pii.lead@example.com",
    full_address: "123 Secret Pine Street, Riverside, CA 92501",
    street_address: "123 Secret Pine Street",
    city: "Riverside",
    state: "CA",
    zipCode: "92501",
    serviceCategory: "Water Heaters",
    specificService: "Gas Water Heater Installation/Repair",
    urgency: "emergency",
    description: "No hot water. PiiMessagezz",
    smsConsent: false,
    recaptchaToken: "",
    form_name: "quote",
    idempotency_key: IDEMPOTENCY_KEY,
    company_website: "",
    attribution: {
      utm_source: "google",
      utm_campaign: "pii.lead@example.com",
      utm_term: "(909) 555-0199",
      gclid: "abc123click",
      landing_path:
        "/quote?email=pii.lead@example.com&address=123%20Secret%20Pine%20Street&gclid=abc123click&message=PiiMessagezz",
      device_class: "mobile",
      tdmg_vid: "visitor-1",
      email: "pii.lead@example.com",
      firstName: "PiiFirstNamezz",
      phone: "(909) 555-0199",
      description: "PiiMessagezz",
    },
    event_id: "client-supplied-event",
    submission_id: "client-supplied-sub",
    ...overrides,
  };
}

function leadRequest(overrides: Record<string, unknown> = {}, cookie = ""): Request {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (cookie) headers.cookie = cookie;
  return new Request("https://sosplumbingandair.com/api/leads", {
    method: "POST",
    headers,
    body: JSON.stringify(leadBody(overrides)),
  });
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>;
}

function assertNoPii(serialized: string): void {
  for (const token of PII) {
    assert.equal(serialized.includes(token), false, `unexpected PII token: ${token}`);
  }
}

describe("confirmed lead intake", () => {
  it("reuses submission_id and event_id for a retried idempotency key and notifies once", async () => {
    const notifications: CrmLeadPayload[] = [];
    const receipts: IntakeReceipt[] = [];
    const store = new IdempotencyStore();
    const deps = {
      store,
      now: () => new Date("2026-04-02T15:04:05.000Z"),
      createId: idFactory(),
      notify: async (payload: CrmLeadPayload) => {
        notifications.push(payload);
      },
      scheduleReceipt: (receipt: IntakeReceipt) => {
        receipts.push(receipt);
      },
    };

    const first = await respondToLead(leadRequest(), deps);
    const second = await respondToLead(leadRequest(), deps);
    const firstBody = await readJson(first);
    const secondBody = await readJson(second);

    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.deepEqual(Object.keys(firstBody).sort(), ["event_id", "submission_id"]);
    assert.equal(firstBody.submission_id, "00000000-0000-4000-8000-000000000001");
    assert.equal(firstBody.event_id, "00000000-0000-4000-8000-000000000002");
    assert.notEqual(firstBody.submission_id, "client-supplied-sub");
    assert.notEqual(firstBody.event_id, "client-supplied-event");
    assert.deepEqual(secondBody, firstBody);
    assert.equal(notifications.length, 1);
    assert.equal(receipts.length, 1);

    const payload = notifications[0];
    assert.equal(payload.email, "pii.lead@example.com");
    assert.equal(payload.full_address, "123 Secret Pine Street, Riverside, CA 92501");
    assert.equal(payload.description, "No hot water. PiiMessagezz");
    assert.equal(payload.urgency, "Emergency");
    assert.equal(payload.form_name, "quote");
    assert.equal(payload.submission_id, firstBody.submission_id);
    assert.equal(payload.event_id, firstBody.event_id);
    assert.equal(payload.submittedAt, "2026-04-02T15:04:05.000Z");
    assert.equal(payload.attribution.gclid, "abc123click");
    assert.equal(payload.attribution.utm_source, "google");
    assert.equal(payload.attribution.tdmg_vid, "visitor-1");
    assert.equal(payload.attribution.landing_path, "/quote?gclid=abc123click");
    assertNoPii(JSON.stringify(payload.attribution));

    const receipt = receipts[0];
    assert.deepEqual(Object.keys(receipt).sort(), [
      "attribution_snapshot",
      "event_id",
      "form_name",
      "occurred_at",
      "site_id",
      "submission_id",
    ]);
    assert.equal(receipt.site_id, "sos-plumbing-air");
    assert.equal(receipt.form_name, "quote");
    assert.equal(receipt.submission_id, firstBody.submission_id);
    assert.equal(receipt.event_id, firstBody.event_id);
    assert.equal(receipt.occurred_at, "2026-04-02T15:04:05.000Z");
    assert.equal(receipt.attribution_snapshot.gclid, "abc123click");
    assert.equal(receipt.attribution_snapshot.device_class, "mobile");
    assert.equal(receipt.attribution_snapshot.utm_campaign, undefined);
    assert.equal(receipt.attribution_snapshot.utm_term, undefined);
    assert.equal(receipt.attribution_snapshot.tdmg_vid, undefined);
    assert.equal(receipt.browser_event_id, undefined);
    assertNoPii(JSON.stringify(receipt));

    assert.deepEqual(payload, {
      firstName: "PiiFirstNamezz",
      lastName: "PiiLastNamezz",
      phone: "(909) 555-0199",
      email: "pii.lead@example.com",
      full_address: "123 Secret Pine Street, Riverside, CA 92501",
      street_address: "123 Secret Pine Street",
      city: "Riverside",
      state: "CA",
      zipCode: "92501",
      serviceCategory: "Water Heaters",
      specificService: "Gas Water Heater Installation/Repair",
      urgency: "Emergency",
      description: "No hot water. PiiMessagezz",
      smsConsent: false,
      recaptchaToken: "",
      submittedAt: "2026-04-02T15:04:05.000Z",
      submission_id: "00000000-0000-4000-8000-000000000001",
      event_id: "00000000-0000-4000-8000-000000000002",
      form_name: "quote",
      idempotency_key: IDEMPOTENCY_KEY,
      attribution: {
        landing_path: "/quote?gclid=abc123click",
        device_class: "mobile",
        utm_source: "google",
        gclid: "abc123click",
        tdmg_vid: "visitor-1",
      },
    });
  });

  it("keeps the same ids until the 24 hour window ends, then accepts a new inquiry", async () => {
    let nowMs = Date.parse("2026-04-02T15:04:05.000Z");
    const notifications: string[] = [];
    const store = new IdempotencyStore(() => nowMs);
    const createId = idFactory();
    const deps = {
      store,
      now: () => new Date(nowMs),
      createId,
      notify: async (payload: CrmLeadPayload) => {
        notifications.push(payload.submission_id);
      },
      ttlMs: IDEMPOTENCY_WINDOW_MS,
    };

    const first = await readJson(await respondToLead(leadRequest(), deps));
    nowMs += IDEMPOTENCY_WINDOW_MS - 1;
    const duringWindow = await readJson(await respondToLead(leadRequest(), deps));
    nowMs += 1;
    const afterWindow = await readJson(await respondToLead(leadRequest(), deps));

    assert.deepEqual(duringWindow, first);
    assert.equal(notifications.length, 2);
    assert.equal(notifications[0], first.submission_id);
    assert.notEqual(afterWindow.submission_id, first.submission_id);
    assert.notEqual(afterWindow.event_id, first.event_id);
    assert.equal(notifications[1], afterWindow.submission_id);
  });

  it("collapses concurrent retries of the same key into one notification", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started = 0;
    const store = new IdempotencyStore();
    const deps = {
      store,
      createId: idFactory(),
      notify: async () => {
        started += 1;
        await gate;
      },
    };

    const first = respondToLead(leadRequest(), deps);
    const second = respondToLead(leadRequest(), deps);
    await waitFor(() => started === 1);
    assert.equal(started, 1);
    release();
    const [firstResponse, secondResponse] = await Promise.all([first, second]);
    const firstBody = await readJson(firstResponse);
    const secondBody = await readJson(secondResponse);

    assert.equal(started, 1);
    assert.equal(firstResponse.status, 200);
    assert.deepEqual(secondBody, firstBody);
  });

  it("does not issue an event id or intake receipt for validation or honeypot failures", async () => {
    const cases = [
      leadRequest({ email: "not-an-email" }),
      leadRequest({ idempotency_key: "" }),
      leadRequest({ company_website: "https://spam.example" }),
      leadRequest({ urgency: "whenever" }),
      new Request("https://sosplumbingandair.com/api/leads", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ event_id: "client-supplied-event", company_website: "bot" }),
      }),
    ];

    for (const request of cases) {
      let notifications = 0;
      let receipts = 0;
      let ids = 0;
      const response = await respondToLead(request, {
        store: new IdempotencyStore(),
        createId: () => {
          ids += 1;
          return crypto.randomUUID();
        },
        notify: async () => {
          notifications += 1;
        },
        scheduleReceipt: () => {
          receipts += 1;
        },
      });
      const text = await response.text();
      assert.equal(response.status, 400);
      assert.deepEqual(JSON.parse(text), { error: "validation_failed" });
      assert.equal(text.includes("event_id"), false);
      assert.equal(text.includes("submission_id"), false);
      assert.equal(text.includes("client-supplied-event"), false);
      assert.equal(notifications, 0);
      assert.equal(receipts, 0);
      assert.equal(ids, 0);
    }

    assert.equal(
      trackingEventFromAcceptance({ error: "validation_failed", email: "pii.lead@example.com" }, "quote"),
      null,
    );
  });

  it("does not accept a lead when the CRM notification fails, and a later retry can", async () => {
    let fail = true;
    let notifications = 0;
    let receipts = 0;
    const store = new IdempotencyStore();
    const deps = {
      store,
      createId: idFactory(),
      notify: async () => {
        notifications += 1;
        if (fail) throw new Error("crm down");
      },
      scheduleReceipt: () => {
        receipts += 1;
      },
    };

    const failed = await respondToLead(leadRequest(), deps);
    const failedBody = await readJson(failed);
    fail = false;
    const recovered = await respondToLead(leadRequest(), deps);
    const recoveredBody = await readJson(recovered);

    assert.equal(failed.status, 500);
    assert.deepEqual(failedBody, { error: "intake_failed" });
    assert.equal(JSON.stringify(failedBody).includes("event_id"), false);
    assert.equal(recovered.status, 200);
    assert.equal(typeof recoveredBody.submission_id, "string");
    assert.equal(typeof recoveredBody.event_id, "string");
    assert.equal(notifications, 2);
    assert.equal(receipts, 1);
  });

  it("still accepts the lead when receipt scheduling throws", async () => {
    const response = await respondToLead(leadRequest(), {
      store: new IdempotencyStore(),
      createId: idFactory(),
      notify: async () => {},
      scheduleReceipt: () => {
        throw new Error("scheduler down");
      },
    });
    const body = await readJson(response);
    assert.equal(response.status, 200);
    assert.equal(typeof body.submission_id, "string");
    assert.equal(typeof body.event_id, "string");
  });

  it("reads tdmg_vid from the request cookie and ignores other cookies", async () => {
    const notifications: CrmLeadPayload[] = [];
    const receipts: IntakeReceipt[] = [];
    const response = await respondToLead(
      leadRequest(
        { attribution: { utm_source: "google", gclid: "abc123click", device_class: "desktop", landing_path: "/contact" } },
        "email=pii.lead@example.com; tdmg_vid=cookie-visitor; phone=9095550199",
      ),
      {
        store: new IdempotencyStore(),
        createId: idFactory(),
        notify: async (payload) => {
          notifications.push(payload);
        },
        scheduleReceipt: (receipt) => {
          receipts.push(receipt);
        },
      },
    );

    assert.equal(response.status, 200);
    assert.equal(notifications[0].attribution.tdmg_vid, "cookie-visitor");
    assert.equal(receipts[0].form_name, "quote");
    assert.equal(receipts[0].attribution_snapshot.tdmg_vid, undefined);
    assertNoPii(JSON.stringify(receipts[0]));
  });

  it("puts the signed _tdmg_vid on the receipt and leaves the HighLevel payload unchanged", async () => {
    const signed = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.signature_value";
    const notifications: CrmLeadPayload[] = [];
    const receipts: IntakeReceipt[] = [];
    const response = await respondToLead(
      leadRequest(
        {
          attribution: {
            utm_source: "google",
            utm_medium: "cpc",
            gclid: "abc123click",
            device_class: "desktop",
            landing_path: "/quote?gclid=abc123click&email=pii.lead@example.com",
            tdmg_vid: "visitor-1",
          },
          receipt: {
            browser_event_id: "lead-event-22",
            tdmg_vid: signed,
            consent_state: "granted",
            referrer: "https://www.google.com/search?q=pii.lead@example.com&email=pii.lead@example.com",
            gpc: false,
            opt_out: false,
          },
        },
        `tdmg_vid=cookie-visitor; _tdmg_vid=${encodeURIComponent(signed)}`,
      ),
      {
        store: new IdempotencyStore(),
        now: () => new Date("2026-04-02T15:04:05.000Z"),
        createId: idFactory(),
        notify: async (payload) => {
          notifications.push(payload);
        },
        scheduleReceipt: (receipt) => {
          receipts.push(receipt);
        },
      },
    );

    assert.equal(response.status, 200);
    assert.equal(notifications[0].attribution.tdmg_vid, "visitor-1");
    assert.equal(notifications[0].email, "pii.lead@example.com");
    const receipt = receipts[0];
    assert.equal(receipt.browser_event_id, "lead-event-22");
    assert.equal(receipt.attribution_snapshot.tdmg_vid, signed);
    assert.equal(receipt.attribution_snapshot.utm_source, "google");
    assert.equal(receipt.attribution_snapshot.utm_medium, "cpc");
    assert.equal(receipt.attribution_snapshot.landing_path, "/quote?gclid=abc123click");
    assert.equal(receipt.consent_state, "granted");
    assert.equal(receipt.referrer, "https://www.google.com/");
    assert.equal(receipt.gpc, undefined);
    assert.equal(receipt.opt_out, undefined);
    assert.equal(JSON.stringify(receipt).includes("pii.lead@example.com"), false);
    assertNoPii(JSON.stringify(receipt));
  });

  it("sends gpc and opt_out only from real request signals", async () => {
    const receipts: IntakeReceipt[] = [];
    const headers: Record<string, string> = {
      "content-type": "application/json",
      cookie: "tdmg_opt_out=1",
      "sec-gpc": "1",
    };
    const response = await respondToLead(
      new Request("https://sosplumbingandair.com/api/leads", {
        method: "POST",
        headers,
        body: JSON.stringify(leadBody()),
      }),
      {
        store: new IdempotencyStore(),
        createId: idFactory(),
        notify: async () => {},
        scheduleReceipt: (receipt) => {
          receipts.push(receipt);
        },
      },
    );
    assert.equal(response.status, 200);
    assert.equal(receipts[0].gpc, true);
    assert.equal(receipts[0].opt_out, true);
  });

  it("keeps the HighLevel payload byte-for-byte for an SOS-shaped Google Ads link", async () => {
    const notifications: CrmLeadPayload[] = [];
    const receipts: IntakeReceipt[] = [];
    const response = await respondToLead(
      leadRequest({
        attribution: {
          utm_source: "google",
          utm_medium: "cpc",
          utm_campaign: "23868024130",
          utm_content: "123456789012_987654321098",
          gclid: "abc123click",
          landing_path:
            "/quote?utm_source=google&utm_medium=cpc&utm_campaign=23868024130&utm_content=123456789012_987654321098&gclid=abc123click",
          device_class: "mobile",
          tdmg_vid: "visitor-1",
        },
        receipt: {
          utm_campaign: "23868024130",
          utm_content: "123456789012_987654321098",
          landing_path:
            "/quote?utm_source=google&utm_medium=cpc&utm_campaign=23868024130&utm_content=123456789012_987654321098&gclid=abc123click",
        },
      }),
      {
        store: new IdempotencyStore(),
        now: () => new Date("2026-04-02T15:04:05.000Z"),
        createId: idFactory(),
        notify: async (payload) => {
          notifications.push(payload);
        },
        scheduleReceipt: (receipt) => {
          receipts.push(receipt);
        },
      },
    );

    assert.equal(response.status, 200);
    const payload = notifications[0];
    assert.equal(
      JSON.stringify(payload),
      JSON.stringify({
        firstName: "PiiFirstNamezz",
        lastName: "PiiLastNamezz",
        phone: "(909) 555-0199",
        email: "pii.lead@example.com",
        full_address: "123 Secret Pine Street, Riverside, CA 92501",
        street_address: "123 Secret Pine Street",
        city: "Riverside",
        state: "CA",
        zipCode: "92501",
        serviceCategory: "Water Heaters",
        specificService: "Gas Water Heater Installation/Repair",
        urgency: "Emergency",
        description: "No hot water. PiiMessagezz",
        smsConsent: false,
        recaptchaToken: "",
        submittedAt: "2026-04-02T15:04:05.000Z",
        submission_id: "00000000-0000-4000-8000-000000000001",
        event_id: "00000000-0000-4000-8000-000000000002",
        form_name: "quote",
        idempotency_key: IDEMPOTENCY_KEY,
        attribution: {
          landing_path: "/quote?utm_source=google&utm_medium=cpc&utm_content=123456789012_987654321098&gclid=abc123click",
          device_class: "mobile",
          utm_source: "google",
          utm_medium: "cpc",
          utm_content: "123456789012_987654321098",
          gclid: "abc123click",
          tdmg_vid: "visitor-1",
        },
      }),
    );
    assert.equal(payload.attribution.utm_campaign, undefined);
    assert.equal(receipts[0].attribution_snapshot.utm_campaign, "23868024130");
    assert.equal(receipts[0].attribution_snapshot.utm_content, "123456789012_987654321098");
    assert.equal(receipts[0].attribution_snapshot.utm_source, "google");
    assert.equal(receipts[0].attribution_snapshot.gclid, "abc123click");
    assert.match(receipts[0].attribution_snapshot.landing_path, /utm_campaign=23868024130/);
    assertNoPii(JSON.stringify(receipts[0]));
  });

  it("carries SOS Google Ads ids through capture, storage, POST, sanitize, and seal", async () => {
    resetReceiptAdMemory();
    const store = memoryStore();
    const landing =
      "https://sosplumbingandair.com/quote?utm_source=google&utm_campaign=23868024130&utm_content=123456789012_987654321098&gclid=abc123click";
    const first = captureReceiptAdIds(landing, store);
    const afterNav = captureReceiptAdIds("https://sosplumbingandair.com/contact", store);
    assert.equal(first.utm_campaign, "23868024130");
    assert.equal(afterNav.utm_campaign, "23868024130");
    assert.equal(afterNav.utm_content, "123456789012_987654321098");
    assert.equal(store.getItem("sos_receipt_attr_v1")?.includes("23868024130"), true);

    const crmSnapshot = attributionFromSignals({
      pageUrl: landing,
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)",
    });
    assert.equal(crmSnapshot.utm_campaign, undefined);
    assert.equal(crmSnapshot.utm_source, "google");
    assert.equal(crmSnapshot.gclid, "abc123click");

    const notifications: CrmLeadPayload[] = [];
    const receipts: IntakeReceipt[] = [];
    const response = await respondToLead(
      leadRequest({
        attribution: crmSnapshot,
        receipt: {
          utm_campaign: afterNav.utm_campaign,
          utm_content: afterNav.utm_content,
          landing_path: afterNav.landing_path,
        },
      }),
      {
        store: new IdempotencyStore(),
        now: () => new Date("2026-04-02T15:04:05.000Z"),
        createId: idFactory(),
        notify: async (payload) => {
          notifications.push(payload);
        },
        scheduleReceipt: (receipt) => {
          receipts.push(receipt);
        },
      },
    );

    assert.equal(response.status, 200);
    assert.equal(notifications[0].attribution.utm_campaign, undefined);
    assert.equal(notifications[0].attribution.utm_source, "google");
    assert.equal(notifications[0].attribution.gclid, "abc123click");
    assert.equal(receipts[0].attribution_snapshot.utm_campaign, "23868024130");
    assert.equal(receipts[0].attribution_snapshot.utm_content, "123456789012_987654321098");
    assert.equal(receipts[0].attribution_snapshot.gclid, "abc123click");
    resetReceiptAdMemory();
  });
});

describe("intake receipt delivery", () => {
  const receipt: IntakeReceipt = {
    site_id: "sos-plumbing-air",
    submission_id: "00000000-0000-4000-8000-000000000001",
    event_id: "00000000-0000-4000-8000-000000000002",
    form_name: "quote",
    occurred_at: "2026-04-02T15:04:05.000Z",
    browser_event_id: "lead-event-22",
    attribution_snapshot: {
      landing_path: "/quote?gclid=abc123click",
      device_class: "mobile",
      gclid: "abc123click",
      utm_source: "google",
      tdmg_vid: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.signature_value",
    },
  };

  const poisoned = {
    ...receipt,
    email: "pii.lead@example.com",
    phone: "(909) 555-0199",
    firstName: "PiiFirstNamezz",
    description: "PiiMessagezz",
    attribution_snapshot: {
      ...receipt.attribution_snapshot,
      utm_source: "pii.lead@example.com",
      utm_term: "(909) 555-0199",
      landing_path:
        "/quote?email=pii.lead@example.com&address=123%20Secret%20Pine%20Street&gclid=abc123click&message=PiiMessagezz",
      email: "pii.lead@example.com",
      firstName: "PiiFirstNamezz",
      phone: "(909) 555-0199",
      description: "The water heater message token PiiMessagezz at 123 Secret Pine Street",
    },
  } as IntakeReceipt;

  async function withEnv(vars: Record<string, string | undefined>, run: () => Promise<void>) {
    const previous = new Map<string, string | undefined>();
    for (const [key, value] of Object.entries(vars)) {
      previous.set(key, process.env[key]);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    try {
      await run();
    } finally {
      for (const [key, value] of previous) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  }

  it("posts a strictly PII-free body with the intake key header", async () => {
    await withEnv(
      {
        TDMG_INTAKE_WEBHOOK_URL: "https://intake.example.com/hooks/lead",
        TDMG_INTAKE_SECRET: "tdmg-test-secret",
      },
      async () => {
        let posted = "";
        let header = "";
        let target = "";
        let called = 0;
        await deliverIntakeReceipt(poisoned, async (url, init) => {
          called += 1;
          target = String(url);
          posted = String(init?.body ?? "");
          header = new Headers(init?.headers).get("x-tdmg-intake-key") ?? "";
          assert.equal(init?.method, "POST");
          assert.ok(init?.signal);
          return new Response("ok");
        });

        const body = JSON.parse(posted) as IntakeReceipt;
        assert.equal(called, 1);
        assert.equal(target, "https://intake.example.com/hooks/lead");
        assert.equal(header, "tdmg-test-secret");
        assert.equal(posted.includes("tdmg-test-secret"), false);
        assert.deepEqual(Object.keys(body).sort(), [
          "attribution_snapshot",
          "browser_event_id",
          "event_id",
          "form_name",
          "occurred_at",
          "site_id",
          "submission_id",
        ]);
        assert.equal(body.site_id, "sos-plumbing-air");
        assert.equal(body.browser_event_id, "lead-event-22");
        assert.equal(body.attribution_snapshot.gclid, "abc123click");
        assert.equal(body.attribution_snapshot.utm_source, undefined);
        assert.equal(body.attribution_snapshot.landing_path, "/quote?gclid=abc123click");
        assert.equal(body.attribution_snapshot.tdmg_vid, "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.signature_value");
        assertNoPii(posted);
      },
    );
  });

  it("does not call the webhook when config is missing, not https, or the request fails", async () => {
    await withEnv(
      { TDMG_INTAKE_WEBHOOK_URL: undefined, TDMG_INTAKE_SECRET: undefined },
      async () => {
        let called = false;
        await deliverIntakeReceipt(receipt, async () => {
          called = true;
          return new Response("ok");
        });
        assert.equal(called, false);
      },
    );

    await withEnv(
      {
        TDMG_INTAKE_WEBHOOK_URL: "http://intake.example.com/hook",
        TDMG_INTAKE_SECRET: "tdmg-test-secret",
      },
      async () => {
        let called = false;
        await deliverIntakeReceipt(receipt, async () => {
          called = true;
          return new Response("ok");
        });
        assert.equal(called, false);
      },
    );

    await withEnv(
      {
        TDMG_INTAKE_WEBHOOK_URL: "https://intake.example.com/hook",
        TDMG_INTAKE_SECRET: "tdmg-test-secret",
      },
      async () => {
        const pending: Promise<void>[] = [];
        const response = await respondToLead(leadRequest(), {
          store: new IdempotencyStore(),
          createId: idFactory(),
          notify: async () => {},
          scheduleReceipt(next) {
            pending.push(
              deliverIntakeReceipt(next, async () => {
                throw new Error("timeout");
              }),
            );
          },
        });
        await Promise.all(pending);
        const body = await readJson(response);
        assert.equal(response.status, 200);
        assert.equal(typeof body.event_id, "string");
      },
    );
  });

  it("retries a failed receipt with the same submission_id and event_id", async () => {
    await withEnv(
      {
        TDMG_INTAKE_WEBHOOK_URL: "https://intake.example.com",
        TDMG_INTAKE_SECRET: "tdmg-test-secret",
      },
      async () => {
        const bodies: string[] = [];
        const targets: string[] = [];
        await deliverIntakeReceipt(receipt, async (url, init) => {
          targets.push(String(url));
          bodies.push(String(init?.body ?? ""));
          if (bodies.length < 2) throw new Error("tracker down");
          return new Response("nope", { status: 503 });
        });
        assert.equal(bodies.length, 3);
        assert.deepEqual(targets, [
          "https://intake.example.com/webhooks/intake/sos-plumbing-air",
          "https://intake.example.com/webhooks/intake/sos-plumbing-air",
          "https://intake.example.com/webhooks/intake/sos-plumbing-air",
        ]);
        const first = JSON.parse(bodies[0]) as IntakeReceipt;
        for (const posted of bodies) {
          const parsed = JSON.parse(posted) as IntakeReceipt;
          assert.equal(parsed.submission_id, first.submission_id);
          assert.equal(parsed.event_id, first.event_id);
          assert.equal(parsed.browser_event_id, "lead-event-22");
        }
      },
    );
  });
});

describe("lead connector notification", () => {
  it("posts the accepted inquiry to the existing Lead Connector hook", async () => {
    const previous = process.env.LEADCONNECTOR_WEBHOOK_URL;
    delete process.env.LEADCONNECTOR_WEBHOOK_URL;
    try {
      assert.equal(leadConnectorWebhookUrl(), DEFAULT_LEADCONNECTOR_WEBHOOK_URL);
      let target = "";
      let payload: CrmLeadPayload | undefined;
      await notifyLeadConnector(
        {
          firstName: "PiiFirstNamezz",
          lastName: "PiiLastNamezz",
          phone: "(909) 555-0199",
          email: "pii.lead@example.com",
          full_address: "123 Secret Pine Street",
          street_address: "123 Secret Pine Street",
          city: "Riverside",
          state: "CA",
          zipCode: "92501",
          serviceCategory: "Water Heaters",
          specificService: "Gas Water Heater Installation/Repair",
          urgency: "Emergency",
          description: "PiiMessagezz",
          smsConsent: false,
          recaptchaToken: "",
          submittedAt: "2026-04-02T15:04:05.000Z",
          submission_id: "00000000-0000-4000-8000-000000000001",
          event_id: "00000000-0000-4000-8000-000000000002",
          form_name: "quote",
          idempotency_key: IDEMPOTENCY_KEY,
          attribution: { landing_path: "/quote", device_class: "desktop", gclid: "abc123click" },
        },
        async (url, init) => {
          target = String(url);
          payload = JSON.parse(String(init?.body)) as CrmLeadPayload;
          return new Response("ok");
        },
      );
      assert.equal(target, DEFAULT_LEADCONNECTOR_WEBHOOK_URL);
      assert.equal(payload?.email, "pii.lead@example.com");
      assert.equal(payload?.attribution.gclid, "abc123click");
    } finally {
      if (previous === undefined) delete process.env.LEADCONNECTOR_WEBHOOK_URL;
      else process.env.LEADCONNECTOR_WEBHOOK_URL = previous;
    }
  });
});

describe("browser confirmation helpers", () => {
  it("builds a PII-free dataLayer event only from a confirmed response", () => {
    const event = trackingEventFromAcceptance(
      {
        submission_id: "sub-1",
        event_id: "evt-1",
        email: "pii.lead@example.com",
        form_name: "quote",
      },
      "contact",
    );
    assert.deepEqual(event, {
      event: LEAD_DATALAYER_EVENT,
      submission_id: "sub-1",
      event_id: "evt-1",
      form_name: "contact",
    });

    const target: { dataLayer?: Record<string, unknown>[] } = {};
    const seen = new Set<string>();
    assert.equal(event !== null && pushLeadEventOnce(event, target, seen), true);
    assert.equal(event !== null && pushLeadEventOnce(event, target, seen), false);
    assert.equal(target.dataLayer?.length, 1);
    assert.deepEqual(Object.keys(target.dataLayer?.[0] ?? {}).sort(), [
      "event",
      "event_id",
      "form_name",
      "submission_id",
    ]);
    assertNoPii(JSON.stringify(target.dataLayer));
  });

  it("rotates the idempotency key only when asked", () => {
    const store = memoryStore();
    let n = 0;
    const createId = () => {
      n += 1;
      return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
    };
    const first = ensureIdempotencyKey(store, "quote", createId);
    assert.equal(ensureIdempotencyKey(store, "quote", createId), first);
    const rotated = rotateIdempotencyKey(store, "quote", createId);
    assert.notEqual(rotated, first);
    assert.equal(ensureIdempotencyKey(store, "quote", createId), rotated);
    assert.equal(formNameFromPathname("/contact"), "contact");
    assert.equal(formNameFromPathname("/quote?service=heater"), "quote");
  });

  it("scrubs attribution signals down to click ids, UTMs, device class, and tdmg_vid", () => {
    assert.equal(classifyDevice(""), "unknown");
    assert.equal(classifyDevice("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)"), "mobile");
    assert.equal(classifyDevice("Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)"), "tablet");
    assert.equal(classifyDevice("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)"), "desktop");
    assert.equal(classifyDevice("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 5), "tablet");
    assert.equal(classifyDevice("Mozilla/5.0 (Linux; Android 13; Pixel Tablet)"), "tablet");
    assert.equal(classifyDevice("Mozilla/5.0 (Linux; Android 13; Pixel 7) Mobile"), "mobile");

    const snapshot = attributionFromSignals({
      pageUrl:
        "https://sosplumbingandair.com/quote?utm_source=google&gclid=abc123click&email=pii.lead@example.com&address=123%20Secret%20Pine%20Street",
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)",
      cookie: "email=pii.lead@example.com; tdmg_vid=visitor-1; phone=9095550199",
    });
    assert.equal(snapshot.utm_source, "google");
    assert.equal(snapshot.gclid, "abc123click");
    assert.equal(snapshot.landing_path, "/quote?utm_source=google&gclid=abc123click");
    assert.equal(snapshot.device_class, "mobile");
    assert.equal(snapshot.tdmg_vid, "visitor-1");
    assertNoPii(JSON.stringify(snapshot));

    const receiptSnapshot = receiptAttributionSnapshot(snapshot, "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.signature_value");
    assert.equal(receiptSnapshot.tdmg_vid, "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.signature_value");
    assert.equal(receiptSnapshot.utm_source, "google");
    assert.equal("utm_id" in receiptSnapshot, false);
    assert.equal(scrubReferrer("https://www.google.com/search?q=pii.lead@example.com"), "https://www.google.com/");
    assert.equal(freshBrowserLeadEventId("lead-event-22", "lead-event-11"), "lead-event-22");
    assert.equal(freshBrowserLeadEventId("lead-event-11", "lead-event-11"), undefined);
    assert.equal(freshBrowserLeadEventId(undefined, "lead-event-11"), undefined);
    resetReceiptAdMemory();
    assert.deepEqual(captureReceiptSignals("lead-event-11"), {});
    assert.equal(
      sanitizeReceiptTrackingValue("utm_campaign", "23868024130", { utm_source: "google" }),
      "23868024130",
    );
    assert.equal(
      sanitizeReceiptTrackingValue("utm_content", "123456789012_987654321098", { gclid: "abc123click" }),
      "123456789012_987654321098",
    );
    assert.equal(
      sanitizeReceiptTrackingValue("utm_campaign", "(909) 555-0199", { utm_source: "google" }),
      undefined,
    );
    assert.equal(
      sanitizeReceiptTrackingValue("utm_campaign", "pii.lead@example.com", { utm_source: "google" }),
      undefined,
    );
    assert.equal(sanitizeReceiptTrackingValue("utm_campaign", "23868024130", { utm_source: "newsletter" }), undefined);

    const next = attributionFromSignals({
      pageUrl: "https://sosplumbingandair.com/contact?gclid=secondclick&utm_medium=cpc",
      userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
    });
    const merged = mergeAttribution(snapshot, next);
    assert.equal(merged.gclid, "abc123click");
    assert.equal(merged.utm_medium, "cpc");
    assert.equal(merged.landing_path, snapshot.landing_path);
    assert.equal(merged.device_class, "mobile");

    const scrubbed = sanitizeAttribution({
      utm_term: "(909) 555-0199",
      utm_campaign: "pii.lead@example.com",
      gclid: "abc123click",
      landing_path: "/quote?utm_term=9095550199&gclid=abc123click",
      device_class: "desktop",
      email: "pii.lead@example.com",
      firstName: "PiiFirstNamezz",
    });
    assert.equal(scrubbed.utm_term, undefined);
    assert.equal(scrubbed.utm_campaign, undefined);
    assert.equal(scrubbed.gclid, "abc123click");
    assert.equal(scrubbed.landing_path, "/quote?gclid=abc123click");
    assertNoPii(JSON.stringify(scrubbed));
  });
});

async function waitFor(predicate: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw new Error("timed out waiting for condition");
}
