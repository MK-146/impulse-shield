const test = require("node:test");
const assert = require("node:assert/strict");
const FinePrintAuditor = require("../extension/engine/finePrintAuditor.js");

test("falls back cleanly to offline clause extraction when no API key is provided", async () => {
  const res = await FinePrintAuditor.auditFinePrint({
    text: `
      Welcome to StreamFlow.
      7-day free trial automatically charges $19.99/month unless canceled 48 hours prior to renewal.
      You must call customer support to cancel.
      All recurring charges are non-refundable.
    `,
    title: "StreamFlow Pro",
    url: "https://example.com/signup",
    apiKey: ""
  });

  assert.equal(res.ok, true);
  assert.equal(res.audit.mode, "local");
  assert.equal(res.audit.verdict, "risky");
  assert.ok(res.audit.hiddenTraps.length >= 2);
  assert.match(res.audit.howToCancel, /cancel/i);
});

test("builds Gemini 3.8 Flash REST payload without deprecated sampling fields", () => {
  const payload = FinePrintAuditor.buildGeminiRequestPayload({
    text: "Billed annually ($144 paid upfront) with $25 early termination fee.",
    title: "CloudVault",
    url: "https://example.com/plan"
  });

  assert.equal(FinePrintAuditor.GEMINI_MODEL, "gemini-3.8-flash");
  assert.equal(payload.generationConfig.response_mime_type, "application/json");
  assert.ok(payload.generationConfig.response_schema);
  assert.equal("temperature" in payload.generationConfig, false);
  assert.equal("top_p" in payload.generationConfig, false);
  assert.equal("top_k" in payload.generationConfig, false);
});

test("sends x-goog-api-key header and parses structured Gemini response", async () => {
  let capturedUrl = "";
  let capturedInit = null;

  const mockFetch = async (url, init) => {
    capturedUrl = url;
    capturedInit = init;
    return {
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    summary: "Bills $144 upfront for 12 months with an early exit fee.",
                    hiddenTraps: ["Upfront annual billing", "$25 early cancellation fee"],
                    howToCancel: "Cancel before the 14-day trial ends.",
                    verdict: "risky"
                  })
                }
              ]
            }
          }
        ]
      })
    };
  };

  const res = await FinePrintAuditor.auditFinePrint({
    text: "14-day free trial then $144 billed annually.",
    title: "CloudVault",
    url: "https://example.com/plan",
    apiKey: "test-key-123",
    fetchImpl: mockFetch
  });

  assert.equal(res.ok, true);
  assert.equal(capturedUrl, FinePrintAuditor.GEMINI_ENDPOINT);
  assert.equal(capturedInit.headers["x-goog-api-key"], "test-key-123");
  assert.equal(res.audit.mode, "ai");
  assert.equal(res.audit.verdict, "risky");
  assert.equal(res.audit.hiddenTraps.length, 2);
});

test("surfaces HTTP errors cleanly when Gemini API rejects request", async () => {
  const mockFetch = async () => ({
    ok: false,
    status: 401,
    text: async () => "API key not valid"
  });

  const res = await FinePrintAuditor.auditFinePrint({
    text: "Terms text",
    apiKey: "bad-key",
    fetchImpl: mockFetch
  });

  assert.equal(res.ok, false);
  assert.match(res.error, /401/);
});

test("returns a friendly error when the network fails", async () => {
  const res = await FinePrintAuditor.auditFinePrint({
    text: "Auto-renews monthly.",
    apiKey: "test-key",
    fetchImpl: async () => {
      throw new TypeError("Failed to fetch");
    }
  });
  assert.equal(res.ok, false);
  assert.match(res.error, /internet connection/);
});

test("aborts and reports a timeout when Gemini is too slow", async () => {
  const res = await FinePrintAuditor.auditFinePrint({
    text: "Auto-renews monthly.",
    apiKey: "test-key",
    timeoutMs: 50,
    fetchImpl: (_url, opts) =>
      new Promise((_resolve, reject) => {
        opts.signal.addEventListener("abort", () => {
          const err = new Error("aborted");
          err.name = "AbortError";
          reject(err);
        });
      })
  });
  assert.equal(res.ok, false);
  assert.match(res.error, /too long/);
});

test("returns a friendly error when Gemini replies with malformed JSON", async () => {
  const res = await FinePrintAuditor.auditFinePrint({
    text: "Auto-renews monthly.",
    apiKey: "test-key",
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ candidates: [{ content: { parts: [{ text: "not json" }] } }] })
    })
  });
  assert.equal(res.ok, false);
  assert.match(res.error, /could not read/);
});
