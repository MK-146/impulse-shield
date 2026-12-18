/**
 * Background Service Worker — manages tab badges, session scan caching,
 * trial alarms/notifications, Cooling-Off Vault persistence, and Dashboard tab navigation.
 */
importScripts(
  "engine/trialStore.js",
  "engine/vaultAndCalendar.js",
  "engine/finePrintAuditor.js"
);

const STORAGE_KEYS = {
  TRIALS: "trackedTrials",
  VAULT: "coolingVault"
};

function scanKey(tabId) {
  return `tabScan_${tabId}`;
}

async function updateTabBadge(tabId, analysis) {
  if (!Number.isInteger(tabId) || tabId < 0) return;

  if (!analysis || !analysis.shouldShow) {
    await chrome.action.setBadgeText({ tabId, text: "" });
    return;
  }

  const trapCount = Array.isArray(analysis.traps) ? analysis.traps.length : 0;
  if (trapCount === 0) {
    // A plain price check is not worth a badge on every shopping page.
    await chrome.action.setBadgeText({ tabId, text: "" });
    return;
  }
  const text = trapCount > 0 ? String(trapCount) : "!";
  const color = analysis.riskLevel === "high" ? "#dc2626" : "#d97706";

  await chrome.action.setBadgeText({ tabId, text });
  await chrome.action.setBadgeBackgroundColor({ tabId, color });
}

async function clearTrialAlarms(trialId) {
  await Promise.all([
    chrome.alarms.clear(`trial:${trialId}:48h`),
    chrome.alarms.clear(`trial:${trialId}:24h`),
    chrome.alarms.clear(`trial:${trialId}:soon`)
  ]);
}

async function scheduleTrialAlarms(trial) {
  await clearTrialAlarms(trial.id);
  const plan = TrialStore.computeAlarmPlan(trial, new Date());
  for (const item of plan) {
    await chrome.alarms.create(item.alarmName, { when: item.when });
  }
  return plan;
}

/**
 * Chrome may drop alarms when the extension is updated or the browser restarts,
 * so every active, still-future trial gets its alarms scheduled again.
 */
async function rearmAllTrialAlarms() {
  const data = await chrome.storage.local.get({ [STORAGE_KEYS.TRIALS]: [] });
  const trials = Array.isArray(data[STORAGE_KEYS.TRIALS]) ? data[STORAGE_KEYS.TRIALS] : [];
  let armed = 0;
  for (const trial of trials) {
    if (trial && trial.status === "active" && trial.id) {
      const plan = await scheduleTrialAlarms(trial);
      armed += plan.length;
    }
  }
  return armed;
}
self.rearmAllTrialAlarms = rearmAllTrialAlarms;

// Keeps storage small and fast; oldest finished items are dropped first.
const MAX_LIST_ITEMS = 300;
function capList(list, doneStatus) {
  if (list.length <= MAX_LIST_ITEMS) return list;
  const keep = [...list];
  for (let i = keep.length - 1; i >= 0 && keep.length > MAX_LIST_ITEMS; i--) {
    if (keep[i].status === doneStatus) keep.splice(i, 1);
  }
  return keep.slice(0, MAX_LIST_ITEMS);
}

const VALID_VAULT_STATUSES = new Set(["cooling", "dodged", "reconsidered"]);

async function handleSaveTrialReminder(payload) {
  const record = TrialStore.createTrialRecord(payload, new Date());
  const data = await chrome.storage.local.get({ [STORAGE_KEYS.TRIALS]: [] });
  const { list, record: savedRecord } = TrialStore.upsertTrial(
    data[STORAGE_KEYS.TRIALS],
    record
  );

  await chrome.storage.local.set({ [STORAGE_KEYS.TRIALS]: capList(list, "cancelled") });
  const alarmPlan = await scheduleTrialAlarms(savedRecord);

  return {
    ok: true,
    trial: savedRecord,
    alarmCount: alarmPlan.length
  };
}

