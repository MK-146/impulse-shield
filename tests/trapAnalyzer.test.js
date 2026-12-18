const test = require("node:test");
const assert = require("node:assert/strict");
const TrapAnalyzer = require("../extension/engine/trapAnalyzer.js");

test("detects sneaky 7-day free trial, phone cancel trap, confirm-shaming, and pre-checked add-on", () => {
  const result = TrapAnalyzer.analyzePage({
    text: `
      StreamFlow AI Pro
      $0.00 due today. Unlock unlimited exports with your 7-day free trial.
      By clicking above, you start a 7-day free trial that automatically charges $19.99/month
      unless canceled at least 48 hours prior to renewal by calling customer support.
      All recurring charges are non-refundable.
    `,
    interactiveLabels: [
      "Start My 7-Day Free Trial",
      "No thanks, I prefer falling behind on productivity"
    ],
    checkboxes: [
      { checked: true, label: "Add Priority Support Membership (+$4.99/mo)" }
    ],
    settings: { currency: "$", hourlyRate: 20, curfewStart: 22, curfewEnd: 6 },
    nowDate: new Date(2026, 11, 6, 14, 0, 0) // Dec 6, 2026 2:00 PM
  });

  assert.equal(result.shouldShow, true);
  assert.equal(result.riskLevel, "high");
  assert.equal(result.trial.trialDays, 7);
  assert.equal(result.trial.chargeDateLabel, "Dec 13");
  assert.equal(result.recurring.amount, 19.99);
  assert.equal(result.recurring.cadence, "month");
  assert.equal(result.workCost.minutes, 60);

  const trapIds = result.traps.map((t) => t.id);
  assert.ok(trapIds.includes("auto-renew-trap"));
  assert.ok(trapIds.includes("buried-cancel-friction"));
  assert.ok(trapIds.includes("confirm-shaming"));
  assert.ok(trapIds.includes("prechecked-addon"));
  assert.equal(trapIds.includes("late-night-impulse"), false);
});

test("detects late-night impulse cart, urgency pressure, and reacts when checkbox is unticked", () => {
  const baseInput = {
    text: `
      Your Express Cart
      Offer expires in 04:59 — Only 2 left in stock! 19 shoppers are viewing this right now.
      Noise-Canceling Studio Headphones $135.00
      Order Total $142.99
    `,
    interactiveLabels: ["Complete Purchase — $142.99"],
    settings: { currency: "$", hourlyRate: 15, curfewStart: 22, curfewEnd: 6 },
    nowDate: new Date(2026, 11, 6, 1, 30, 0) // 1:30 AM
  };

  const checkedResult = TrapAnalyzer.analyzePage({
    ...baseInput,
    checkboxes: [{ checked: true, label: "Route Package Protection & Express Insurance (+$7.99)" }]
  });

  assert.equal(checkedResult.shouldShow, true);
  assert.equal(checkedResult.riskLevel, "high");
  assert.equal(checkedResult.lateNight, true);
  assert.equal(checkedResult.primaryPrice.amount, 142.99);
  assert.match(checkedResult.workCost.summary, /9h 32m of your work/);

  const checkedTrapIds = checkedResult.traps.map((t) => t.id);
  assert.ok(checkedTrapIds.includes("fake-urgency"));
  assert.ok(checkedTrapIds.includes("prechecked-addon"));
  assert.ok(checkedTrapIds.includes("late-night-impulse"));

  const uncheckedResult = TrapAnalyzer.analyzePage({
    ...baseInput,
    checkboxes: [{ checked: false, label: "Route Package Protection & Express Insurance (+$7.99)" }]
  });
  assert.equal(
    uncheckedResult.traps.some((t) => t.id === "prechecked-addon"),
    false
  );
});

test("detects annual-billed-upfront illusion on monthly-looking plan", () => {
  const result = TrapAnalyzer.analyzePage({
    text: `
      CloudVault Creator Plan
      $12/mo
      14-day free trial, then billed annually ($144 paid upfront). Plan auto-renews every year.
    `,
    interactiveLabels: ["Subscribe Now"],
    settings: { currency: "$", hourlyRate: 15 },
    nowDate: new Date(2026, 11, 6, 12, 0, 0)
  });

  assert.equal(result.shouldShow, true);
  assert.equal(result.trial.trialDays, 14);
  const trapIds = result.traps.map((t) => t.id);
  assert.ok(trapIds.includes("annual-upfront-trap"));
  assert.ok(trapIds.includes("auto-renew-trap"));
});

test("stays completely quiet on ordinary reading articles", () => {
  const result = TrapAnalyzer.analyzePage({
    text: `
      Why Manual Pour-Over Coffee Tastes Better on Sunday Mornings
      Last weekend I finally gave my hand grinder a fair trial in the kitchen.
      Grinding fresh beans costs less than a $5 cafe latte and sets a calm pace for the day.
    `,
    interactiveLabels: ["Back to Playground"],
    checkboxes: [],
    settings: { currency: "$", hourlyRate: 15 },
    nowDate: new Date(2026, 11, 6, 1, 30, 0)
  });

  assert.equal(result.shouldShow, false);
  assert.equal(result.riskLevel, "clean");
  assert.equal(result.traps.length, 0);
});

