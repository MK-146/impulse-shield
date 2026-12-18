const test = require("node:test");
const assert = require("node:assert/strict");
const VaultAndCalendar = require("../extension/engine/vaultAndCalendar.js");

test("createVaultItem and upsertVaultItem deduplicate cooling items by URL", () => {
  const now = new Date(2026, 11, 6, 23, 0, 0);
  const item1 = VaultAndCalendar.createVaultItem(
    {
      id: "v1",
      title: "Studio Headphones",
      url: "http://localhost:8765/impulse-cart.html?promo=night",
      priceAmount: 142.99,
      currency: "$",
      workSummary: "$142.99 = 9h 32m of your work",
      reasons: ["Urgency Pressure Detected"]
    },
    now
  );
  const item2 = VaultAndCalendar.createVaultItem(
    {
      id: "v2",
      title: "Studio Headphones Updated",
      url: "http://localhost:8765/impulse-cart.html",
      priceAmount: 135,
      currency: "$"
    },
    now
  );

  const step1 = VaultAndCalendar.upsertVaultItem([], item1);
  const step2 = VaultAndCalendar.upsertVaultItem(step1.list, item2);

  assert.equal(step2.updated, true);
  assert.equal(step2.list.length, 1);
  assert.equal(step2.list[0].id, "v1");
  assert.equal(step2.list[0].priceAmount, 135);
});

test("isSiteAllowlisted matches exact and subdomains without false positives", () => {
  const allowlist = ["mybank.com", "trusted.org"];
  assert.equal(VaultAndCalendar.isSiteAllowlisted("mybank.com", allowlist), true);
  assert.equal(VaultAndCalendar.isSiteAllowlisted("app.mybank.com", allowlist), true);
  assert.equal(VaultAndCalendar.isSiteAllowlisted("notmybank.com", allowlist), false);
  assert.equal(VaultAndCalendar.isSiteAllowlisted("shop.trusted.org", "trusted.org\nother.net"), true);
});

test("computeSavingsSummary totals dodged items by currency and counts trials", () => {
  const vault = [
    { id: "1", status: "dodged", priceAmount: 142.99, currency: "$" },
    { id: "2", status: "dodged", priceAmount: 500, currency: "₹" },
    { id: "3", status: "cooling", priceAmount: 99, currency: "$" }
  ];
  const trials = [
    { id: "t1", status: "active" },
    { id: "t2", status: "cancelled" }
  ];

  const summary = VaultAndCalendar.computeSavingsSummary(vault, trials);
  assert.equal(summary.dodgedCount, 2);
  assert.equal(summary.coolingCount, 1);
  assert.equal(summary.activeTrialsCount, 1);
  assert.equal(summary.cancelledTrialsCount, 1);
  assert.deepEqual(summary.totalsByCurrency, { $: 142.99, "₹": 500 });
});

test("generateTrialICS creates valid RFC 5545 calendar content 24h before charge date", () => {
  const now = new Date("2026-12-06T12:00:00.000Z");
  const trial = {
    id: "trial_abc",
    title: "StreamFlow AI, Pro; Edition",
    url: "https://example.com/cancel",
    priceLabel: "$19.99/month",
    chargeDateISO: "2026-12-13T12:00:00.000Z",
    chargeDateLabel: "Dec 13"
  };

  const ics = VaultAndCalendar.generateTrialICS(trial, now);
  assert.ok(ics.includes("\r\n"));
  assert.ok(ics.startsWith("BEGIN:VCALENDAR\r\n"));
  assert.ok(ics.includes("BEGIN:VEVENT\r\n"));
  assert.ok(ics.includes("DTSTART:20261212T120000Z\r\n"));
  assert.ok(ics.includes("SUMMARY:Cancel free trial: StreamFlow AI\\, Pro\\; Edition\r\n"));
  assert.ok(ics.includes("TRIGGER:-PT60M\r\n"));
  assert.ok(ics.endsWith("END:VCALENDAR\r\n"));
});