async function handleMarkCancelled(trialId) {
  const data = await chrome.storage.local.get({ [STORAGE_KEYS.TRIALS]: [] });
  const list = Array.isArray(data[STORAGE_KEYS.TRIALS]) ? data[STORAGE_KEYS.TRIALS] : [];
  const nextList = list.map((item) =>
    item.id === trialId ? { ...item, status: "cancelled" } : item
  );
  await chrome.storage.local.set({ [STORAGE_KEYS.TRIALS]: nextList });
  await clearTrialAlarms(trialId);
  return { ok: true };
}

async function handleDeleteTrial(trialId) {
  const data = await chrome.storage.local.get({ [STORAGE_KEYS.TRIALS]: [] });
  const list = Array.isArray(data[STORAGE_KEYS.TRIALS]) ? data[STORAGE_KEYS.TRIALS] : [];
  const nextList = list.filter((item) => item.id !== trialId);
  await chrome.storage.local.set({ [STORAGE_KEYS.TRIALS]: nextList });
  await clearTrialAlarms(trialId);
  return { ok: true };
}

async function handleSaveToVault(payload) {
  const item = VaultAndCalendar.createVaultItem(payload, new Date());
  const data = await chrome.storage.local.get({ [STORAGE_KEYS.VAULT]: [] });
  const { list, item: savedItem } = VaultAndCalendar.upsertVaultItem(
    data[STORAGE_KEYS.VAULT],
    item
  );
  await chrome.storage.local.set({ [STORAGE_KEYS.VAULT]: capList(list, "dodged") });
  return { ok: true, item: savedItem };
}

async function handleUpdateVaultStatus(itemId, status) {
  if (!VALID_VAULT_STATUSES.has(status)) {
    return { ok: false, error: "Invalid status" };
  }
  const data = await chrome.storage.local.get({ [STORAGE_KEYS.VAULT]: [] });
  const list = Array.isArray(data[STORAGE_KEYS.VAULT]) ? data[STORAGE_KEYS.VAULT] : [];
  const nextList = list.map((item) =>
    item.id === itemId ? { ...item, status } : item
  );
  await chrome.storage.local.set({ [STORAGE_KEYS.VAULT]: nextList });
  return { ok: true };
}

async function handleDeleteVaultItem(itemId) {
  const data = await chrome.storage.local.get({ [STORAGE_KEYS.VAULT]: [] });
  const list = Array.isArray(data[STORAGE_KEYS.VAULT]) ? data[STORAGE_KEYS.VAULT] : [];
  const nextList = list.filter((item) => item.id !== itemId);
  await chrome.storage.local.set({ [STORAGE_KEYS.VAULT]: nextList });
  return { ok: true };
}

async function openDashboardTab() {
  // openOptionsPage focuses an already-open dashboard tab instead of opening a duplicate.
  await chrome.runtime.openOptionsPage();
  return { ok: true };
}

async function showDesktopNotification(notificationId, title, message) {
  return chrome.notifications.create(notificationId, {
    type: "basic",
    iconUrl: chrome.runtime.getURL("icons/icon128.png"),
    title,
    message,
    priority: 2,
    requireInteraction: true
  });
}

chrome.runtime.onStartup.addListener(() => {
  rearmAllTrialAlarms().catch(() => {});
});

chrome.runtime.onInstalled.addListener((details) => {
  rearmAllTrialAlarms().catch(() => {});
  if (details && details.reason === "install") {
    chrome.runtime.openOptionsPage().catch(() => {});
  }
  chrome.storage.local.get({
    [STORAGE_KEYS.TRIALS]: [],
    [STORAGE_KEYS.VAULT]: []
  }).then((existing) => {
    const patch = {};
    if (!Array.isArray(existing[STORAGE_KEYS.TRIALS])) patch[STORAGE_KEYS.TRIALS] = [];
    if (!Array.isArray(existing[STORAGE_KEYS.VAULT])) patch[STORAGE_KEYS.VAULT] = [];
    if (Object.keys(patch).length > 0) {
      chrome.storage.local.set(patch);
    }
  });
});

