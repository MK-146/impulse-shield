const DEFAULT_SETTINGS = {
  currency: "$",
  hourlyRate: 15,
  trackedTrials: [],
  coolingVault: []
};

const tabHostEl = document.getElementById("tab-host");
const tabTitleEl = document.getElementById("tab-title");
const tabScanBadgeEl = document.getElementById("tab-scan-badge");
const vaultSummaryCardEl = document.getElementById("vault-summary-card");
const vaultSummaryTextEl = document.getElementById("vault-summary-text");
const vaultOpenBtnEl = document.getElementById("vault-open-btn");
const openDashboardBtnEl = document.getElementById("open-dashboard-btn");
const trialsListEl = document.getElementById("trials-list");
const testAlertBtnEl = document.getElementById("test-alert-btn");
const alertFeedbackEl = document.getElementById("alert-feedback");
const currencySelectEl = document.getElementById("currency-select");
const hourlyRateEl = document.getElementById("hourly-rate");
const saveStatusEl = document.getElementById("save-status");
const testPriceEl = document.getElementById("test-price");
const workResultEl = document.getElementById("work-result");

// Uses the same engine as the on-page card so both always show the same numbers.
function formatWorkTime(price, hourlyRate, currency) {
  if (!Number.isFinite(price) || price <= 0) {
    return "Enter a price above 0 to see its work-time cost.";
  }
  if (!Number.isFinite(hourlyRate) || hourlyRate <= 0) {
    return "Set your hourly rate above to calculate work hours.";
  }
  const result = globalThis.TrapAnalyzer.formatWorkTime(price, hourlyRate, currency, currency);
  return result ? result.summary : "—";
}

async function loadCurrentTabInfo() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

    if (!tab) {
      tabHostEl.textContent = "No active tab found";
      return;
    }

    if (!tab.url || tab.url.startsWith("chrome://") || tab.url.startsWith("edge://")) {
      tabHostEl.textContent = "Browser internal page";
      tabTitleEl.textContent = "Extensions cannot inspect chrome:// pages (for your security).";
      return;
    }

    const parsedUrl = new URL(tab.url);
    tabHostEl.textContent = parsedUrl.hostname || tab.url;
    tabTitleEl.textContent = tab.title || "";

    const res = await chrome.runtime.sendMessage({
      type: "GET_TAB_SCAN",
      tabId: tab.id
    });

    if (res && res.scan) {
      tabScanBadgeEl.classList.remove("hidden", "watch", "clean");
      if (res.scan.shouldShow) {
        if (res.scan.riskLevel === "watch") tabScanBadgeEl.classList.add("watch");
        if (res.scan.riskLevel === "info") tabScanBadgeEl.classList.add("clean");
        const count = Array.isArray(res.scan.traps) ? res.scan.traps.length : 0;
        tabScanBadgeEl.textContent =
          count > 0
            ? `${count} alert${count > 1 ? "s" : ""}: ${res.scan.headline}`
            : res.scan.headline;
      } else {
        tabScanBadgeEl.classList.add("clean");
        tabScanBadgeEl.textContent = "Clean page · No traps spotted";
      }
    }
  } catch (err) {
    tabHostEl.textContent = "Unable to read tab";
    tabTitleEl.textContent = String(err);
  }
}

function renderVaultBanner(vault) {
  const cooling = Array.isArray(vault) ? vault.filter((i) => i.status === "cooling") : [];
  if (cooling.length === 0) {
    vaultSummaryCardEl.classList.add("hidden");
    return;
  }
  vaultSummaryCardEl.classList.remove("hidden");
  vaultSummaryTextEl.textContent = `🌙 ${cooling.length} item${cooling.length === 1 ? "" : "s"} cooling off in Vault`;
}

