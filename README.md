# Sneaky-Trap & Impulse Shield (Chrome Extension · Manifest V3)

A local-first Chrome extension that spots sneaky free trials, translates checkout prices into real hours of your work, pauses late-night impulse buys, and tracks cancel reminders.

**Website and live demo:** https://mk-146.github.io/impulse-shield/

## Install (from a GitHub release)

1. Download `impulse-shield-<version>.zip` from the [latest release](https://github.com/MK-146/impulse-shield/releases/latest).
2. Unzip it into a folder you will keep (Chrome loads the extension from that folder, so do not delete it).
3. Open `chrome://extensions` and turn on **Developer mode** (top right).
4. Click **Load unpacked** and select the unzipped folder (the one that contains `manifest.json`).
5. Pin **Impulse Shield** from the puzzle-piece menu.

To update, unzip the new release over the same folder and click the reload icon on the extension's card. Chrome may show a "developer mode extensions" notice at startup; that is expected for extensions installed this way.

## Project Structure

- `extension/` — Load this folder directly in `chrome://extensions` (**Developer mode** → **Load unpacked**)
  - `manifest.json` — Extension ID card, permissions (`activeTab`, `storage`, `alarms`, `notifications`), and Gemini API host permission
  - `background.js` — Service worker for tab badges, trial alarms, desktop notifications, vault persistence, and optional Gemini audits
  - `content.js` — Isolated-world DOM scanner, Shadow DOM floating card, and capture-phase Pause & Think modal
  - `popup.html` / `popup.css` / `popup.js` — Quick toolbar status, work-hours calculator, and saved trial controls
  - `dashboard.html` / `dashboard.css` / `dashboard.js` — Full-tab Control Center, Cooling-Off Vault, `.ics` calendar export, allowlist, and settings
  - `engine/` — Pure testable logic modules (`trapAnalyzer.js`, `trialStore.js`, `vaultAndCalendar.js`, `finePrintAuditor.js`)
- `demo/` — Local trap playground (`index.html`, `sneaky-trial.html`, `impulse-cart.html`, `annual-illusion.html`, `calm-article.html`)
- `tests/` — Node unit tests, plus `tests/e2e/` real-Chrome end-to-end tests
- `scripts/` — `package.mjs` (store zip) and `store-assets.mjs` (screenshots)
- `store/` — Privacy policy, store listing copy and graphics
- `site/` — GitHub Pages landing page; `node scripts/build-site.mjs` builds `_site/` (deployed by `.github/workflows/pages.yml`)

## Quick Start

1. Open `chrome://extensions`, turn **Developer mode** ON, click **Load unpacked**, and select `extension/`.
2. Start the local demo server and visit `http://localhost:8765`:
   ```powershell
   python -m http.server 8765 --directory demo
   ```
3. Run the automated tests:
   ```powershell
   npm install
   npm test
   npm run test:e2e
   ```
   `npm test` runs the Node unit tests. `npm run test:e2e` loads the real extension into your installed Chrome (set `CHROME_PATH` if it is not found) and drives the demo pages, popup and dashboard.

## Publishing to the Chrome Web Store

1. `npm run package` builds `dist/impulse-shield-<version>.zip`.
2. `node scripts/store-assets.mjs` regenerates the screenshots and promo tile in `store/assets/`.
3. Paste the copy from `store/STORE_LISTING.md` into the developer dashboard.
4. Host `store/PRIVACY_POLICY.md` publicly and link it in the listing.

## License

[MIT](LICENSE) © 2026 Madhvesh Kanjariya