test("supports non-USD currencies such as INR", () => {
  const result = TrapAnalyzer.analyzePage({
    text: "Start your 30-day free trial today, then ₹499/month. Auto-renews monthly.",
    interactiveLabels: ["Start Trial"],
    settings: { currency: "₹", hourlyRate: 300 },
    nowDate: new Date(2026, 11, 6, 15, 0, 0)
  });

  assert.equal(result.shouldShow, true);
  assert.equal(result.primaryPrice.currency, "₹");
  assert.match(result.workCost.summary, /^₹499 = 1h 40m of your work$/);
});

test("converts USD page prices into INR work hours when user earns in INR", () => {
  const result = TrapAnalyzer.analyzePage({
    text: "$0.00 due today. 7-day free trial then $19.99/month auto-renews.",
    interactiveLabels: ["Start Trial"],
    settings: { currency: "₹", hourlyRate: 300 },
    nowDate: new Date(2026, 11, 6, 15, 0, 0)
  });

  assert.equal(result.workCost.convertedCurrency, "₹");
  assert.match(result.workCost.summary, /^\$19\.99 \(~₹1,699\) = 5h 40m of your work$/);
  const trapIds = result.traps.map((t) => t.id);
  assert.ok(trapIds.includes("zero-today-decoy"));
});

test("detects contract lock-in fees, drip pricing fees, and skips $0 on total line", () => {
  const result = TrapAnalyzer.analyzePage({
    text: `
      Total due today: $0.00
      14-day free trial, then billed annually ($144 paid upfront) plus a $4.95 processing fee.
      12-month commitment applies with a $25 early cancellation fee.
      Order Total: $144.00
    `,
    interactiveLabels: ["Subscribe Now"],
    settings: { currency: "$", hourlyRate: 20 },
    nowDate: new Date(2026, 11, 6, 15, 0, 0)
  });

  assert.equal(result.primaryPrice.amount, 144);
  const trapIds = result.traps.map((t) => t.id);
  assert.ok(trapIds.includes("early-termination-lockin"));
  assert.ok(trapIds.includes("drip-pricing-fees"));
  assert.ok(trapIds.includes("annual-upfront-trap"));

  const excerpt = TrapAnalyzer.extractFinePrintExcerpt(
    "Header welcome\n12-month commitment with $25 early cancellation fee.\nFooter links"
  );
  assert.ok(excerpt.startsWith("12-month commitment"));
});

test("picks the main plan price over a cheaper add-on listed first", () => {
  const result = TrapAnalyzer.analyzePage({
    text: `
      Add Priority Support Membership (+$4.99/mo) for faster queue access
      You start a 7-day free trial that automatically charges $19.99/month unless canceled.
    `,
    interactiveLabels: ["Start My 7-Day Free Trial"],
    nowDate: new Date(2026, 11, 6, 14, 0, 0)
  });
  assert.equal(result.recurring.amount, 19.99);
  assert.match(result.headline, /\$19\.99\/month/);
});

test("prose mentioning 'checkout' or 'subscriptions' is not a checkout page", () => {
  const result = TrapAnalyzer.analyzePage({
    text: "An ordinary page with no checkout buttons or subscriptions. A latte costs $5.",
    interactiveLabels: ["Back to Playground"],
    nowDate: new Date(2026, 11, 6, 14, 0, 0)
  });
  assert.equal(result.shouldShow, false);
  assert.equal(result.hasCheckoutSignals, false);
});

test("a newsletter 'Subscribe' button alone is not checkout intent, even late at night", () => {
  const result = TrapAnalyzer.analyzePage({
    text: "Gardening tips. Seeds cost about $3.",
    interactiveLabels: ["Subscribe"],
    nowDate: new Date(2026, 11, 6, 23, 30, 0)
  });
  assert.equal(result.shouldShow, false);
});

test("'Subscribe' counts as checkout intent when a recurring price is shown", () => {
  const result = TrapAnalyzer.analyzePage({
    text: "Premium plan $9/month.",
    interactiveLabels: ["Subscribe"],
    nowDate: new Date(2026, 11, 6, 14, 0, 0)
  });
  assert.equal(result.hasCheckoutSignals, true);
  assert.equal(result.shouldShow, true);
});

test("plain product page with Add to Cart is an 'info' price check, not a warning", () => {
  const result = TrapAnalyzer.analyzePage({
    text: "Steel Kettle. Price: $45.00",
    interactiveLabels: ["Add to Cart"],
    settings: { hourlyRate: 15 },
    nowDate: new Date(2026, 11, 6, 14, 0, 0)
  });
  assert.equal(result.riskLevel, "info");
  assert.equal(result.traps.length, 0);
  assert.equal(result.workCost.label, "3h 0m of your work");
});

test("huge pages are capped and still analysed quickly", () => {
  const text = "lorem ipsum ".repeat(200000) + " 7-day free trial then $9.99/month auto-renews";
  const started = Date.now();
  const result = TrapAnalyzer.analyzePage({ text, interactiveLabels: [], nowDate: new Date(2026, 11, 6, 14) });
  assert.ok(Date.now() - started < 1500, "analysis took too long");
  assert.equal(result.trial, null, "text beyond the cap is ignored");
});

test("zero-today decoy title uses the page currency", () => {
  const result = TrapAnalyzer.analyzePage({
    text: "₹0 due today. 7-day free trial, then ₹499/month. Auto-renews.",
    interactiveLabels: ["Start Free Trial"],
    nowDate: new Date(2026, 11, 6, 14)
  });
  const decoy = result.traps.find((t) => t.id === "zero-today-decoy");
  assert.ok(decoy);
  assert.equal(decoy.title, '"₹0 Today" Decoy');
});
