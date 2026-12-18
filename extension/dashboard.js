const DEFAULT_SETTINGS = {
  currency: "$",
  hourlyRate: 15,
  curfewStart: 22,
  curfewEnd: 6,
  pauseMode: "smart",
  allowlist: [],
  geminiApiKey: "",
  trackedTrials: [],
  coolingVault: []
};

const statSavedEl = document.getElementById("stat-saved");
const statDodgedSubEl = document.getElementById("stat-dodged-sub");
const statTrialsEl = document.getElementById("stat-trials");
const statTrialsSubEl = document.getElementById("stat-trials-sub");
const statVaultEl = document.getElementById("stat-vault");
const trialsContainerEl = document.getElementById("trials-container");
const vaultContainerEl = document.getElementById("vault-container");

const settingsFormEl = document.getElementById("settings-form");
const setCurrencyEl = document.getElementById("set-currency");
const setHourlyRateEl = document.getElementById("set-hourly-rate");
const setCurfewStartEl = document.getElementById("set-curfew-start");
const setCurfewEndEl = document.getElementById("set-curfew-end");
const setPauseModeEl = document.getElementById("set-pause-mode");
const setAllowlistEl = document.getElementById("set-allowlist");
const setGeminiKeyEl = document.getElementById("set-gemini-key");
const settingsSavedMsgEl = document.getElementById("settings-saved-msg");

const testAlertBtnEl = document.getElementById("test-alert-btn");
const exportJsonBtnEl = document.getElementById("export-json-btn");

function downloadFile(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function slugifyFilename(title) {
  return String(title || "trial")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40) || "trial";
}

function formatSavingsTotals(totalsByCurrency, defaultCurrency) {
  const entries = Object.entries(totalsByCurrency || {});
  if (entries.length === 0) return `${defaultCurrency}0`;
  return entries
    .map(([cur, amt]) => `${cur}${Number.isInteger(amt) ? amt : amt.toFixed(2)}`)
    .join(" + ");
}

function renderStats(data) {
  const summary = globalThis.VaultAndCalendar.computeSavingsSummary(
    data.coolingVault,
    data.trackedTrials
  );

  statSavedEl.textContent = formatSavingsTotals(summary.totalsByCurrency, data.currency);
  statDodgedSubEl.textContent = `${summary.dodgedCount} impulse purchase${summary.dodgedCount === 1 ? "" : "s"} skipped`;
  statTrialsEl.textContent = String(summary.activeTrialsCount);
  statTrialsSubEl.textContent = `${summary.cancelledTrialsCount} cancelled on time`;
  statVaultEl.textContent = String(summary.coolingCount);
}

function renderTrials(trials) {
  trialsContainerEl.innerHTML = "";
  const list = Array.isArray(trials) ? [...trials] : [];

  if (list.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent =
      "No trial reminders saved yet. Visit a trial page and click 'Save 1-Click Cancel Reminder'.";
    trialsContainerEl.appendChild(empty);
    return;
  }

  // Active soonest-due trials first, cancelled trials after
  list.sort((a, b) => {
    if (a.status !== b.status) return a.status === "active" ? -1 : 1;
    return Date.parse(a.chargeDateISO) - Date.parse(b.chargeDateISO);
  });

  for (const trial of list) {
    const card = document.createElement("div");
    card.className = `item-card${trial.status === "cancelled" ? " muted" : ""}`;

    const top = document.createElement("div");
    top.className = "item-top";

    const title = document.createElement("div");
    title.className = "item-title";
    title.textContent = trial.title;

    const badge = document.createElement("span");
    badge.className = `badge${trial.status === "cancelled" ? " green" : ""}`;
    badge.textContent =
      trial.status === "cancelled"
        ? "Cancelled"
        : globalThis.TrialStore.formatCountdown(trial.chargeDateISO);

    top.append(title, badge);

    const meta = document.createElement("div");
    meta.className = "item-meta";
    meta.textContent = `${trial.priceLabel} · Bills ${trial.chargeDateLabel}`;

    const actions = document.createElement("div");
    actions.className = "item-actions";

    if (trial.url && /^(https?|file):\/\//i.test(trial.url)) {
      const openBtn = document.createElement("button");
      openBtn.type = "button";
      openBtn.className = "mini-btn";
      openBtn.textContent = "Open Page";
      openBtn.addEventListener("click", () => chrome.tabs.create({ url: trial.url }));
      actions.appendChild(openBtn);
    }

    if (trial.status === "active") {
      const icsBtn = document.createElement("button");
      icsBtn.type = "button";
      icsBtn.className = "mini-btn save";
      icsBtn.textContent = "Export .ics";
      icsBtn.addEventListener("click", () => {
        const ics = globalThis.VaultAndCalendar.generateTrialICS(trial, new Date());
        downloadFile(`cancel-${slugifyFilename(trial.title)}.ics`, ics, "text/calendar;charset=utf-8");
      });
      actions.appendChild(icsBtn);

      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "mini-btn";
      cancelBtn.textContent = "Mark Cancelled";
      cancelBtn.addEventListener("click", () => {
        chrome.runtime.sendMessage({ type: "MARK_TRIAL_CANCELLED", trialId: trial.id });
      });
      actions.appendChild(cancelBtn);
    }

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "mini-btn danger";
    delBtn.textContent = "Remove";
    delBtn.addEventListener("click", () => {
      chrome.runtime.sendMessage({ type: "DELETE_TRIAL", trialId: trial.id });
    });
    actions.appendChild(delBtn);

    card.append(top, meta, actions);
    trialsContainerEl.appendChild(card);
  }
}

