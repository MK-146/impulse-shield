/**
 * Pure helper functions for building tracked trial records and alarm schedules.
 * Used by background.js (via importScripts) and popup.js, and testable in Node.js.
 */
(function (root) {
  const HOUR_MS = 60 * 60 * 1000;
  const DAY_MS = 24 * HOUR_MS;

  function normalizeUrlForKey(rawUrl) {
    try {
      const u = new URL(rawUrl);
      return `${u.origin}${u.pathname}`;
    } catch {
      return String(rawUrl || "");
    }
  }

  function createTrialRecord(payload = {}, nowDate = new Date()) {
    const nowMs = nowDate.getTime();
    const trialDays =
      Number.isFinite(payload.trialDays) && payload.trialDays > 0
        ? payload.trialDays
        : 7;

    let chargeDateMs;
    if (payload.chargeDateISO) {
      const parsed = Date.parse(payload.chargeDateISO);
      chargeDateMs = Number.isFinite(parsed) ? parsed : nowMs + trialDays * DAY_MS;
    } else {
      chargeDateMs = nowMs + trialDays * DAY_MS;
    }

    const chargeDate = new Date(chargeDateMs);
    const chargeDateLabel =
      payload.chargeDateLabel ||
      chargeDate.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: chargeDate.getFullYear() !== nowDate.getFullYear() ? "numeric" : undefined
      });

    const id = payload.id || `trial_${nowMs}_${Math.random().toString(36).slice(2, 7)}`;

    return {
      id,
      title: String(payload.title || "Subscription Trial").trim().slice(0, 80),
      url: String(payload.url || ""),
      urlKey: normalizeUrlForKey(payload.url || ""),
      trialDays,
      chargeDateISO: chargeDate.toISOString(),
      chargeDateLabel,
      priceLabel: String(payload.priceLabel || "Recurring fee"),
      status: "active", // "active" | "cancelled"
      createdAtISO: new Date(nowMs).toISOString()
    };
  }

  /**
   * Computes which Chrome alarm timestamps (48h and 24h before charge, or halfway
   * for very short trials) should be scheduled for a trial record.
   */
  function computeAlarmPlan(trial, nowDate = new Date()) {
    const nowMs = nowDate.getTime();
    const chargeMs = Date.parse(trial.chargeDateISO);
    if (!Number.isFinite(chargeMs) || chargeMs <= nowMs + 60_000) {
      return [];
    }

    const alarms = [];
    const fortyEightHoursBefore = chargeMs - 48 * HOUR_MS;
    const twentyFourHoursBefore = chargeMs - 24 * HOUR_MS;

    if (fortyEightHoursBefore > nowMs + 60_000) {
      alarms.push({
        alarmName: `trial:${trial.id}:48h`,
        when: fortyEightHoursBefore,
        kind: "48h"
      });
    }

    if (twentyFourHoursBefore > nowMs + 60_000) {
      alarms.push({
        alarmName: `trial:${trial.id}:24h`,
        when: twentyFourHoursBefore,
        kind: "24h"
      });
    }

    // Fallback for ultra-short trials (e.g., 24-hour trial)
    if (alarms.length === 0) {
      const halfway = nowMs + Math.round((chargeMs - nowMs) * 0.5);
      alarms.push({
        alarmName: `trial:${trial.id}:soon`,
        when: halfway,
        kind: "soon"
      });
    }

    return alarms;
  }

  function parseAlarmName(alarmName) {
    const match = String(alarmName || "").match(/^trial:([^:]+):(48h|24h|soon)$/);
    if (!match) return null;
    return { trialId: match[1], kind: match[2] };
  }

  function formatCountdown(chargeDateISO, nowDate = new Date()) {
    const chargeMs = Date.parse(chargeDateISO);
    if (!Number.isFinite(chargeMs)) return "Date unknown";
    const diffMs = chargeMs - nowDate.getTime();
    if (diffMs <= 0) return "Billing due";
    const daysLeft = Math.ceil(diffMs / DAY_MS);
    if (daysLeft <= 1) return "Bills in < 24h";
    return `${daysLeft} days left`;
  }

  function upsertTrial(existingList, newRecord) {
    const list = Array.isArray(existingList) ? [...existingList] : [];
    const idx = list.findIndex(
      (item) =>
        item.id === newRecord.id ||
        (newRecord.urlKey && item.urlKey === newRecord.urlKey && item.status === "active")
    );
    if (idx >= 0) {
      list[idx] = { ...list[idx], ...newRecord, id: list[idx].id };
      return { list, record: list[idx], updated: true };
    }
    list.unshift(newRecord);
    return { list, record: newRecord, updated: false };
  }

  const TrialStore = {
    normalizeUrlForKey,
    createTrialRecord,
    computeAlarmPlan,
    parseAlarmName,
    formatCountdown,
    upsertTrial
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = TrialStore;
  } else {
    root.TrialStore = TrialStore;
  }
})(typeof globalThis !== "undefined" ? globalThis : self);