function renderTrials(trials) {
  trialsListEl.innerHTML = "";
  const list = Array.isArray(trials) ? trials : [];

  if (list.length === 0) {
    const empty = document.createElement("p");
    empty.className = "empty-msg";
    empty.textContent =
      'No saved trials yet. Click "Save 1-Click Cancel Reminder" on any trial page.';
    trialsListEl.appendChild(empty);
    return;
  }

  for (const trial of list) {
    const item = document.createElement("div");
    item.className = `trial-item${trial.status === "cancelled" ? " cancelled" : ""}`;

    const top = document.createElement("div");
    top.className = "trial-top";

    const name = document.createElement("div");
    name.className = "trial-name";
    name.textContent = trial.title;
    name.title = trial.title;

    const badge = document.createElement("span");
    badge.className = `trial-countdown${trial.status === "cancelled" ? " cancelled" : ""}`;
    badge.textContent =
      trial.status === "cancelled"
        ? "Cancelled"
        : globalThis.TrialStore.formatCountdown(trial.chargeDateISO);

    top.append(name, badge);

    const meta = document.createElement("div");
    meta.className = "trial-meta";
    meta.textContent = `${trial.priceLabel} · Bills ${trial.chargeDateLabel}`;

    const actions = document.createElement("div");
    actions.className = "trial-actions";

    if (trial.url && /^(https?|file):\/\//i.test(trial.url)) {
      const openBtn = document.createElement("button");
      openBtn.type = "button";
      openBtn.className = "trial-btn";
      openBtn.textContent = "Open Page";
      openBtn.addEventListener("click", () => chrome.tabs.create({ url: trial.url }));
      actions.appendChild(openBtn);
    }

    if (trial.status === "active") {
      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "trial-btn";
      cancelBtn.textContent = "Mark Cancelled";
      cancelBtn.addEventListener("click", async () => {
        await chrome.runtime.sendMessage({
          type: "MARK_TRIAL_CANCELLED",
          trialId: trial.id
        });
      });
      actions.appendChild(cancelBtn);
    }

    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "trial-btn danger";
    removeBtn.textContent = "Remove";
    removeBtn.addEventListener("click", async () => {
      await chrome.runtime.sendMessage({
        type: "DELETE_TRIAL",
        trialId: trial.id
      });
    });
    actions.appendChild(removeBtn);

    item.append(top, meta, actions);
    trialsListEl.appendChild(item);
  }
}

function updateSandboxPreview() {
  const currency = currencySelectEl.value;
  const hourlyRate = Number.parseFloat(hourlyRateEl.value);
  const testPrice = Number.parseFloat(testPriceEl.value);
  workResultEl.textContent = formatWorkTime(testPrice, hourlyRate, currency);
}

async function initPopup() {
  const saved = await chrome.storage.local.get(DEFAULT_SETTINGS);
  currencySelectEl.value = saved.currency;
  hourlyRateEl.value = String(saved.hourlyRate);
  updateSandboxPreview();
  renderTrials(saved.trackedTrials);
  renderVaultBanner(saved.coolingVault);

  const persistSettings = async () => {
    const currency = currencySelectEl.value;
    const rawRate = Number.parseFloat(hourlyRateEl.value);
    const hourlyRate =
      Number.isFinite(rawRate) && rawRate > 0 ? rawRate : DEFAULT_SETTINGS.hourlyRate;

    await chrome.storage.local.set({ currency, hourlyRate });
    saveStatusEl.textContent = "Saved locally!";
    updateSandboxPreview();
  };

  // Debounced so typing a rate does not make every open tab rescan on each keystroke.
  let persistTimer = null;
  const persistSoon = () => {
    updateSandboxPreview();
    clearTimeout(persistTimer);
    persistTimer = setTimeout(persistSettings, 400);
  };

  currencySelectEl.addEventListener("change", persistSettings);
  hourlyRateEl.addEventListener("input", persistSoon);
  testPriceEl.addEventListener("input", updateSandboxPreview);

  const openDashboard = () => {
    chrome.runtime.sendMessage({ type: "OPEN_DASHBOARD" });
    window.close();
  };
  openDashboardBtnEl.addEventListener("click", openDashboard);
  vaultOpenBtnEl.addEventListener("click", openDashboard);

  testAlertBtnEl.addEventListener("click", async () => {
    alertFeedbackEl.classList.remove("hidden");
    alertFeedbackEl.textContent = "Sending desktop notification...";
    const res = await chrome.runtime.sendMessage({ type: "TEST_NOTIFICATION" });
    alertFeedbackEl.textContent =
      res && res.ok
        ? "Notification triggered! (Check Windows notifications if hidden by Do Not Disturb.)"
        : `Alert failed: ${res?.error || "unknown error"}`;
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === "local") {
      if (changes.trackedTrials) {
        renderTrials(changes.trackedTrials.newValue || []);
      }
      if (changes.coolingVault) {
        renderVaultBanner(changes.coolingVault.newValue || []);
      }
    }
  });
}

loadCurrentTabInfo();
initPopup();