function renderVault(vault) {
  vaultContainerEl.innerHTML = "";
  const list = Array.isArray(vault) ? [...vault] : [];

  if (list.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent =
      "Nothing cooling off yet. Pause a checkout or late-night buy to revisit it tomorrow with a clear head.";
    vaultContainerEl.appendChild(empty);
    return;
  }

  // Cooling items first, dodged items below
  list.sort((a, b) => {
    if (a.status !== b.status) return a.status === "cooling" ? -1 : 1;
    return Date.parse(b.savedAtISO) - Date.parse(a.savedAtISO);
  });

  for (const item of list) {
    const card = document.createElement("div");
    card.className = `item-card${item.status === "dodged" ? " muted" : ""}`;

    const top = document.createElement("div");
    top.className = "item-top";

    const title = document.createElement("div");
    title.className = "item-title";
    title.textContent = item.title;

    const badge = document.createElement("span");
    badge.className = `badge ${item.status === "dodged" ? "green" : "blue"}`;
    badge.textContent = item.status === "dodged" ? "Dodged!" : "Cooling Off";

    top.append(title, badge);

    const meta = document.createElement("div");
    meta.className = "item-meta";
    const savedDate = new Date(item.savedAtISO).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric"
    });
    meta.textContent = item.workSummary
      ? `${item.workSummary} · Paused ${savedDate}`
      : `${item.currency}${item.priceAmount} · Paused ${savedDate}`;

    card.append(top, meta);

    if (Array.isArray(item.reasons) && item.reasons.length > 0) {
      const tags = document.createElement("div");
      tags.className = "reason-tags";
      for (const reason of item.reasons) {
        const tag = document.createElement("span");
        tag.className = "reason-tag";
        tag.textContent = reason;
        tags.appendChild(tag);
      }
      card.appendChild(tags);
    }

    const actions = document.createElement("div");
    actions.className = "item-actions";

    if (item.status === "cooling") {
      const dodgedBtn = document.createElement("button");
      dodgedBtn.type = "button";
      dodgedBtn.className = "mini-btn save";
      dodgedBtn.textContent = "Dodged It (+Save)";
      dodgedBtn.addEventListener("click", () => {
        chrome.runtime.sendMessage({
          type: "MARK_VAULT_STATUS",
          itemId: item.id,
          status: "dodged"
        });
      });
      actions.appendChild(dodgedBtn);

      if (item.url && /^(https?|file):\/\//i.test(item.url)) {
        const revisitBtn = document.createElement("button");
        revisitBtn.type = "button";
        revisitBtn.className = "mini-btn";
        revisitBtn.textContent = "Open & Reconsider";
        revisitBtn.addEventListener("click", () => chrome.tabs.create({ url: item.url }));
        actions.appendChild(revisitBtn);
      }
    }

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "mini-btn danger";
    delBtn.textContent = "Remove";
    delBtn.addEventListener("click", () => {
      chrome.runtime.sendMessage({ type: "DELETE_VAULT_ITEM", itemId: item.id });
    });
    actions.appendChild(delBtn);

    card.appendChild(actions);
    vaultContainerEl.appendChild(card);
  }
}

function populateSettingsForm(data) {
  setCurrencyEl.value = data.currency;
  setHourlyRateEl.value = String(data.hourlyRate);
  setCurfewStartEl.value = String(data.curfewStart);
  setCurfewEndEl.value = String(data.curfewEnd);
  setPauseModeEl.value = data.pauseMode || "smart";
  setAllowlistEl.value = Array.isArray(data.allowlist)
    ? data.allowlist.join("\n")
    : String(data.allowlist || "");
  setGeminiKeyEl.value = String(data.geminiApiKey || "");
}

async function refreshAll() {
  const data = await chrome.storage.local.get(DEFAULT_SETTINGS);
  renderStats(data);
  renderTrials(data.trackedTrials);
  renderVault(data.coolingVault);
  populateSettingsForm(data);
}

settingsFormEl.addEventListener("submit", async (e) => {
  e.preventDefault();
  const hourlyRate = Number.parseFloat(setHourlyRateEl.value);
  const curfewStart = Number.parseInt(setCurfewStartEl.value, 10);
  const curfewEnd = Number.parseInt(setCurfewEndEl.value, 10);
  const allowlist = setAllowlistEl.value
    .split(/[\n,]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  await chrome.storage.local.set({
    currency: setCurrencyEl.value,
    hourlyRate: Number.isFinite(hourlyRate) && hourlyRate > 0 ? hourlyRate : 15,
    curfewStart: Number.isFinite(curfewStart) ? Math.min(23, Math.max(0, curfewStart)) : 22,
    curfewEnd: Number.isFinite(curfewEnd) ? Math.min(23, Math.max(0, curfewEnd)) : 6,
    pauseMode: setPauseModeEl.value,
    allowlist,
    geminiApiKey: setGeminiKeyEl.value.trim()
  });

  settingsSavedMsgEl.classList.remove("hidden");
  setTimeout(() => settingsSavedMsgEl.classList.add("hidden"), 2500);
});

testAlertBtnEl.addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "TEST_NOTIFICATION" });
});

exportJsonBtnEl.addEventListener("click", async () => {
  const data = await chrome.storage.local.get(DEFAULT_SETTINGS);
  const { geminiApiKey: _omitted, ...safeExport } = data;
  downloadFile(
    `impulse-shield-backup-${new Date().toISOString().slice(0, 10)}.json`,
    JSON.stringify(safeExport, null, 2),
    "application/json"
  );
});

chrome.storage.onChanged.addListener((_changes, areaName) => {
  if (areaName === "local") {
    refreshAll();
  }
});

refreshAll();
