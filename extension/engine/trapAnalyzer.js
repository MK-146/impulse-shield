/**
 * Pure local detection engine for Sneaky-Trap & Impulse Shield.
 * Runs 100% locally in the browser (and is directly testable in Node.js).
 */
(function (root) {
  const CURRENCY_REGEX = /([$₹€£])\s?(\d{1,6}(?:,\d{3})*(?:\.\d{1,2})?)/g;

  // Approximate exchange units per 1 USD for cross-currency work-hours estimates.
  const APPROX_UNITS_PER_USD = {
    "$": 1,
    "₹": 85,
    "€": 0.92,
    "£": 0.79
  };

  const TRIAL_PATTERNS = [
    /(\d{1,3})\s*[-\s]?(day|days|week|weeks|month|months)\s+(?:free\s+)?trial/i,
    /free\s+(?:for\s+)?(\d{1,3})\s*[-\s]?(day|days|week|weeks|month|months)/i
  ];

  const RECURRING_PRICE_PATTERN =
    /([$₹€£])\s?(\d{1,6}(?:,\d{3})*(?:\.\d{1,2})?)\s*(?:\/|\s+per\s+|\s+a\s+|\s+every\s+)(mo|month|months|yr|year|years|wk|week|weeks)\b/i;

  const ANNUAL_ILLUSION_PATTERN =
    /(billed\s+annually|billed\s+yearly|paid\s+upfront|charged\s+annually|annual\s+plan\s+billed)/i;

  const AUTO_RENEW_PATTERN =
    /(auto[-\s]?renew(?:s|al)?|automatically\s+(?:charges?|renews?|bills?)|unless\s+cancel(?:ed|led)|renews\s+automatically|recurring\s+(?:billing|charge))/i;

  const ZERO_TODAY_PATTERN =
    /(?:[$₹€£]\s?0(?:\.00)?|free)\s+(?:due\s+)?today/i;

  const CANCEL_FRICTION_PATTERN =
    /(call\s+(?:customer\s+)?(?:support|service)\s+to\s+cancel|cancel\s+by\s+(?:calling|phone|mail)|written\s+notice|prior\s+to\s+renewal|non[-\s]?refundable|cannot\s+be\s+cancel(?:ed|led)\s+online)/i;

  const LOCKIN_PATTERN =
    /(early\s+termination\s+fee|cancellation\s+fee|\d+[-\s]?month\s+commitment|binding\s+contract|minimum\s+term|locked\s+in\s+for)/i;

  const DRIP_FEE_PATTERN =
    /(convenience\s+fee|service\s+fee|handling\s+fee|platform\s+fee|processing\s+fee|mandatory\s+fee)/i;

  const URGENCY_PATTERNS = [
    /offer\s+expires\s+in\s+\d{1,2}:\d{2}/i,
    /(?:deal|sale|offer)\s+ends\s+in\s+\d{1,2}:\d{2}/i,
    /only\s+\d+\s+left\s+in\s+stock/i,
    /\d+\s+(?:people|others|shoppers)\s+(?:are\s+)?(?:viewing|looking)/i,
    /(?:selling\s+fast|hurry[,!]?\s+limited|act\s+now|last\s+chance\s+today)/i
  ];

  const CONFIRM_SHAME_PATTERN =
    /(no\s+thanks,?\s+i\s+(?:prefer|like|want|choose)\s+(?:paying|wasting|missing|falling|to\s+pay)|i\s+don'?t\s+want\s+to\s+save)/i;

  const PAID_ADDON_KEYWORDS =
    /(protection|insurance|warranty|priority|rush|vip|membership|express|coverage|guard|support\s+plan|auto[-\s]?ship|subscribe\s+&\s+save)/i;

  // Checkout intent from BUTTON / LINK labels only (body prose like "no checkout buttons" must not count).
  const CTA_LABEL_PATTERN =
    /\b(checkout|check\s+out|place\s+(?:your\s+)?order|complete\s+(?:your\s+)?purchase|buy\s+now|add\s+to\s+(?:cart|bag|basket)|pay\s+now|confirm\s+order|start\s+(?:my\s+|your\s+)?(?:\d+[-\s]?day\s+)?(?:free\s+)?trial)\b/i;

  // Ambiguous labels ("Subscribe" is also a newsletter button): they only count
  // as checkout intent when the page also shows a recurring price or a trial.
  const WEAK_CTA_LABEL_PATTERN = /\b(subscribe(?:\s+now)?|join\s+now|upgrade\s+now|get\s+started)\b/i;

  // Strong checkout signals that are safe to read from page text.
  const CHECKOUT_TEXT_PATTERN =
    /\b(order\s+total|subtotal|total\s+due|amount\s+due|payment\s+method|due\s+today|billing\s+address|shipping\s+address)\b/i;

  // Hard cap on scanned text so huge pages never stall the tab.
  const MAX_SCAN_CHARS = 150000;

  const TOTAL_LINE_PATTERN =
    /(?:order\s+total|total\s+due|grand\s+total|complete\s+purchase|subtotal|amount\s+due)[^\d$₹€£]{0,24}([$₹€£])\s?(\d{1,6}(?:,\d{3})*(?:\.\d{1,2})?)/gi;

  const FINE_PRINT_KEYWORDS =
    /(trial|renew|cancel|refund|bill|charge|fee|commitment|contract|terms|annual|upfront|notice|terminate|protect|insurance|due\s+today)/i;

  function parseNumericAmount(raw) {
    const cleaned = String(raw || "").replace(/,/g, "");
    const value = Number.parseFloat(cleaned);
    return Number.isFinite(value) ? value : null;
  }

  function formatMoney(amount, currency) {
    if (!Number.isFinite(amount)) return "";
    const formatted = Number.isInteger(amount) ? String(amount) : amount.toFixed(2);
    return `${currency}${formatted}`;
  }

  function convertCurrencyAmount(amount, fromCurrency, toCurrency) {
    if (!Number.isFinite(amount)) return null;
    if (!toCurrency || fromCurrency === toCurrency) {
      return { amount, converted: false };
    }
    const fromRate = APPROX_UNITS_PER_USD[fromCurrency];
    const toRate = APPROX_UNITS_PER_USD[toCurrency];
    if (!fromRate || !toRate) {
      return { amount, converted: false };
    }
    const usd = amount / fromRate;
    return {
      amount: usd * toRate,
      converted: true
    };
  }

  function formatWorkTime(price, hourlyRate, priceCurrency, userCurrency) {
    if (!Number.isFinite(price) || price <= 0) return null;
    if (!Number.isFinite(hourlyRate) || hourlyRate <= 0) return null;

    const targetCurrency = userCurrency || priceCurrency;
    const conv = convertCurrencyAmount(price, priceCurrency, targetCurrency);
    const effectivePrice = conv ? conv.amount : price;

    const totalMinutes = Math.max(1, Math.round((effectivePrice / hourlyRate) * 60));
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    const duration = hours > 0 ? `${hours}h ${minutes}m` : `${minutes} min`;

    const approxBit =
      conv && conv.converted
        ? ` (~${targetCurrency}${Math.round(effectivePrice).toLocaleString("en-US")})`
        : "";

    return {
      hours: Number((effectivePrice / hourlyRate).toFixed(2)),
      minutes: totalMinutes,
      convertedAmount: conv && conv.converted ? Number(effectivePrice.toFixed(2)) : price,
      convertedCurrency: targetCurrency,
      label: `${duration} of your work`,
      summary: `${formatMoney(price, priceCurrency)}${approxBit} = ${duration} of your work`
    };
  }

  function normalizeCadence(unitRaw) {
    const u = String(unitRaw || "").toLowerCase();
    if (u.startsWith("mo")) return "month";
    if (u.startsWith("yr") || u.startsWith("ye")) return "year";
    if (u.startsWith("wk") || u.startsWith("we")) return "week";
    return u;
  }

  function extractTrialInfo(text, nowDate) {
    let trialDays = null;
    let matchedPhrase = null;

    for (const pattern of TRIAL_PATTERNS) {
      const match = text.match(pattern);
      if (match) {
        const count = Number.parseInt(match[1], 10);
        const unit = match[2].toLowerCase();
        if (Number.isFinite(count) && count > 0) {
          if (unit.startsWith("week")) trialDays = count * 7;
          else if (unit.startsWith("month")) trialDays = count * 30;
          else trialDays = count;
          matchedPhrase = match[0];
          break;
        }
      }
    }

    if (!trialDays) return null;

    const baseDate = nowDate instanceof Date ? new Date(nowDate.getTime()) : new Date();
    const chargeDate = new Date(baseDate.getTime());
    chargeDate.setDate(chargeDate.getDate() + trialDays);

    const formattedChargeDate = chargeDate.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: chargeDate.getFullYear() !== baseDate.getFullYear() ? "numeric" : undefined
    });

    return {
      trialDays,
      matchedPhrase,
      chargeDateISO: chargeDate.toISOString(),
      chargeDateLabel: formattedChargeDate
    };
  }

  const RECURRING_CONTEXT_BOOST =
    /(then|after|renews?|auto|automatically|charges?|billed|trial|plan|subscription|membership\s+fee)/i;
  const ADDON_CONTEXT_PENALTY = /(\+\s*$|add\b|add-on|addon|optional|extra|upgrade\s+to)/i;

  /**
   * Finds the main recurring price. Pages often list several (plan price, add-ons),
   * so each match is scored by its surrounding words and the best one wins.
   */
  function extractRecurringPrice(text) {
    const rx = new RegExp(RECURRING_PRICE_PATTERN.source, "gi");
    let best = null;
    let match;
    while ((match = rx.exec(text)) !== null) {
      const amount = parseNumericAmount(match[2]);
      if (!amount || amount <= 0) continue;
      const before = text.slice(Math.max(0, match.index - 60), match.index);
      const after = text.slice(match.index + match[0].length, match.index + match[0].length + 30);
      let score = 0;
      if (RECURRING_CONTEXT_BOOST.test(before)) score += 3;
      if (/\+\s*$/.test(before) || /\(\s*\+?\s*$/.test(before)) score -= 4;
      if (ADDON_CONTEXT_PENALTY.test(before.slice(-40))) score -= 2;
      if (/^\s*\)?\s*(for|to\s+add|extra)/i.test(after)) score -= 2;
      const candidate = {
        currency: match[1],
        amount,
        cadence: normalizeCadence(match[3]),
        raw: match[0],
        score
      };
      if (
        !best ||
        candidate.score > best.score ||
        (candidate.score === best.score && candidate.amount > best.amount)
      ) {
        best = candidate;
      }
    }
    if (!best) return null;
    const { score: _score, ...result } = best;
    return result;
  }

  function extractCheckoutTotal(text) {
    const regexTotal = new RegExp(TOTAL_LINE_PATTERN.source, "gi");
    let totalMatch;
    while ((totalMatch = regexTotal.exec(text)) !== null) {
      const amount = parseNumericAmount(totalMatch[2]);
      if (amount && amount > 0) {
        return { currency: totalMatch[1], amount };
      }
    }

    // Fallback: pick largest non-zero price mentioned on page
    let best = null;
    let match;
    const regex = new RegExp(CURRENCY_REGEX.source, "g");
    while ((match = regex.exec(text)) !== null) {
      const amount = parseNumericAmount(match[2]);
      if (amount && amount > 0 && (!best || amount > best.amount)) {
        best = { currency: match[1], amount };
      }
    }
    return best;
  }

  function extractFinePrintExcerpt(text, maxChars = 3500) {
    const lines = String(text || "")
      .split(/\r?\n+/)
      .map((line) => line.trim())
      .filter((line) => line.length >= 6);

    const priority = [];
    const general = [];
    for (const line of lines) {
      if (FINE_PRINT_KEYWORDS.test(line)) {
        priority.push(line);
      } else {
        general.push(line);
      }
    }

    const ordered = [...priority, ...general];
    let out = "";
    for (const line of ordered) {
      const candidate = out ? `${out}\n${line}` : line;
      if (candidate.length > maxChars) break;
      out = candidate;
    }
    return out;
  }

  function isLateNightHour(date, curfewStart = 22, curfewEnd = 6) {
    const hour = date.getHours();
    if (curfewStart > curfewEnd) {
      return hour >= curfewStart || hour < curfewEnd;
    }
    return hour >= curfewStart && hour < curfewEnd;
  }

  function analyzePage(input = {}) {
    const text = String(input.text || "").slice(0, MAX_SCAN_CHARS);
    const interactiveLabels = Array.isArray(input.interactiveLabels)
      ? input.interactiveLabels.slice(0, 2000).map((l) => String(l || ""))
      : [];
    const checkboxes = Array.isArray(input.checkboxes) ? input.checkboxes : [];
    const settings = {
      currency: "$",
      hourlyRate: 15,
      curfewStart: 22,
      curfewEnd: 6,
      ...(input.settings || {})
    };
    const nowDate = input.nowDate instanceof Date ? input.nowDate : new Date();

    const combinedText = `${text}\n${interactiveLabels.join("\n")}`;
    const trial = extractTrialInfo(combinedText, nowDate);
    const recurring = extractRecurringPrice(combinedText);
    const checkoutTotal = extractCheckoutTotal(combinedText);

    const traps = [];

    if (trial && (AUTO_RENEW_PATTERN.test(combinedText) || recurring)) {
      const priceBit = recurring
        ? `${formatMoney(recurring.amount, recurring.currency)}/${recurring.cadence}`
        : "a recurring fee";
      traps.push({
        id: "auto-renew-trap",
        severity: "high",
        title: "Sneaky Auto-Renewal",
        detail: `${trial.trialDays}-day trial automatically charges ${priceBit} around ${trial.chargeDateLabel}.`
      });
    }

    if (recurring && ZERO_TODAY_PATTERN.test(combinedText)) {
      traps.push({
        id: "zero-today-decoy",
        severity: "medium",
        title: `"${recurring.currency}0 Today" Decoy`,
        detail: `Highlights zero due today, but starts billing ${formatMoney(recurring.amount, recurring.currency)}/${recurring.cadence} later.`
      });
    }

    if (CANCEL_FRICTION_PATTERN.test(combinedText)) {
      traps.push({
        id: "buried-cancel-friction",
        severity: "high",
        title: "Hard-to-Cancel Rules",
        detail: "Fine print mentions phone calls, written notice, or strict non-refundable rules."
      });
    }

    if (LOCKIN_PATTERN.test(combinedText)) {
      traps.push({
        id: "early-termination-lockin",
        severity: "high",
        title: "Contract Lock-In / Penalty",
        detail: "Terms mention a minimum commitment period or early termination/cancellation fee."
      });
    }

    if (DRIP_FEE_PATTERN.test(combinedText)) {
      traps.push({
        id: "drip-pricing-fees",
        severity: "medium",
        title: "Extra Checkout Fees",
        detail: "Mentions added service, processing, or convenience fees on top of the headline price."
      });
    }

    if (ANNUAL_ILLUSION_PATTERN.test(combinedText)) {
      if (recurring && recurring.cadence === "month") {
        const yearlyEstimate = recurring.amount * 12;
        traps.push({
          id: "annual-upfront-trap",
          severity: "medium",
          title: "Annual Billing Illusion",
          detail: `Shows a monthly price (${formatMoney(recurring.amount, recurring.currency)}/mo) but bills upfront for the full year (~${formatMoney(yearlyEstimate, recurring.currency)}).`
        });
      } else {
        traps.push({
          id: "annual-upfront-trap",
          severity: "medium",
          title: "Upfront Annual Commitment",
          detail: "Bills upfront for a full year at once instead of month-to-month."
        });
      }
    }

    const urgencyMatches = URGENCY_PATTERNS.filter((rx) => rx.test(combinedText));
    if (urgencyMatches.length > 0) {
      traps.push({
        id: "fake-urgency",
        severity: "medium",
        title: "Urgency Pressure Detected",
        detail: "Countdown timers or low-stock alerts are pushing you to rush before thinking."
      });
    }

    if (CONFIRM_SHAME_PATTERN.test(combinedText)) {
      traps.push({
        id: "confirm-shaming",
        severity: "low",
        title: "Guilt-Trip Wording",
        detail: "Opt-out button uses shaming language to pressure you into accepting."
      });
    }

    const precheckedAddons = checkboxes.filter(
      (box) => box && box.checked && PAID_ADDON_KEYWORDS.test(String(box.label || ""))
    );
    if (precheckedAddons.length > 0) {
      const firstLabel = precheckedAddons[0].label.trim().slice(0, 60);
      traps.push({
        id: "prechecked-addon",
        severity: "high",
        title: `Pre-Checked Extra (${precheckedAddons.length})`,
        detail: `Paid add-on already ticked for you: "${firstLabel}".`
      });
    }

    const hasCheckoutSignals =
      interactiveLabels.some((label) => CTA_LABEL_PATTERN.test(label)) ||
      CHECKOUT_TEXT_PATTERN.test(text) ||
      (Boolean(recurring || trial) &&
        interactiveLabels.some((label) => WEAK_CTA_LABEL_PATTERN.test(label)));
    const lateNight = isLateNightHour(nowDate, settings.curfewStart, settings.curfewEnd);

    const primaryPrice = recurring
      ? { amount: recurring.amount, currency: recurring.currency, kind: "recurring", cadence: recurring.cadence }
      : checkoutTotal
        ? { amount: checkoutTotal.amount, currency: checkoutTotal.currency, kind: "one-time" }
        : null;

    const effectivePriceCurrency = primaryPrice ? primaryPrice.currency : settings.currency;
    const workCost = primaryPrice
      ? formatWorkTime(primaryPrice.amount, settings.hourlyRate, effectivePriceCurrency, settings.currency)
      : null;

    if (lateNight && (hasCheckoutSignals || trial) && primaryPrice) {
      traps.push({
        id: "late-night-impulse",
        severity: "medium",
        title: "Late-Night Pause Suggested",
        detail: "It's late—sleeping on this purchase until tomorrow prevents most buyer's remorse."
      });
    }

    // Most serious first, so the card (which shows the top 4) never hides a high-severity trap.
    const SEVERITY_ORDER = { high: 0, medium: 1, low: 2 };
    traps.sort((a, b) => (SEVERITY_ORDER[a.severity] ?? 3) - (SEVERITY_ORDER[b.severity] ?? 3));

    const shouldShow = Boolean(trial || traps.length > 0 || (hasCheckoutSignals && primaryPrice));

    const highCount = traps.filter((t) => t.severity === "high").length;
    let riskLevel = "clean";
    if (highCount > 0 || traps.length >= 2) {
      riskLevel = "high";
    } else if (traps.length === 1) {
      riskLevel = "watch";
    } else if (hasCheckoutSignals && primaryPrice) {
      riskLevel = "info"; // plain price check, no trap
    }

    let headline = "No traps detected on this page.";
    if (trial && recurring) {
      headline = `Auto-charges ${formatMoney(recurring.amount, recurring.currency)}/${recurring.cadence} on ${trial.chargeDateLabel}`;
    } else if (trial) {
      headline = `Free trial ends around ${trial.chargeDateLabel}`;
    } else if (workCost) {
      headline = workCost.summary;
    } else if (traps.length > 0) {
      headline = `${traps.length} sneaky pattern${traps.length > 1 ? "s" : ""} spotted`;
    }

    return {
      shouldShow,
      riskLevel,
      headline,
      trial,
      recurring,
      primaryPrice,
      workCost,
      lateNight,
      hasCheckoutSignals,
      traps
    };
  }

  const TrapAnalyzer = {
    analyzePage,
    convertCurrencyAmount,
    extractTrialInfo,
    extractRecurringPrice,
    extractFinePrintExcerpt,
    formatWorkTime,
    isLateNightHour
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = TrapAnalyzer;
  } else {
    root.TrapAnalyzer = TrapAnalyzer;
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
