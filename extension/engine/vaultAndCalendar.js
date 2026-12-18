/**
 * Pure helpers for the Cooling-Off Vault, site allowlist matching, savings stats,
 * and RFC 5545 (.ics) calendar reminder export.
 */
(function (root) {
  const HOUR_MS = 60 * 60 * 1000;

  function normalizeUrlForKey(rawUrl) {
    try {
      const u = new URL(rawUrl);
      return `${u.origin}${u.pathname}`;
    } catch {
      return String(rawUrl || "");
    }
  }

  function createVaultItem(payload = {}, nowDate = new Date()) {
    const nowMs = nowDate.getTime();
    const revisitMs = nowMs + 12 * HOUR_MS; // 12-hour cooling-off suggestion
    const amount = Number.isFinite(Number(payload.priceAmount))
      ? Number(payload.priceAmount)
      : 0;

    return {
      id: payload.id || `vault_${nowMs}_${Math.random().toString(36).slice(2, 7)}`,
      title: String(payload.title || "Paused Purchase").trim().slice(0, 90),
      url: String(payload.url || ""),
      urlKey: normalizeUrlForKey(payload.url || ""),
      priceAmount: amount,
      currency: String(payload.currency || "$"),
      workSummary: String(payload.workSummary || ""),
      reasons: Array.isArray(payload.reasons) ? payload.reasons.slice(0, 4) : [],
      status: "cooling", // "cooling" | "dodged" | "reconsidered"
      savedAtISO: new Date(nowMs).toISOString(),
      revisitAtISO: new Date(revisitMs).toISOString()
    };
  }

  function upsertVaultItem(existingList, newItem) {
    const list = Array.isArray(existingList) ? [...existingList] : [];
    const idx = list.findIndex(
      (item) =>
        item.id === newItem.id ||
        (newItem.urlKey && item.urlKey === newItem.urlKey && item.status === "cooling")
    );
    if (idx >= 0) {
      list[idx] = { ...list[idx], ...newItem, id: list[idx].id };
      return { list, item: list[idx], updated: true };
    }
    list.unshift(newItem);
    return { list, item: newItem, updated: false };
  }

  function isSiteAllowlisted(hostname, allowlist) {
    const host = String(hostname || "").trim().toLowerCase();
    if (!host) return false;
    const entries = Array.isArray(allowlist)
      ? allowlist
      : String(allowlist || "")
          .split(/[\n,]+/)
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean);

    return entries.some((domain) => host === domain || host.endsWith(`.${domain}`));
  }

  function computeSavingsSummary(vaultList, trialsList) {
    const vault = Array.isArray(vaultList) ? vaultList : [];
    const trials = Array.isArray(trialsList) ? trialsList : [];

    const coolingItems = vault.filter((i) => i.status === "cooling");
    const dodgedItems = vault.filter((i) => i.status === "dodged");
    const activeTrials = trials.filter((t) => t.status === "active");
    const cancelledTrials = trials.filter((t) => t.status === "cancelled");

    const totalsByCurrency = {};
    for (const item of dodgedItems) {
      if (item.priceAmount > 0) {
        const cur = item.currency || "$";
        totalsByCurrency[cur] = Number(((totalsByCurrency[cur] || 0) + item.priceAmount).toFixed(2));
      }
    }

    return {
      coolingCount: coolingItems.length,
      dodgedCount: dodgedItems.length,
      activeTrialsCount: activeTrials.length,
      cancelledTrialsCount: cancelledTrials.length,
      totalsByCurrency
    };
  }

  function formatIcsUtc(date) {
    const iso = date.toISOString(); // YYYY-MM-DDTHH:mm:ss.sssZ
    return iso.replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  }

  function escapeIcsText(value) {
    return String(value || "")
      .replace(/\\/g, "\\\\")
      .replace(/\r?\n/g, "\\n")
      .replace(/,/g, "\\,")
      .replace(/;/g, "\\;");
  }

  /**
   * Builds an RFC 5545 .ics calendar event placed 24 hours before the trial bills
   * (or at the charge date if less than 24h away), with a 1-hour popup VALARM.
   */
  function generateTrialICS(trial, nowDate = new Date()) {
    const chargeMs = Date.parse(trial.chargeDateISO);
    const baseMs = Number.isFinite(chargeMs) ? chargeMs : nowDate.getTime() + 6 * 24 * HOUR_MS;
    const reminderStartMs =
      baseMs - 24 * HOUR_MS > nowDate.getTime() ? baseMs - 24 * HOUR_MS : baseMs;
    const startDate = new Date(reminderStartMs);
    const endDate = new Date(reminderStartMs + 30 * 60 * 1000);

    const uid = `${trial.id || "trial"}@impulseshield.local`;
    const summary = escapeIcsText(`Cancel free trial: ${trial.title || "Subscription"}`);
    const description = escapeIcsText(
      `Bills ${trial.priceLabel || "recurring fee"} around ${trial.chargeDateLabel || "soon"}.\nPage: ${trial.url || "N/A"}`
    );

    const lines = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Impulse Shield//Trial Reminder//EN",
      "CALSCALE:GREGORIAN",
      "BEGIN:VEVENT",
      `UID:${uid}`,
      `DTSTAMP:${formatIcsUtc(nowDate)}`,
      `DTSTART:${formatIcsUtc(startDate)}`,
      `DTEND:${formatIcsUtc(endDate)}`,
      `SUMMARY:${summary}`,
      `DESCRIPTION:${description}`,
      ...(trial.url && /^https?:\/\//i.test(trial.url) ? [`URL:${trial.url}`] : []),
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      `DESCRIPTION:${summary}`,
      "TRIGGER:-PT60M",
      "END:VALARM",
      "END:VEVENT",
      "END:VCALENDAR"
    ];

    return lines.join("\r\n") + "\r\n";
  }

  const VaultAndCalendar = {
    createVaultItem,
    upsertVaultItem,
    isSiteAllowlisted,
    computeSavingsSummary,
    generateTrialICS
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = VaultAndCalendar;
  } else {
    root.VaultAndCalendar = VaultAndCalendar;
  }
})(typeof globalThis !== "undefined" ? globalThis : self);
