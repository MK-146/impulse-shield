/**
 * Captures Chrome Web Store screenshots (1280x800) and the small promo tile (440x280)
 * from the real extension running on the demo pages. Output: store/assets/
 *
 *   node scripts/store-assets.mjs
 */
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXT_DIR = path.join(ROOT, "extension");
const DEMO_DIR = path.join(ROOT, "demo");
const OUT = path.join(ROOT, "store", "assets");
const CHROME =
  process.env.CHROME_PATH ||
  ["C:/Program Files/Google/Chrome/Application/chrome.exe", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome"].find((p) =>
    fs.existsSync(p)
  );

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = http.createServer((req, res) => {
  const rel = new URL(req.url, "http://x").pathname.replace(/^\/+/, "") || "index.html";
  const file = path.join(DEMO_DIR, rel);
  if (!file.startsWith(DEMO_DIR) || !fs.existsSync(file)) {
    res.writeHead(404);
    res.end();
    return;
  }
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://localhost:${server.address().port}`;

fs.mkdirSync(OUT, { recursive: true });
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "impulse-assets-"));
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  pipe: true,
  enableExtensions: [EXT_DIR],
  userDataDir,
  defaultViewport: { width: 1280, height: 800 }
});

try {
  const swTarget = await browser.waitForTarget((t) => t.type() === "service_worker", { timeout: 15000 });
  const extId = new URL(swTarget.url()).host;
  const sw = await swTarget.worker();
  await sw.evaluate(() =>
    chrome.storage.local.set({ curfewStart: 3, curfewEnd: 3, hourlyRate: 20, currency: "$", trackedTrials: [], coolingVault: [] })
  );

  const shot = async (url, name, prep) => {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 800 });
    await page.goto(url, { waitUntil: "load" });
    await sleep(1200);
    if (prep) await prep(page);
    await page.screenshot({ path: path.join(OUT, name) });
    console.log(`saved ${name}`);
    return page;
  };
  const clickShadow = (page, sel) =>
    page.evaluate((s) => document.getElementById("impulse-shield-shadow-host")?.shadowRoot?.querySelector(s)?.click(), sel);

  const p1 = await shot(`${base}/sneaky-trial.html`, "screenshot-1-trap-card.png");
  await shot(`${base}/sneaky-trial.html`, "screenshot-2-pause-modal.png", async (page) => {
    await page.click("#trial-cta");
    await sleep(400);
  });
  await shot(`${base}/impulse-cart.html`, "screenshot-3-work-hours.png", async (page) => {
    await clickShadow(page, "#audit-fineprint-btn");
    await sleep(600);
  });
  await clickShadow(p1, "#save-reminder-btn");
  const cart = await browser.newPage();
  await cart.goto(`${base}/impulse-cart.html`);
  await sleep(1200);
  await clickShadow(cart, "#save-vault-btn");
  await sleep(600);
  await shot(`chrome-extension://${extId}/dashboard.html`, "screenshot-4-dashboard.png");

  // Small promo tile 440x280.
  const tile = await browser.newPage();
  await tile.setViewport({ width: 440, height: 280 });
  const icon = fs.readFileSync(path.join(EXT_DIR, "icons", "icon128.png")).toString("base64");
  await tile.setContent(`<!doctype html><html><body style="margin:0;width:440px;height:280px;display:flex;align-items:center;gap:22px;padding:0 30px;box-sizing:border-box;background:linear-gradient(135deg,#0f172a,#134e4a);font-family:Segoe UI,Roboto,sans-serif;color:#f8fafc">
    <img src="data:image/png;base64,${icon}" width="96" height="96">
    <div><div style="font-size:26px;font-weight:800;line-height:1.15">Impulse Shield</div>
    <div style="margin-top:8px;font-size:15px;color:#a7f3d0;line-height:1.35">Spot sneaky free trials.<br>See prices in work hours.<br>Pause before you buy.</div></div>
  </body></html>`);
  await tile.screenshot({ path: path.join(OUT, "promo-small-440x280.png") });
  console.log("saved promo-small-440x280.png");
} finally {
  await browser.close();
  server.close();
  fs.rmSync(userDataDir, { recursive: true, force: true });
}
