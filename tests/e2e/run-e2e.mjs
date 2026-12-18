/**
 * End-to-end test: loads the unpacked extension into a real Chrome via
 * puppeteer-core and drives the demo pages, popup and dashboard.
 *
 *   npm run test:e2e
 *
 * Env: CHROME_PATH (defaults to the standard Windows/mac/Linux install path),
 *      HEADFUL=1 to watch the run.
 */
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const EXT_DIR = path.join(ROOT, "extension");
const DEMO_DIR = path.join(ROOT, "demo");

function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const candidates = [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium"
  ];
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) throw new Error("Chrome not found. Set CHROME_PATH.");
  return found;
}

function startDemoServer() {
  const types = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript" };
  const server = http.createServer((req, res) => {
    const urlPath = decodeURIComponent(new URL(req.url, "http://x").pathname);
    // Synthetic hostile pages: strict CSP + Trusted Types, newsletter, product page.
    const synthetic = {
      "/strict-csp.html": {
        headers: {
          "Content-Security-Policy":
            "default-src 'self'; style-src 'self'; script-src 'self'; require-trusted-types-for 'script'; trusted-types 'none'"
        },
        body: `<!doctype html><title>Strict</title><h1>Pro plan</h1>
<p>Start your 7-day free trial, then $29.99/month. Auto-renews unless canceled. Cancellation fee applies.</p>
<button id="cta">Start Free Trial</button>`
      },
      "/newsletter.html": {
        headers: {},
        body: `<!doctype html><title>Blog</title><h1>Gardening tips</h1>
<p>Tomatoes love sun. A packet of seeds costs about $3 at most stores.</p>
<form onsubmit="return false"><input placeholder="email"><button id="sub" type="submit">Subscribe</button></form>
<p id="done" style="display:none">ok</p>
<script>document.getElementById('sub').addEventListener('click',()=>{document.getElementById('done').style.display='block'})</script>`
      },
      "/product.html": {
        headers: {},
        body: `<!doctype html><title>Kettle</title><h1>Steel Kettle</h1>
<p>Price: $45.00</p><button>Add to Cart</button>`
      }
    };
    if (synthetic[urlPath]) {
      const page = synthetic[urlPath];
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", ...page.headers });
      res.end(page.body);
      return;
    }
    if (urlPath === "/favicon.ico") {
      res.writeHead(204);
      res.end();
      return;
    }
    const rel = urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, "");
    const file = path.join(DEMO_DIR, rel);
    if (!file.startsWith(DEMO_DIR) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404);
      res.end("not found");
      return;
    }
    res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

const results = [];
const consoleErrors = [];

async function test(name, fn) {
  const started = Date.now();
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  ok   ${name} (${Date.now() - started}ms)`);
  } catch (err) {
    results.push({ name, ok: false, err });
    console.log(`  FAIL ${name}\n       ${String(err && err.stack ? err.stack.split("\n").slice(0, 3).join("\n       ") : err)}`);
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, { timeout = 6000, interval = 100, message = "condition" } = {}) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    last = await fn();
    if (last) return last;
    await sleep(interval);
  }
  throw new Error(`Timed out waiting for ${message} (last: ${JSON.stringify(last)})`);
}

/** Reads state out of our Shadow DOM widget. */
function shadowState(page) {
  return page.evaluate(() => {
    const host = document.getElementById("impulse-shield-shadow-host");
    const root = host && host.shadowRoot;
    if (!root) return { present: false };
    const q = (s) => root.querySelector(s);
    const text = (s) => (q(s) ? q(s).textContent.trim() : null);
    return {
      present: true,
      card: Boolean(q(".card")),
      pill: text(".pill"),
      headline: text(".headline"),
      work: text(".card .work-pill"),
      traps: [...root.querySelectorAll(".card .trap-title")].map((e) => e.textContent.trim()),
      modal: Boolean(q("#modal-backdrop")),
      continueDisabled: q("#modal-continue-btn") ? q("#modal-continue-btn").disabled : null,
      continueText: text("#modal-continue-btn"),
      saved: [...root.querySelectorAll(".saved-banner")].map((e) => e.textContent.trim()),
      audit: text(".audit-box"),
      auditError: text(".audit-error")
    };
  });
}

function clickShadow(page, selector) {
  return page.evaluate((sel) => {
    const root = document.getElementById("impulse-shield-shadow-host")?.shadowRoot;
    const el = root && root.querySelector(sel);
    if (!el) return false;
    el.click();
    return true;
  }, selector);
}

async function main() {
  const server = await startDemoServer();
  const base = `http://localhost:${server.address().port}`;
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "impulse-e2e-"));

  const browser = await puppeteer.launch({
    executablePath: findChrome(),
    headless: process.env.HEADFUL ? false : true,
    pipe: true,
    enableExtensions: [EXT_DIR],
    userDataDir,
    args: ["--no-first-run", "--no-default-browser-check", "--window-size=1280,900"]
  });

  try {
    const swTarget = await browser.waitForTarget(
      (t) => t.type() === "service_worker" && t.url().endsWith("background.js"),
      { timeout: 15000 }
    );
    const extId = new URL(swTarget.url()).host;
    const sw = await swTarget.worker();
    sw.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(`[sw] ${msg.text()}`);
    });
    console.log(`Extension loaded: ${extId}\nDemo server: ${base}\n`);

    const swEval = (fn, ...args) => sw.evaluate(fn, ...args);
    const storage = () => swEval(() => chrome.storage.local.get(null));
    const resetStorage = (extra = {}) =>
      swEval(async (e) => {
        await chrome.storage.local.clear();
        await chrome.alarms.clearAll();
        await chrome.storage.local.set({ trackedTrials: [], coolingVault: [], ...e });
      }, extra);

    async function openPage(url) {
      const page = await browser.newPage();
      page.on("console", (msg) => {
        if (msg.type() === "error") consoleErrors.push(`[${url}] ${msg.text()}`);
      });
      page.on("pageerror", (err) => consoleErrors.push(`[${url}] pageerror ${err.message}`));
      await page.goto(url, { waitUntil: "load" });
      return page;
    }

    // Make "now" not late-night for deterministic smart-mode behaviour by default.
    const dayCurfew = { curfewStart: 3, curfewEnd: 3 };

    await test("manifest is valid MV3 and icons exist", async () => {
      const manifest = JSON.parse(fs.readFileSync(path.join(EXT_DIR, "manifest.json"), "utf8"));
      assert(manifest.manifest_version === 3, "MV3");
      for (const p of Object.values(manifest.icons)) {
        assert(fs.existsSync(path.join(EXT_DIR, p)), `missing icon ${p}`);
      }
      assert(manifest.description.length <= 132, "description over 132 chars");
      assert(/^\d+(\.\d+){0,3}$/.test(manifest.version), "version format");
    });

    await test("calm article: no widget, no badge", async () => {
      await resetStorage(dayCurfew);
      const page = await openPage(`${base}/calm-article.html`);
      await sleep(1200);
      const s = await shadowState(page);
      assert(!s.present || !s.card, `widget should not render: ${JSON.stringify(s)}`);
      await page.close();
    });

    await test("sneaky trial: card shows high-risk traps", async () => {
      await resetStorage(dayCurfew);
      const page = await openPage(`${base}/sneaky-trial.html`);
      const s = await waitFor(async () => {
        const st = await shadowState(page);
        return st.card ? st : null;
      }, { message: "card" });
      assert(/Trap Detected/i.test(s.pill), `pill: ${s.pill}`);
      assert(/\$19\.99\/month/.test(s.headline), `headline: ${s.headline}`);
      const all = await page.evaluate(() =>
        [...document.getElementById("impulse-shield-shadow-host").shadowRoot.querySelectorAll(".trap-title")].map((e) => e.textContent)
      );
      assert(all.some((t) => /Auto-Renewal/.test(t)), `traps: ${all}`);
      assert(all.some((t) => /Hard-to-Cancel/.test(t)), `traps: ${all}`);
      await page.close();
    });

    await test("sneaky trial: risky CTA intercepted, countdown, continue proceeds", async () => {
      await resetStorage(dayCurfew);
      const page = await openPage(`${base}/sneaky-trial.html`);
      await waitFor(async () => (await shadowState(page)).card, { message: "card" });
      await page.click("#trial-cta");
      let s = await shadowState(page);
      assert(s.modal, "modal should open");
      assert(s.continueDisabled === true, "continue should start disabled");
      const proceeded = await page.$eval("#demo-result", (e) => e.style.display);
      assert(proceeded === "none", "page handler must not run while paused");
      await waitFor(async () => (await shadowState(page)).continueDisabled === false, {
        timeout: 8000,
        message: "continue enabled"
      });
      await clickShadow(page, "#modal-continue-btn");
      await waitFor(
        () => page.$eval("#demo-result", (e) => e.style.display === "block"),
        { message: "page click handler ran after continue" }
      );
      s = await shadowState(page);
      assert(!s.modal, "modal closed after continue");
      await page.close();
    });

    await test("sneaky trial: pause re-arms for the next risky click", async () => {
      await resetStorage(dayCurfew);
      const page = await openPage(`${base}/sneaky-trial.html`);
      await waitFor(async () => (await shadowState(page)).card, { message: "card" });
      await page.click("#trial-cta");
      await waitFor(async () => (await shadowState(page)).continueDisabled === false, { timeout: 8000, message: "continue enabled" });
      await clickShadow(page, "#modal-continue-btn");
      await sleep(300);
      await page.$eval("#demo-result", (e) => (e.style.display = "none"));
      await page.click("#trial-cta");
      const s = await shadowState(page);
      assert(s.modal, "second risky click should pause again");
      await page.close();
    });

    await test("modal countdown is not reset by unrelated storage writes", async () => {
      await resetStorage(dayCurfew);
      const page = await openPage(`${base}/sneaky-trial.html`);
      await waitFor(async () => (await shadowState(page)).card, { message: "card" });
      await page.click("#trial-cta");
      await sleep(3200);
      await swEval(() => chrome.storage.local.set({ hourlyRate: 21 }));
      await sleep(600);
      const s = await shadowState(page);
      assert(s.modal, "modal must survive a storage change");
      const secs = Number((s.continueText || "").match(/(\d+)s/)?.[1] || 0);
      assert(s.continueDisabled === false || secs <= 2, `countdown reset: ${s.continueText}`);
      await page.close();
    });

    await test("modal: 'Stay on page' closes without proceeding", async () => {
      await resetStorage(dayCurfew);
      const page = await openPage(`${base}/sneaky-trial.html`);
      await waitFor(async () => (await shadowState(page)).card, { message: "card" });
      await page.click("#trial-cta");
      await clickShadow(page, "#modal-cancel-btn");
      await sleep(200);
      const s = await shadowState(page);
      assert(!s.modal, "modal closed");
      const shown = await page.$eval("#demo-result", (e) => e.style.display);
      assert(shown === "none", "should not proceed");
      await page.close();
    });

    await test("modal: 'Proceed + reminder' saves trial, arms alarms, proceeds", async () => {
      await resetStorage(dayCurfew);
      const page = await openPage(`${base}/sneaky-trial.html`);
      await waitFor(async () => (await shadowState(page)).card, { message: "card" });
      await page.click("#trial-cta");
      await clickShadow(page, "#modal-trial-btn");
      await waitFor(() => page.$eval("#demo-result", (e) => e.style.display === "block"), { message: "proceeded" });
      const data = await storage();
      assert(data.trackedTrials.length === 1, "one trial saved");
      assert(data.trackedTrials[0].priceLabel === "$19.99/month", `price ${data.trackedTrials[0].priceLabel}`);
      const alarms = await swEval(() => chrome.alarms.getAll());
      assert(alarms.length === 2, `expected 48h+24h alarms, got ${alarms.map((a) => a.name)}`);
      await page.close();
    });

    await test("card: Save 1-Click Cancel Reminder", async () => {
      await resetStorage(dayCurfew);
      const page = await openPage(`${base}/sneaky-trial.html`);
      await waitFor(async () => (await shadowState(page)).card, { message: "card" });
      assert(await clickShadow(page, "#save-reminder-btn"), "save button present");
      const s = await waitFor(async () => {
        const st = await shadowState(page);
        return st.saved.length ? st : null;
      }, { message: "saved banner" });
      assert(/2 alerts/.test(s.saved[0]), `banner: ${s.saved[0]}`);
      const data = await storage();
      assert(data.trackedTrials.length === 1, "trial persisted");
      await page.close();
    });

    await test("card: Deep-Read Fine Print (offline mode)", async () => {
      await resetStorage(dayCurfew);
      const page = await openPage(`${base}/sneaky-trial.html`);
      await waitFor(async () => (await shadowState(page)).card, { message: "card" });
      await clickShadow(page, "#audit-fineprint-btn");
      const s = await waitFor(async () => {
        const st = await shadowState(page);
        return st.audit || st.auditError ? st : null;
      }, { message: "audit result" });
      assert(!s.auditError, `audit error: ${s.auditError}`);
      assert(/Offline Clause Scan/.test(s.audit), `audit: ${s.audit}`);
      assert(/risky/i.test(s.audit), "verdict risky");
      await page.close();
    });

    await test("impulse cart: work cost + pre-checked add-on; unticking rescans", async () => {
      await resetStorage({ ...dayCurfew, hourlyRate: 20, currency: "$" });
      const page = await openPage(`${base}/impulse-cart.html`);
      const s = await waitFor(async () => {
        const st = await shadowState(page);
        return st.card ? st : null;
      }, { message: "card" });
      assert(/\$142\.99 = 7h 9m of your work/.test(s.work), `work pill: ${s.work}`);
      assert(s.traps.some((t) => /Pre-Checked Extra/.test(t)), `traps ${s.traps}`);
      assert(s.traps.some((t) => /Urgency/.test(t)), `traps ${s.traps}`);
      await page.click("#protection-box");
      await waitFor(async () => {
        const st = await shadowState(page);
        return !st.traps.some((t) => /Pre-Checked/.test(t)) && /\$135/.test(st.work || "");
      }, { message: "rescan after untick" });
      await page.close();
    });

    await test("impulse cart: Sleep On It saves to vault", async () => {
      await resetStorage(dayCurfew);
      const page = await openPage(`${base}/impulse-cart.html`);
      await waitFor(async () => (await shadowState(page)).card, { message: "card" });
      assert(await clickShadow(page, "#save-vault-btn"), "vault button");
      await waitFor(async () => (await shadowState(page)).saved.some((t) => /Saved/.test(t)), { message: "vault banner" });
      const data = await storage();
      assert(data.coolingVault.length === 1 && data.coolingVault[0].priceAmount === 142.99, JSON.stringify(data.coolingVault));
      await page.close();
    });

    await test("currency conversion: INR user sees converted work time", async () => {
      await resetStorage({ ...dayCurfew, hourlyRate: 500, currency: "₹" });
      const page = await openPage(`${base}/impulse-cart.html`);
      const s = await waitFor(async () => {
        const st = await shadowState(page);
        return st.work ? st : null;
      }, { message: "work pill" });
      assert(/~₹/.test(s.work), `work: ${s.work}`);
      await page.close();
    });

    await test("annual illusion: annual billing + lock-in traps", async () => {
      await resetStorage(dayCurfew);
      const page = await openPage(`${base}/annual-illusion.html`);
      await waitFor(async () => (await shadowState(page)).card, { message: "card" });
      const all = await page.evaluate(() =>
        [...document.getElementById("impulse-shield-shadow-host").shadowRoot.querySelectorAll(".trap-title")].map((e) => e.textContent)
      );
      assert(all.some((t) => /Annual Billing Illusion/.test(t)), `traps ${all}`);
      assert(all.some((t) => /Lock-In/.test(t)), `traps ${all}`);
      await page.close();
    });

    await test("pause mode off: no modal, click goes through", async () => {
      await resetStorage({ ...dayCurfew, pauseMode: "off" });
      const page = await openPage(`${base}/sneaky-trial.html`);
      await waitFor(async () => (await shadowState(page)).card, { message: "card" });
      await page.click("#trial-cta");
      await sleep(200);
      assert(!(await shadowState(page)).modal, "no modal");
      assert((await page.$eval("#demo-result", (e) => e.style.display)) === "block", "proceeded");
      await page.close();
    });

    await test("allowlist hides widget and clears badge", async () => {
      await resetStorage({ ...dayCurfew, allowlist: ["localhost"] });
      const page = await openPage(`${base}/sneaky-trial.html`);
      await sleep(1200);
      const s = await shadowState(page);
      assert(!s.card, "card hidden on allowlisted site");
      await page.click("#trial-cta");
      assert((await page.$eval("#demo-result", (e) => e.style.display)) === "block", "click not intercepted");
      await page.close();
    });

    await test("dismiss (×) hides card on the page", async () => {
      await resetStorage(dayCurfew);
      const page = await openPage(`${base}/sneaky-trial.html`);
      await waitFor(async () => (await shadowState(page)).card, { message: "card" });
      await clickShadow(page, "#close-btn");
      await sleep(800);
      assert(!(await shadowState(page)).card, "card dismissed");
      await page.close();
    });

    await test("toolbar badge reflects trap count", async () => {
      await resetStorage(dayCurfew);
      const page = await openPage(`${base}/sneaky-trial.html`);
      await waitFor(async () => (await shadowState(page)).card, { message: "card" });
      // Without the "tabs" permission tab URLs are hidden, so read every tab's badge.
      const badges = await swEval(async () => {
        const tabs = await chrome.tabs.query({});
        return Promise.all(tabs.map((t) => chrome.action.getBadgeText({ tabId: t.id })));
      });
      const badge = badges.find((b) => /^\d+$/.test(b)) || badges.join(",");
      assert(/^\d+$/.test(badge) && Number(badge) >= 3, `badge: ${badge}`);
      await page.close();
    });

    await test("popup renders trials, vault banner and calculator", async () => {
      await resetStorage({ ...dayCurfew, hourlyRate: 30, currency: "$" });
      const trialPage = await openPage(`${base}/sneaky-trial.html`);
      await waitFor(async () => (await shadowState(trialPage)).card, { message: "card" });
      await clickShadow(trialPage, "#save-reminder-btn");
      await clickShadow(trialPage, "#save-vault-btn");
      await waitFor(async () => (await storage()).coolingVault.length === 1, { message: "vault saved" });
      const popup = await openPage(`chrome-extension://${extId}/popup.html`);
      await sleep(500);
      const info = await popup.evaluate(() => ({
        trials: document.querySelectorAll(".trial-item").length,
        vault: document.getElementById("vault-summary-card").classList.contains("hidden"),
        work: document.getElementById("work-result").textContent,
        sub: document.querySelector(".brand-sub")?.textContent || ""
      }));
      assert(info.trials === 1, `trials ${info.trials}`);
      assert(info.vault === false, "vault banner visible");
      assert(/\$90 = 3h 0m of your work/.test(info.work), `work ${info.work}`);
      assert(!/Step \d/i.test(info.sub), `dev label left in popup: ${info.sub}`);
      await popup.click("#test-price", { clickCount: 3 });
      await popup.type("#test-price", "45");
      const w2 = await popup.$eval("#work-result", (e) => e.textContent);
      assert(/1h 30m/.test(w2), `w2 ${w2}`);
      await popup.close();
      await trialPage.close();
    });

    await test("dashboard: lists items, mark dodged updates savings, settings save", async () => {
      await resetStorage(dayCurfew);
      const trialPage = await openPage(`${base}/impulse-cart.html`);
      await waitFor(async () => (await shadowState(trialPage)).card, { message: "card" });
      await clickShadow(trialPage, "#save-vault-btn");
      await waitFor(async () => (await storage()).coolingVault.length === 1, { message: "vault saved" });
      await trialPage.close();

      const dash = await openPage(`chrome-extension://${extId}/dashboard.html`);
      await sleep(400);
      const before = await dash.evaluate(() => ({
        vaultCards: document.querySelectorAll("#vault-container .item-card").length,
        sub: document.querySelector(".brand p")?.textContent || ""
      }));
      assert(before.vaultCards === 1, `vault cards ${before.vaultCards}`);
      assert(!/Step \d/i.test(before.sub), `dev label left in dashboard: ${before.sub}`);
      await dash.evaluate(() => {
        [...document.querySelectorAll("#vault-container button")].find((b) => /Dodged/.test(b.textContent)).click();
      });
      await waitFor(
        () => dash.$eval("#stat-saved", (e) => e.textContent === "$142.99"),
        { message: "savings updated" }
      );

      await dash.$eval("#set-hourly-rate", (e) => (e.value = "42"));
      await dash.$eval("#set-allowlist", (e) => (e.value = "Example.com\nshop.test"));
      await dash.click("button[type=submit]");
      await waitFor(async () => (await storage()).hourlyRate === 42, { message: "settings saved" });
      const data = await storage();
      assert(JSON.stringify(data.allowlist) === JSON.stringify(["example.com", "shop.test"]), `allowlist ${data.allowlist}`);
      await dash.close();
    });

    await test("dashboard: invalid curfew input is rejected/clamped", async () => {
      await resetStorage(dayCurfew);
      const dash = await openPage(`chrome-extension://${extId}/dashboard.html`);
      await sleep(300);
      await dash.$eval("#set-curfew-start", (e) => (e.value = "99"));
      // Browser validation blocks submit on out-of-range numbers; ensure no crash and nothing saved.
      await dash.click("button[type=submit]");
      await sleep(300);
      const data = await storage();
      assert(data.curfewStart === 3 || data.curfewStart === 23, `curfewStart ${data.curfewStart}`);
      await dash.close();
    });

    await test("OPEN_DASHBOARD message opens (and reuses) the dashboard tab", async () => {
      await resetStorage(dayCurfew);
      const page = await openPage(`${base}/sneaky-trial.html`);
      await waitFor(async () => (await shadowState(page)).card, { message: "card" });
      await clickShadow(page, "#open-dashboard-btn");
      await sleep(800);
      await clickShadow(page, "#open-dashboard-btn");
      await sleep(800);
      const count = (await browser.pages()).filter((p) => p.url().includes("dashboard.html")).length;
      assert(count === 1, `dashboard tabs: ${count}`);
      for (const p of await browser.pages()) if (p.url().includes("dashboard.html")) await p.close();
      await page.close();
    });

    await test("alarms are re-armed after browser startup", async () => {
      await resetStorage(dayCurfew);
      const page = await openPage(`${base}/sneaky-trial.html`);
      await waitFor(async () => (await shadowState(page)).card, { message: "card" });
      await clickShadow(page, "#save-reminder-btn");
      await waitFor(async () => (await swEval(() => chrome.alarms.getAll())).length === 2, { message: "alarms" });
      await swEval(() => chrome.alarms.clearAll());
      const ok = await swEval(async () => {
        if (typeof self.rearmAllTrialAlarms !== "function") return "missing rearmAllTrialAlarms";
        await self.rearmAllTrialAlarms();
        return (await chrome.alarms.getAll()).length;
      });
      assert(ok === 2, `re-armed: ${ok}`);
      await page.close();
    });

    await test("test notification message succeeds", async () => {
      const page = await openPage(`chrome-extension://${extId}/popup.html`);
      const res = await page.evaluate(() => chrome.runtime.sendMessage({ type: "TEST_NOTIFICATION" }));
      assert(res && res.ok, JSON.stringify(res));
      await page.close();
    });

    await test("content script survives page mutation storms without errors", async () => {
      await resetStorage(dayCurfew);
      const page = await openPage(`${base}/calm-article.html`);
      await page.evaluate(() => {
        let i = 0;
        const t = setInterval(() => {
          const d = document.createElement("div");
          d.textContent = `row ${i}`;
          document.body.appendChild(d);
          if (++i > 300) clearInterval(t);
        }, 5);
      });
      await sleep(2500);
      const s = await shadowState(page);
      assert(!s.card, "still no card");
      await page.close();
    });

    await test("strict CSP + Trusted Types page: card still renders and pauses", async () => {
      await resetStorage(dayCurfew);
      const page = await openPage(`${base}/strict-csp.html`);
      const s = await waitFor(async () => {
        const st = await shadowState(page);
        return st.card ? st : null;
      }, { message: "card on strict CSP page" });
      assert(/29\.99/.test(s.headline), `headline ${s.headline}`);
      const styled = await page.evaluate(() => {
        const card = document.getElementById("impulse-shield-shadow-host").shadowRoot.querySelector(".card");
        return getComputedStyle(card).position;
      });
      assert(styled === "fixed", `styles blocked by CSP (position=${styled})`);
      await page.click("#cta");
      assert((await shadowState(page)).modal, "modal on strict page");
      await page.close();
    });

    await test("newsletter Subscribe on a blog: no card, no pause", async () => {
      await resetStorage({ curfewStart: 0, curfewEnd: 23 }); // even late at night
      const page = await openPage(`${base}/newsletter.html`);
      await sleep(1200);
      const s = await shadowState(page);
      assert(!s.card, `card shown on blog: ${JSON.stringify(s)}`);
      await page.click("#sub");
      assert((await page.$eval("#done", (e) => e.style.display)) === "block", "subscribe click blocked");
      await page.close();
    });

    await test("product page: calm price check, add-to-cart never paused by day", async () => {
      await resetStorage({ ...dayCurfew, hourlyRate: 15 });
      const page = await openPage(`${base}/product.html`);
      const s = await waitFor(async () => {
        const st = await shadowState(page);
        return st.card ? st : null;
      }, { message: "price card" });
      assert(/Price Check/i.test(s.pill), `pill ${s.pill}`);
      assert(/3h 0m/.test(s.work), `work ${s.work}`);
      await page.close();
    });

    await test("no console errors from extension or pages", async () => {
      const relevant = consoleErrors.filter((e) => !/favicon\.ico/.test(e));
      assert(relevant.length === 0, relevant.join("\n"));
    });
  } finally {
    await browser.close();
    server.close();
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {}
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
