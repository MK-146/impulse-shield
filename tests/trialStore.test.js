const test = require("node:test");
const assert = require("node:assert/strict");
const TrialStore = require("../extension/engine/trialStore.js");

test("createTrialRecord sets charge date and normalized urlKey", () => {
  const now = new Date(2026, 11, 6, 12, 0, 0);
  const record = TrialStore.createTrialRecord(
    {
      title: "StreamFlow AI Pro",
      url: "http://localhost:8765/sneaky-trial.html?ref=ad#top",
      trialDays: 7,
      priceLabel: "$19.99/month"
    },
    now
  );

  assert.equal(record.status, "active");
  assert.equal(record.urlKey, "http://localhost:8765/sneaky-trial.html");
  assert.equal(record.chargeDateLabel, "Dec 13");
  assert.equal(record.priceLabel, "$19.99/month");
});

test("computeAlarmPlan schedules 48h and 24h alarms for a 7-day trial", () => {
  const now = new Date(2026, 11, 6, 12, 0, 0);
  const record = TrialStore.createTrialRecord({ trialDays: 7 }, now);
  const plan = TrialStore.computeAlarmPlan(record, now);

  assert.equal(plan.length, 2);
  assert.equal(plan[0].kind, "48h");
  assert.equal(plan[1].kind, "24h");
  assert.deepEqual(TrialStore.parseAlarmName(plan[0].alarmName), {
    trialId: record.id,
    kind: "48h"
  });
});

test("computeAlarmPlan falls back to halfway alarm for a 1-day trial", () => {
  const now = new Date(2026, 11, 6, 12, 0, 0);
  const record = TrialStore.createTrialRecord({ trialDays: 1 }, now);
  const plan = TrialStore.computeAlarmPlan(record, now);

  assert.equal(plan.length, 1);
  assert.equal(plan[0].kind, "soon");
  const hoursUntilAlarm = Math.round((plan[0].when - now.getTime()) / (60 * 60 * 1000));
  assert.equal(hoursUntilAlarm, 12);
});

test("upsertTrial deduplicates active trials on the same URL", () => {
  const now = new Date(2026, 11, 6, 12, 0, 0);
  const first = TrialStore.createTrialRecord(
    { id: "t1", title: "First", url: "https://app.example.com/signup?a=1", trialDays: 7 },
    now
  );
  const second = TrialStore.createTrialRecord(
    { id: "t2", title: "Second", url: "https://app.example.com/signup?a=2", trialDays: 14 },
    now
  );

  const res1 = TrialStore.upsertTrial([], first);
  const res2 = TrialStore.upsertTrial(res1.list, second);

  assert.equal(res2.updated, true);
  assert.equal(res2.list.length, 1);
  assert.equal(res2.list[0].id, "t1");
  assert.equal(res2.list[0].trialDays, 14);
});

test("formatCountdown returns human-readable remaining time", () => {
  const now = new Date(2026, 11, 6, 12, 0, 0);
  const in7Days = new Date(2026, 11, 13, 12, 0, 0).toISOString();
  const in12Hours = new Date(2026, 11, 7, 0, 0, 0).toISOString();
  const past = new Date(2026, 11, 5, 12, 0, 0).toISOString();

  assert.equal(TrialStore.formatCountdown(in7Days, now), "7 days left");
  assert.equal(TrialStore.formatCountdown(in12Hours, now), "Bills in < 24h");
  assert.equal(TrialStore.formatCountdown(past, now), "Billing due");
});