chrome.tabs.onRemoved.addListener((tabId) => {
  chrome.storage.session.remove(scanKey(tabId)).catch(() => {});
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  const parsed = TrialStore.parseAlarmName(alarm.name);
  if (!parsed) return;

  const data = await chrome.storage.local.get({ [STORAGE_KEYS.TRIALS]: [] });
  const trials = Array.isArray(data[STORAGE_KEYS.TRIALS]) ? data[STORAGE_KEYS.TRIALS] : [];
  const trial = trials.find((item) => item.id === parsed.trialId);

  if (!trial || trial.status !== "active") {
    return;
  }

  const timingText =
    parsed.kind === "48h"
      ? "in 48 hours"
      : parsed.kind === "24h"
        ? "tomorrow (in 24 hours)"
        : "very soon";

  await showDesktopNotification(
    `notify:${trial.id}:${Date.now()}`,
    `Cancel Reminder: ${trial.title}`,
    `Your free trial bills ${trial.priceLabel} ${timingText} (${trial.chargeDateLabel}). Click to open the page.`
  );
});

chrome.notifications.onClicked.addListener(async (notificationId) => {
  const match = String(notificationId || "").match(/^notify:([^:]+):/);
  if (!match) return;

  const trialId = match[1];
  const data = await chrome.storage.local.get({ [STORAGE_KEYS.TRIALS]: [] });
  const trials = Array.isArray(data[STORAGE_KEYS.TRIALS]) ? data[STORAGE_KEYS.TRIALS] : [];
  const trial = trials.find((item) => item.id === trialId);

  if (trial && trial.url && /^(https?|file):\/\//i.test(trial.url)) {
    await chrome.tabs.create({ url: trial.url });
  }
  await chrome.notifications.clear(notificationId);
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // Only accept messages from this extension's own pages and content scripts.
  if (!sender || sender.id !== chrome.runtime.id) {
    return false;
  }
  const handle = async () => {
    switch (message?.type) {
      case "PAGE_ANALYZED": {
        const tabId = sender.tab?.id;
        if (Number.isInteger(tabId)) {
          await chrome.storage.session.set({
            [scanKey(tabId)]: {
              ...message.analysis,
              url: sender.tab.url || "",
              title: sender.tab.title || "",
              scannedAt: Date.now()
            }
          });
          await updateTabBadge(tabId, message.analysis);
        }
        return { ok: true };
      }

      case "GET_TAB_SCAN": {
        const tabId = message.tabId;
        if (!Number.isInteger(tabId)) return { scan: null };
        const result = await chrome.storage.session.get(scanKey(tabId));
        return { scan: result[scanKey(tabId)] || null };
      }

      case "SAVE_TRIAL_REMINDER":
        return handleSaveTrialReminder(message.payload);

      case "MARK_TRIAL_CANCELLED":
        return handleMarkCancelled(message.trialId);

      case "DELETE_TRIAL":
        return handleDeleteTrial(message.trialId);

      case "SAVE_TO_VAULT":
        return handleSaveToVault(message.payload);

      case "MARK_VAULT_STATUS":
        return handleUpdateVaultStatus(message.itemId, message.status);

      case "DELETE_VAULT_ITEM":
        return handleDeleteVaultItem(message.itemId);

      case "OPEN_DASHBOARD":
        return openDashboardTab();

      case "AUDIT_FINE_PRINT": {
        const storedKey = await chrome.storage.local.get({ geminiApiKey: "" });
        return FinePrintAuditor.auditFinePrint({
          text: message.payload?.text || "",
          title: message.payload?.title || "",
          url: message.payload?.url || "",
          apiKey: storedKey.geminiApiKey
        });
      }

      case "TEST_NOTIFICATION": {
        await showDesktopNotification(
          `test:${Date.now()}`,
          "Impulse Shield Alert Test",
          "Desktop cancel reminders are working! When a trial is 48h or 24h from charging, you'll see an alert like this."
        );
        return { ok: true };
      }

      default:
        return { ok: false, error: "Unknown message type" };
    }
  };

  handle()
    .then(sendResponse)
    .catch((err) => sendResponse({ ok: false, error: String(err) }));

  return true;
});
