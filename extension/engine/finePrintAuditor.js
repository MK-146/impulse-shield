/**
 * Fine-Print Auditor — summarizes dense billing & cancellation terms in plain English.
 * Works 100% locally offline as a smart clause extractor, and optionally calls
 * the Gemini REST API (gemini-3.8-flash) when the user supplies their own API key.
 */
(function (root) {
  const GEMINI_MODEL = "gemini-3.8-flash";
  const GEMINI_ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

  const CLAUSE_MATCHERS = [
    { label: "Auto-renewal", rx: /(auto[-\s]?renew|automatically\s+(?:charge|renew|bill)|unless\s+cancel)/i },
    { label: "Cancel rule", rx: /(cancel|written\s+notice|prior\s+to\s+renewal|customer\s+support)/i },
    { label: "Lock-in / Fee", rx: /(termination\s+fee|cancellation\s+fee|commitment|binding\s+contract|non[-\s]?refundable)/i },
    { label: "Billing cadence", rx: /(billed\s+annually|billed\s+yearly|paid\s+upfront|processing\s+fee|service\s+fee)/i }
  ];

  function buildGeminiRequestPayload({ text, title, url }) {
    const prompt = [
      "You are a calm consumer-protection assistant reading checkout or subscription fine print.",
      "Explain any sneaky billing traps, lock-ins, extra fees, or hard cancellation rules in simple everyday English.",
      `Page title: ${String(title || "Unknown").slice(0, 120)}`,
      `Page URL: ${String(url || "Unknown").slice(0, 180)}`,
      "",
      "Fine print excerpt:",
      String(text || "").slice(0, 3500)
    ].join("\n");

    return {
      contents: [
        {
          parts: [{ text: prompt }]
        }
      ],
      generationConfig: {
        response_mime_type: "application/json",
        response_schema: {
          type: "OBJECT",
          properties: {
            summary: { type: "STRING" },
            hiddenTraps: {
              type: "ARRAY",
              items: { type: "STRING" }
            },
            howToCancel: { type: "STRING" },
            verdict: { type: "STRING" }
          },
          required: ["summary", "hiddenTraps", "howToCancel", "verdict"]
        }
      }
    };
  }

  function runLocalFinePrintRead(text) {
    const sentences = String(text || "")
      .split(/(?<=[.!?])\s+|\r?\n+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 12);

    const hiddenTraps = [];
    let cancelClue = "";

    for (const sentence of sentences) {
      for (const matcher of CLAUSE_MATCHERS) {
        if (matcher.rx.test(sentence)) {
          const formatted = `${matcher.label}: ${sentence.slice(0, 180)}`;
          if (!hiddenTraps.includes(formatted)) {
            hiddenTraps.push(formatted);
          }
          if (matcher.label === "Cancel rule" && !cancelClue) {
            cancelClue = sentence.slice(0, 180);
          }
          break;
        }
      }
      if (hiddenTraps.length >= 4) break;
    }

    const verdict =
      hiddenTraps.length >= 2 ? "risky" : hiddenTraps.length === 1 ? "caution" : "safe";

    return {
      mode: "local",
      summary:
        hiddenTraps.length > 0
          ? `Offline scan pulled ${hiddenTraps.length} important billing or cancellation clause${hiddenTraps.length === 1 ? "" : "s"}. Add an optional Gemini API key in Dashboard Settings for plain-English AI summaries.`
          : "No heavy legal traps matched locally. Add an optional Gemini API key in Dashboard Settings for AI fine-print translation.",
      hiddenTraps,
      howToCancel:
        cancelClue || "No explicit cancel instructions spotted—check account settings before starting.",
      verdict
    };
  }

  function normalizeVerdict(raw) {
    const v = String(raw || "").toLowerCase();
    if (v.includes("risk") || v.includes("high") || v.includes("danger")) return "risky";
    if (v.includes("caut") || v.includes("warn") || v.includes("watch")) return "caution";
    return "safe";
  }

  function parseGeminiResponse(apiJson) {
    const rawText = apiJson?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      throw new Error("Gemini returned an empty response.");
    }
    const parsed = JSON.parse(rawText);
    return {
      mode: "ai",
      summary: String(parsed.summary || "Audit complete."),
      hiddenTraps: Array.isArray(parsed.hiddenTraps)
        ? parsed.hiddenTraps.map((s) => String(s)).slice(0, 6)
        : [],
      howToCancel: String(parsed.howToCancel || "Check account billing settings."),
      verdict: normalizeVerdict(parsed.verdict)
    };
  }

  async function auditFinePrint({ text, title, url, apiKey, fetchImpl, timeoutMs }) {
    const cleanKey = String(apiKey || "").trim();
    if (!cleanKey) {
      return { ok: true, audit: runLocalFinePrintRead(text) };
    }

    const doFetch = fetchImpl || globalThis.fetch;
    if (typeof doFetch !== "function") {
      return { ok: false, error: "Fetch API unavailable in this environment." };
    }

    const payload = buildGeminiRequestPayload({ text, title, url });
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs || 20000) : null;
    let response;
    try {
      response = await doFetch(GEMINI_ENDPOINT, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": cleanKey
        },
        body: JSON.stringify(payload),
        signal: controller ? controller.signal : undefined
      });
    } catch (err) {
      const aborted = err && err.name === "AbortError";
      return {
        ok: false,
        error: aborted
          ? "Gemini took too long to answer. Try again in a moment."
          : "Could not reach Gemini. Check your internet connection."
      };
    } finally {
      if (timer) clearTimeout(timer);
    }

    if (!response.ok) {
      const errText = await response.text().catch(() => "");
      return {
        ok: false,
        error: `Gemini API error (${response.status}): ${errText.slice(0, 140) || "Check API key"}`
      };
    }

    try {
      const json = await response.json();
      return { ok: true, audit: parseGeminiResponse(json) };
    } catch {
      return { ok: false, error: "Gemini sent a reply we could not read. Try again." };
    }
  }

  const FinePrintAuditor = {
    GEMINI_MODEL,
    GEMINI_ENDPOINT,
    buildGeminiRequestPayload,
    runLocalFinePrintRead,
    parseGeminiResponse,
    auditFinePrint
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = FinePrintAuditor;
  } else {
    root.FinePrintAuditor = FinePrintAuditor;
  }
})(typeof globalThis !== "undefined" ? globalThis : self);
