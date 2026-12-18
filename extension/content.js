/**
 * Content Script — scans the page locally, shows our Shadow DOM floating card,
 * and gently intercepts risky "Buy / Start Free Trial" clicks with a Pause & Think modal.
 */
(() => {
  const HOST_ID = "impulse-shield-shadow-host";
  const DEFAULT_SETTINGS = {
    currency: "$",
    hourlyRate: 15,
    curfewStart: 22,
    curfewEnd: 6,
    pauseMode: "smart", // "smart" | "always" | "off"
    allowlist: [],
    trackedTrials: [],
    coolingVault: []
  };

  const RISKY_CTA_REGEX =
    /(start\s+(?:my\s+|your\s+)?(?:\d+[-\s]?day\s+)?(?:free\s+)?trial|subscribe(?:\s+now)?|complete\s+purchase|place\s+order|buy\s+now|proceed\s+to\s+checkout|checkout\s+now|pay\s+now|confirm\s+order)/i;

  let dismissedUrl = null;
  let isCollapsed = false;
  let rescanTimer = null;
  let lastSavedNote = "";
  let lastVaultNote = "";
  let lastAnalysis = null;
  let lastSettings = { ...DEFAULT_SETTINGS };
  // The one element whose next click we re-dispatch ourselves after "Continue".
  // Only that single programmatic click skips the pause; later risky clicks pause again.
  let allowNextClickOn = null;
  let activeModal = null;
  let lastScanAt = 0;
  let observer = null;
  let contextAlive = true;
  const PAUSE_SECONDS = 5;
  const MIN_SCAN_GAP_MS = 1500;
  const MAX_TEXT_CHARS = 150000;
  let countdownInterval = null;
  let finePrintAudit = null;
  let finePrintLoading = false;
  let finePrintError = "";

  function isContextAlive() {
    try {
      return Boolean(contextAlive && chrome.runtime && chrome.runtime.id);
    } catch {
      return false;
    }
  }

  // After the extension is updated or reloaded, this old content script is orphaned.
  // Stop all work quietly instead of throwing "Extension context invalidated".
  function shutdownOrphanedScript() {
    contextAlive = false;
    clearTimeout(rescanTimer);
    if (observer) observer.disconnect();
    document.removeEventListener("click", handleInterceptClick, true);
    removeWidget();
  }

  function safeSendMessage(message) {
    if (!isContextAlive()) {
      return Promise.resolve(null);
    }
    try {
      return chrome.runtime.sendMessage(message).catch(() => null);
    } catch {
      shutdownOrphanedScript();
      return Promise.resolve(null);
    }
  }

  function collectVisibleText() {
    if (!document.body) return "";
    const text = document.body.innerText || document.body.textContent || "";
    return text.length > MAX_TEXT_CHARS ? text.slice(0, MAX_TEXT_CHARS) : text;
  }

  function collectInteractiveLabels() {
    const elements = document.querySelectorAll(
      'button, a, input[type="submit"], input[type="button"], [role="button"]'
    );
    const labels = [];
    for (const el of elements) {
      if (labels.length >= 2000) break;
      const text = (el.innerText || el.value || el.getAttribute("aria-label") || "").trim();
      if (text && text.length <= 140) {
        labels.push(text);
      }
    }
    return labels;
  }

  function findCheckboxLabel(checkbox) {
    if (checkbox.id) {
      const explicitLabel = document.querySelector(`label[for="${CSS.escape(checkbox.id)}"]`);
      if (explicitLabel) return (explicitLabel.innerText || explicitLabel.textContent || "").trim();
    }
    const parentLabel = checkbox.closest("label");
    if (parentLabel) return (parentLabel.innerText || parentLabel.textContent || "").trim();

    const container = checkbox.parentElement;
    return container ? (container.innerText || container.textContent || "").trim() : "";
  }

  function collectCheckboxes() {
    const boxes = document.querySelectorAll('input[type="checkbox"]');
    const result = [];
    for (const box of boxes) {
      if (result.length >= 200) break;
      result.push({
        checked: Boolean(box.checked),
        label: findCheckboxLabel(box)
      });
    }
    return result;
  }

  function removeWidget() {
    clearModalTimer();
    activeModal = null;
    const existing = document.getElementById(HOST_ID);
    if (existing) existing.remove();
  }

  function clearModalTimer() {
    if (countdownInterval) {
      clearInterval(countdownInterval);
      countdownInterval = null;
    }
  }

  function getOrCreateShadowRoot() {
    let host = document.getElementById(HOST_ID);
    if (!host) {
      host = document.createElement("div");
      host.id = HOST_ID;
      (document.documentElement || document.body).appendChild(host);
    }
    return host.shadowRoot || host.attachShadow({ mode: "open" });
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function buildPriceLabel(analysis) {
    if (analysis.recurring) {
      return `${analysis.recurring.currency}${analysis.recurring.amount}/${analysis.recurring.cadence}`;
    }
    if (analysis.primaryPrice) {
      return `${analysis.primaryPrice.currency}${analysis.primaryPrice.amount}`;
    }
    return "Recurring fee";
  }

  function findActiveTrialForPage(trackedTrials) {
    if (!globalThis.TrialStore || !Array.isArray(trackedTrials)) return null;
    const key = globalThis.TrialStore.normalizeUrlForKey(location.href);
    return trackedTrials.find((item) => item.status === "active" && item.urlKey === key) || null;
  }

  function findCoolingItemForPage(coolingVault) {
    if (!globalThis.TrialStore || !Array.isArray(coolingVault)) return null;
    const key = globalThis.TrialStore.normalizeUrlForKey(location.href);
    return coolingVault.find((item) => item.status === "cooling" && item.urlKey === key) || null;
  }

  async function saveTrialFromPage(analysis) {
    return safeSendMessage({
      type: "SAVE_TRIAL_REMINDER",
      payload: {
        title: document.title || location.hostname || "Subscription Trial",
        url: location.href,
        trialDays: analysis.trial ? analysis.trial.trialDays : 30,
        chargeDateISO: analysis.trial ? analysis.trial.chargeDateISO : undefined,
        chargeDateLabel: analysis.trial ? analysis.trial.chargeDateLabel : undefined,
        priceLabel: buildPriceLabel(analysis)
      }
    });
  }

  async function saveVaultFromPage(analysis) {
    const primary = analysis.primaryPrice;
    return safeSendMessage({
      type: "SAVE_TO_VAULT",
      payload: {
        title: document.title || location.hostname || "Paused Purchase",
        url: location.href,
        priceAmount: primary ? primary.amount : 0,
        currency: primary ? primary.currency : lastSettings.currency,
        workSummary: analysis.workCost ? analysis.workCost.summary : "",
        reasons: analysis.traps.map((t) => t.title)
      }
    });
  }

  function renderUI(analysis, existingTrial, existingVault) {
    if ((!analysis.shouldShow || dismissedUrl === location.href) && !activeModal) {
      removeWidget();
      return;
    }

    const shadow = getOrCreateShadowRoot();

    const badgeText =
      analysis.riskLevel === "high"
        ? "Trap Detected"
        : analysis.riskLevel === "watch"
          ? "Heads Up"
          : "Price Check";

    const accentColor =
      analysis.riskLevel === "high"
        ? "#f87171"
        : analysis.riskLevel === "watch"
          ? "#fbbf24"
          : "#34d399";

    const trapsHtml = analysis.traps
      .slice(0, 4)
      .map(
        (trap) => `
          <li class="trap-item severity-${escapeHtml(trap.severity)}">
            <div class="trap-title">${escapeHtml(trap.title)}</div>
            <div class="trap-detail">${escapeHtml(trap.detail)}</div>
          </li>
        `
      )
      .join("");

    const canSaveReminder = Boolean(analysis.trial || analysis.recurring);
    let actionButtonsHtml = "";

    if (canSaveReminder) {
      if (existingTrial) {
        const statusMsg =
          lastSavedNote ||
          `Reminder active · Alerts set before ${existingTrial.chargeDateLabel}`;
        actionButtonsHtml += `<div class="saved-banner">✓ ${escapeHtml(statusMsg)}</div>`;
      } else {
        actionButtonsHtml += `
          <button class="primary-btn" id="save-reminder-btn" type="button">
            Save 1-Click Cancel Reminder
          </button>
        `;
      }
    }

    if (existingVault) {
      const vaultMsg = lastVaultNote || "Saved in Cooling-Off Vault for tomorrow";
      actionButtonsHtml += `<div class="saved-banner subtle">🌙 ${escapeHtml(vaultMsg)}</div>`;
    } else if (analysis.primaryPrice) {
      actionButtonsHtml += `
        <button class="secondary-btn" id="save-vault-btn" type="button">
          Sleep On It (Save for Tomorrow)
        </button>
      `;
    }

    actionButtonsHtml += `
      <button class="secondary-btn" id="audit-fineprint-btn" type="button" ${finePrintLoading ? "disabled" : ""}>
        ${finePrintLoading ? "Reading fine print..." : finePrintAudit ? "Refresh Fine-Print Audit" : "Deep-Read Fine Print"}
      </button>
    `;

    let auditBoxHtml = "";
    if (finePrintError) {
      auditBoxHtml = `<div class="audit-error">${escapeHtml(finePrintError)}</div>`;
    } else if (finePrintAudit) {
      const trapsBullets = (finePrintAudit.hiddenTraps || [])
        .map((t) => `<li>${escapeHtml(t)}</li>`)
        .join("");
      auditBoxHtml = `
        <div class="audit-box">
          <div class="audit-header">
            <span>${finePrintAudit.mode === "ai" ? "✨ Gemini AI Audit" : "🔍 Offline Clause Scan"}</span>
            <span class="audit-verdict verdict-${escapeHtml(finePrintAudit.verdict)}">${escapeHtml(finePrintAudit.verdict)}</span>
          </div>
          <p class="audit-summary">${escapeHtml(finePrintAudit.summary)}</p>
          ${trapsBullets ? `<ul class="audit-list">${trapsBullets}</ul>` : ""}
          <p class="audit-cancel"><strong>How to cancel:</strong> ${escapeHtml(finePrintAudit.howToCancel)}</p>
        </div>
      `;
    }

    const modalHtml = activeModal
      ? `
      <div class="modal-backdrop" id="modal-backdrop" role="dialog" aria-modal="true">
        <div class="modal-card">
          <div class="modal-pill">Pause &amp; Think · Calm Friend Check</div>
          <h2 class="modal-title">Take one slow breath before clicking "${escapeHtml(activeModal.ctaLabel)}"</h2>
          <p class="modal-headline">${escapeHtml(analysis.headline)}</p>
          ${
            analysis.workCost
              ? `<div class="work-pill">⏱ ${escapeHtml(analysis.workCost.summary)}</div>`
              : ""
          }
          ${trapsHtml ? `<ul class="trap-list">${trapsHtml}</ul>` : ""}

          <div class="modal-actions">
            <button class="primary-btn" id="modal-wait-btn" type="button">
              Wait Until Tomorrow (Save to Vault)
            </button>
            ${
              canSaveReminder && !existingTrial
                ? `<button class="accent-btn" id="modal-trial-btn" type="button">
                     Proceed + Set Auto-Cancel Reminder
                   </button>`
                : ""
            }
            ${(() => {
              const left = Math.max(0, Math.ceil((activeModal.unlockAt - Date.now()) / 1000));
              return left > 0
                ? `<button class="ghost-btn" id="modal-continue-btn" type="button" disabled>Continue Anyway (${left}s)</button>`
                : `<button class="ghost-btn" id="modal-continue-btn" type="button">Continue Anyway</button>`;
            })()}
          </div>
          <button class="modal-close-link" id="modal-cancel-btn" type="button">
            Stay on page without clicking
          </button>
        </div>
      </div>
    `
      : "";

    const showCard = analysis.shouldShow && dismissedUrl !== location.href;

    shadow.innerHTML = `
      <style>
        :host {
          all: initial;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        }
        .card {
          position: fixed;
          right: 18px;
          bottom: 18px;
          z-index: 2147483646;
          width: ${isCollapsed ? "auto" : "338px"};
          max-width: calc(100vw - 32px);
          background: #0f172a;
          color: #e2e8f0;
          border: 1px solid #334155;
          border-top: 3px solid ${accentColor};
          border-radius: 14px;
          box-shadow: 0 18px 40px rgba(2, 6, 23, 0.55);
          padding: ${isCollapsed ? "8px 12px" : "13px 14px"};
          font-size: 13px;
          line-height: 1.4;
        }
        .top-row {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
        }
        .pill {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          font-size: 11px;
          font-weight: 700;
          letter-spacing: 0.04em;
          text-transform: uppercase;
          color: ${accentColor};
        }
        .dot {
          width: 8px;
          height: 8px;
          border-radius: 50%;
          background: ${accentColor};
          flex-shrink: 0;
        }
        .actions { display: flex; gap: 4px; }
        .icon-btn {
          background: transparent;
          border: 1px solid transparent;
          color: #94a3b8;
          border-radius: 6px;
          cursor: pointer;
          font-size: 14px;
          line-height: 1;
          padding: 3px 7px;
        }
        .icon-btn:hover { background: #1e293b; color: #f8fafc; }
        .headline {
          margin-top: 8px;
          font-size: 14px;
          font-weight: 700;
          color: #f8fafc;
        }
        .work-pill {
          margin-top: 8px;
          display: inline-block;
          background: rgba(16, 185, 129, 0.14);
          border: 1px solid rgba(16, 185, 129, 0.35);
          color: #6ee7b7;
          padding: 4px 9px;
          border-radius: 8px;
          font-size: 12px;
          font-weight: 600;
        }
        .trap-list {
          list-style: none;
          margin: 10px 0 0 0;
          padding: 0;
          display: flex;
          flex-direction: column;
          gap: 7px;
        }
        .trap-item {
          background: #1e293b;
          border-left: 3px solid #fbbf24;
          border-radius: 6px;
          padding: 7px 9px;
        }
        .trap-item.severity-high { border-left-color: #f87171; }
        .trap-item.severity-low { border-left-color: #94a3b8; }
        .trap-title { font-size: 12px; font-weight: 700; color: #f8fafc; }
        .trap-detail { font-size: 11px; color: #cbd5e1; margin-top: 2px; }
        .primary-btn, .secondary-btn, .accent-btn, .ghost-btn {
          margin-top: 8px;
          width: 100%;
          border-radius: 8px;
          padding: 9px 12px;
          font-size: 12px;
          font-weight: 700;
          cursor: pointer;
          transition: background 0.15s, opacity 0.15s;
        }
        .primary-btn {
          border: none;
          background: #10b981;
          color: #052e16;
        }
        .primary-btn:hover { background: #34d399; }
        .accent-btn {
          border: none;
          background: #38bdf8;
          color: #082f49;
        }
        .accent-btn:hover { background: #7dd3fc; }
        .secondary-btn {
          border: 1px solid #334155;
          background: #1e293b;
          color: #e2e8f0;
        }
        .secondary-btn:hover { border-color: #64748b; background: #273449; }
        .ghost-btn {
          border: 1px solid #334155;
          background: transparent;
          color: #cbd5e1;
        }
        .ghost-btn:hover:not(:disabled) { background: #1e293b; color: #f8fafc; }
        .ghost-btn:disabled { opacity: 0.55; cursor: not-allowed; }
        .saved-banner {
          margin-top: 8px;
          background: rgba(16, 185, 129, 0.14);
          border: 1px solid rgba(16, 185, 129, 0.35);
          color: #6ee7b7;
          border-radius: 8px;
          padding: 7px 10px;
          font-size: 12px;
          font-weight: 600;
        }
        .saved-banner.subtle {
          background: rgba(56, 189, 248, 0.12);
          border-color: rgba(56, 189, 248, 0.35);
          color: #bae6fd;
        }
        .audit-box {
          margin-top: 9px;
          background: #131c31;
          border: 1px solid #334155;
          border-radius: 8px;
          padding: 9px 10px;
          font-size: 11.5px;
          color: #e2e8f0;
        }
        .audit-header {
          display: flex;
          justify-content: space-between;
          align-items: center;
          font-weight: 700;
          margin-bottom: 5px;
        }
        .audit-verdict {
          font-size: 10px;
          text-transform: uppercase;
          padding: 2px 6px;
          border-radius: 999px;
          background: #334155;
        }
        .audit-verdict.verdict-risky { background: rgba(248, 113, 113, 0.22); color: #fca5a5; }
        .audit-verdict.verdict-caution { background: rgba(251, 191, 36, 0.22); color: #fde68a; }
        .audit-verdict.verdict-safe { background: rgba(16, 185, 129, 0.22); color: #6ee7b7; }
        .audit-summary { margin: 0 0 6px; color: #cbd5e1; }
        .audit-list { margin: 0 0 6px 16px; padding: 0; color: #fde68a; }
        .audit-list li { margin-bottom: 3px; }
        .audit-cancel { margin: 0; color: #94a3b8; }
        .audit-error {
          margin-top: 8px;
          background: rgba(248, 113, 113, 0.14);
          border: 1px solid rgba(248, 113, 113, 0.35);
          color: #fca5a5;
          border-radius: 8px;
          padding: 7px 9px;
          font-size: 11.5px;
        }
        .footer-note {
          margin-top: 10px;
          padding-top: 8px;
          border-top: 1px solid #1e293b;
          display: flex;
          justify-content: space-between;
          align-items: center;
          font-size: 11px;
          color: #94a3b8;
        }
        .link-btn {
          background: none;
          border: none;
          color: #6ee7b7;
          font-size: 11px;
          font-weight: 600;
          cursor: pointer;
          padding: 0;
        }
        .link-btn:hover { text-decoration: underline; }
        .modal-backdrop {
          position: fixed;
          inset: 0;
          z-index: 2147483647;
          background: rgba(2, 6, 23, 0.72);
          backdrop-filter: blur(4px);
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 16px;
        }
        .modal-card {
          width: 410px;
          max-width: 100%;
          background: #0f172a;
          color: #e2e8f0;
          border: 1px solid #334155;
          border-top: 4px solid #fbbf24;
          border-radius: 16px;
          padding: 20px;
          box-shadow: 0 25px 60px rgba(0, 0, 0, 0.65);
        }
        .modal-pill {
          font-size: 11px;
          font-weight: 700;
          text-transform: uppercase;
          letter-spacing: 0.05em;
          color: #fde68a;
        }
        .modal-title {
          margin: 8px 0 6px;
          font-size: 18px;
          color: #f8fafc;
          line-height: 1.3;
        }
        .modal-headline {
          margin: 0;
          font-size: 13px;
          color: #cbd5e1;
        }
        .modal-actions {
          margin-top: 14px;
        }
        .modal-close-link {
          display: block;
          width: 100%;
          margin-top: 10px;
          background: none;
          border: none;
          color: #94a3b8;
          font-size: 12px;
          cursor: pointer;
          text-align: center;
        }
        .modal-close-link:hover { color: #f8fafc; }
      </style>

      ${
        showCard
          ? `
        <div class="card" role="status" aria-live="polite">
          <div class="top-row">
            <span class="pill"><span class="dot"></span>${escapeHtml(badgeText)}</span>
            <div class="actions">
              <button class="icon-btn" id="toggle-btn" title="${isCollapsed ? "Expand" : "Minimize"}">
                ${isCollapsed ? "+" : "–"}
              </button>
              <button class="icon-btn" id="close-btn" title="Dismiss on this page">×</button>
            </div>
          </div>

          ${
            isCollapsed
              ? ""
              : `
            <div class="headline">${escapeHtml(analysis.headline)}</div>
            ${
              analysis.workCost
                ? `<div class="work-pill">⏱ ${escapeHtml(analysis.workCost.summary)}</div>`
                : ""
            }
            ${trapsHtml ? `<ul class="trap-list">${trapsHtml}</ul>` : ""}
            ${actionButtonsHtml}
            ${auditBoxHtml}
            <div class="footer-note">
              <span>Impulse Shield</span>
              <button class="link-btn" id="open-dashboard-btn" type="button">Dashboard ↗</button>
            </div>
          `
          }
        </div>
      `
          : ""
      }

      ${modalHtml}
    `;

    shadow.getElementById("toggle-btn")?.addEventListener("click", () => {
      isCollapsed = !isCollapsed;
      renderUI(analysis, existingTrial, existingVault);
    });

    shadow.getElementById("close-btn")?.addEventListener("click", () => {
      dismissedUrl = location.href;
      renderUI(analysis, existingTrial, existingVault);
    });

    shadow.getElementById("open-dashboard-btn")?.addEventListener("click", () => {
      safeSendMessage({ type: "OPEN_DASHBOARD" });
    });

    const saveReminderBtn = shadow.getElementById("save-reminder-btn");
    saveReminderBtn?.addEventListener("click", async () => {
      saveReminderBtn.disabled = true;
      saveReminderBtn.textContent = "Scheduling alarm...";
      const res = await saveTrialFromPage(analysis);
      if (res && res.ok) {
        lastSavedNote = `Saved! ${res.alarmCount} alert${res.alarmCount === 1 ? "" : "s"} set before ${res.trial.chargeDateLabel}`;
        renderUI(analysis, res.trial, existingVault);
      } else {
        saveReminderBtn.disabled = false;
        saveReminderBtn.textContent = "Reload extension & try again";
      }
    });

    const saveVaultBtn = shadow.getElementById("save-vault-btn");
    saveVaultBtn?.addEventListener("click", async () => {
      saveVaultBtn.disabled = true;
      saveVaultBtn.textContent = "Saving to Vault...";
      const res = await saveVaultFromPage(analysis);
      if (res && res.ok) {
        lastVaultNote = "Saved! Revisit tomorrow with fresh eyes.";
        renderUI(analysis, existingTrial, res.item);
      } else {
        saveVaultBtn.disabled = false;
        saveVaultBtn.textContent = "Sleep On It (Save for Tomorrow)";
      }
    });

    const auditBtn = shadow.getElementById("audit-fineprint-btn");
    auditBtn?.addEventListener("click", async () => {
      finePrintLoading = true;
      finePrintError = "";
      renderUI(analysis, existingTrial, existingVault);

      const excerpt = globalThis.TrapAnalyzer.extractFinePrintExcerpt(collectVisibleText());
      const res = await safeSendMessage({
        type: "AUDIT_FINE_PRINT",
        payload: {
          text: excerpt,
          title: document.title,
          url: location.href
        }
      });

      finePrintLoading = false;
      if (res && res.ok && res.audit) {
        finePrintAudit = res.audit;
      } else {
        finePrintError = res?.error || "Unable to inspect fine print (try reloading the extension).";
      }
      renderUI(analysis, existingTrial, existingVault);
    });

    if (activeModal) {
      const continueBtn = shadow.getElementById("modal-continue-btn");
      const unlockAt = activeModal.unlockAt;
      clearModalTimer();
      const tick = () => {
        if (!continueBtn || !continueBtn.isConnected) {
          clearModalTimer();
          return;
        }
        const left = Math.ceil((unlockAt - Date.now()) / 1000);
        if (left <= 0) {
          clearModalTimer();
          continueBtn.disabled = false;
          continueBtn.textContent = "Continue Anyway";
        } else {
          continueBtn.textContent = `Continue Anyway (${left}s)`;
        }
      };
      if (unlockAt > Date.now()) {
        countdownInterval = setInterval(tick, 250);
      }
      shadow.getElementById("modal-wait-btn")?.focus();

      shadow.getElementById("modal-wait-btn")?.addEventListener("click", async () => {
        clearModalTimer();
        const res = await saveVaultFromPage(analysis);
        activeModal = null;
        if (res && res.ok) {
          lastVaultNote = "Paused! Saved to Cooling-Off Vault.";
          renderUI(analysis, existingTrial, res.item);
        } else {
          renderUI(analysis, existingTrial, existingVault);
        }
      });

      shadow.getElementById("modal-trial-btn")?.addEventListener("click", async () => {
        clearModalTimer();
        const target = activeModal.target;
        const res = await saveTrialFromPage(analysis);
        activeModal = null;
        if (res && res.ok) {
          lastSavedNote = `Saved! Alerts armed before ${res.trial.chargeDateLabel}`;
        }
        renderUI(analysis, res?.trial || existingTrial, existingVault);
        proceedWithClick(target);
      });

      continueBtn?.addEventListener("click", () => {
        if (!activeModal || Date.now() < activeModal.unlockAt) return;
        clearModalTimer();
        const target = activeModal.target;
        activeModal = null;
        renderUI(analysis, existingTrial, existingVault);
        proceedWithClick(target);
      });

      shadow.getElementById("modal-backdrop")?.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          shadow.getElementById("modal-cancel-btn")?.click();
        }
      });

      shadow.getElementById("modal-cancel-btn")?.addEventListener("click", () => {
        clearModalTimer();
        activeModal = null;
        renderUI(analysis, existingTrial, existingVault);
      });
    }
  }

  function proceedWithClick(target) {
    if (!target || typeof target.click !== "function" || !target.isConnected) return;
    allowNextClickOn = target;
    setTimeout(() => {
      target.click();
      allowNextClickOn = null;
    }, 0);
  }

  async function scanAndRender() {
    if (!globalThis.TrapAnalyzer) return;
    if (!isContextAlive()) {
      shutdownOrphanedScript();
      return;
    }
    lastScanAt = Date.now();

    let stored;
    try {
      stored = await chrome.storage.local.get(DEFAULT_SETTINGS);
    } catch {
      shutdownOrphanedScript();
      return;
    }
    lastSettings = stored;

    if (
      globalThis.VaultAndCalendar &&
      globalThis.VaultAndCalendar.isSiteAllowlisted(location.hostname, stored.allowlist)
    ) {
      lastAnalysis = { shouldShow: false, riskLevel: "clean", traps: [] };
      await safeSendMessage({ type: "PAGE_ANALYZED", analysis: lastAnalysis });
      removeWidget();
      return;
    }

    const analysis = globalThis.TrapAnalyzer.analyzePage({
      text: collectVisibleText(),
      interactiveLabels: collectInteractiveLabels(),
      checkboxes: collectCheckboxes(),
      settings: stored
    });
    lastAnalysis = analysis;

    await safeSendMessage({ type: "PAGE_ANALYZED", analysis });

    const existingTrial = findActiveTrialForPage(stored.trackedTrials);
    const existingVault = findCoolingItemForPage(stored.coolingVault);
    renderUI(analysis, existingTrial, existingVault);
  }

  function handleInterceptClick(event) {
    if (!isContextAlive()) return;
    if (activeModal) return;
    if (!lastAnalysis || !lastAnalysis.shouldShow) return;
    if (lastSettings.pauseMode === "off") return;

    const host = document.getElementById(HOST_ID);
    if (host && (event.target === host || event.composedPath().includes(host))) {
      return;
    }

    const trigger = event.target?.closest?.(
      'button, input[type="submit"], input[type="button"], a, [role="button"]'
    );
    if (!trigger) return;
    if (allowNextClickOn && trigger === allowNextClickOn) {
      allowNextClickOn = null;
      return;
    }

    const label = (
      trigger.innerText ||
      trigger.value ||
      trigger.getAttribute("aria-label") ||
      ""
    ).trim();
    if (!RISKY_CTA_REGEX.test(label)) return;

    const shouldPause =
      lastSettings.pauseMode === "always" ||
      lastAnalysis.riskLevel === "high" ||
      lastAnalysis.lateNight;

    if (!shouldPause) return;

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();

    activeModal = {
      target: trigger,
      ctaLabel: label.slice(0, 40),
      unlockAt: Date.now() + PAUSE_SECONDS * 1000
    };
    const existingTrial = findActiveTrialForPage(lastSettings.trackedTrials);
    const existingVault = findCoolingItemForPage(lastSettings.coolingVault);
    renderUI(lastAnalysis, existingTrial, existingVault);
  }

  // Debounced and rate-limited: busy pages (feeds, chats) mutate constantly.
  function scheduleScan() {
    if (!isContextAlive()) return;
    clearTimeout(rescanTimer);
    const sinceLast = Date.now() - lastScanAt;
    const delay = Math.max(500, MIN_SCAN_GAP_MS - sinceLast);
    rescanTimer = setTimeout(scanAndRender, delay);
  }

  scanAndRender();

  // Capture-phase click listener intercepts risky "Buy / Start Trial" clicks before page scripts run.
  document.addEventListener("click", handleInterceptClick, true);

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (!isContextAlive()) return;
    if (
      areaName === "local" &&
      (changes.hourlyRate ||
        changes.currency ||
        changes.curfewStart ||
        changes.curfewEnd ||
        changes.pauseMode ||
        changes.allowlist ||
        changes.trackedTrials ||
        changes.coolingVault)
    ) {
      scanAndRender();
    }
  });

  document.addEventListener("change", (event) => {
    if (event.target && event.target.matches('input[type="checkbox"]')) {
      scheduleScan();
    }
  });

  if (document.body) {
    observer = new MutationObserver(() => {
      scheduleScan();
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }
})();
