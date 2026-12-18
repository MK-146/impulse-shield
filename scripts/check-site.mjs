/**
 * Smoke-checks the website: renders each page in Chrome, reports failed requests,
 * console errors, broken images and horizontal overflow, and saves screenshots.
 *
 *   node scripts/build-site.mjs && node scripts/check-site.mjs            # local _site/
 *   node scripts/check-site.mjs https://mk-146.github.io/impulse-shield   # live site
 *
 * Screenshots go to _site-check/. Env: CHROME_PATH if Chrome is not found.
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SITE = path.join(ROOT, "_site");
const OUT = path.join(ROOT, "_site-check");
const CHROME =
  process.env.CHROME_PATH ||
  [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome"
  ].find((p) => fs.existsSync(p));

let base = process.argv[2] ? process.argv[2].replace(/\/+$/, "") : null;
let server = null;
if (!base) {
  const types = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".png": "image/png" };
  server = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (p.endsWith("/")) p += "index.html";
    const file = path.join(SITE, p);
    if (!file.startsWith(SITE) || !fs.existsSync(file)) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
}

fs.mkdirSync(OUT, { recursive: true });
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true });
const problems = [];

const pages = [
  ["/", "home-desktop", 1280, 800],
  ["/", "home-mobile", 390, 844],
  ["/privacy.html", "privacy", 1280, 800],
  ["/demo/", "demo", 1280, 800]
];
for (const [url, name, width, height] of pages) {
  const page = await browser.newPage();
  page.on("console", (m) => m.type() === "error" && !/favicon/.test(m.text()) && problems.push(`${url} console: ${m.text()}`));
  page.on("response", (r) => r.status() >= 400 && !r.url().endsWith("favicon.ico") && problems.push(`${url} ${r.status()} ${r.url()}`));
  await page.setViewport({ width, height });
  await page.goto(base + url, { waitUntil: "networkidle0" });
  // Load lazy images before checking them.
  await page.evaluate(() => document.querySelectorAll('img[loading="lazy"]').forEach((i) => (i.loading = "eager")));
  await page.waitForNetworkIdle({ idleTime: 300 });
  const broken = await page.$$eval("img", (imgs) => imgs.filter((i) => !i.complete || i.naturalWidth === 0).map((i) => i.src));
  if (broken.length) problems.push(`${url} broken images: ${broken.join(", ")}`);
  if (await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)) {
    problems.push(`${name}: horizontal overflow`);
  }
  await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: name !== "demo" });
  await page.close();
}

await browser.close();
if (server) server.close();
console.log(problems.length ? `Problems:\n${problems.join("\n")}` : `OK: ${base} (screenshots in _site-check/)`);
process.exit(problems.length ? 1 : 0);
