# Chrome Web Store listing — copy and paste

## Package
Upload `dist/impulse-shield-1.0.0.zip` (build it with `npm run package`).

## Name
Sneaky-Trap & Impulse Shield

## Summary (max 132 characters)
A calm companion that spots sneaky free-trial traps, translates prices into work hours, and helps you pause before impulse buys.

## Category
Shopping

## Language
English

## Description
Free trials that quietly turn into monthly charges. "$0 due today" with the real price buried in grey text. Add-ons ticked for you. Countdown timers pushing you to rush. Impulse Shield spots these tricks while you shop and gives you a calm moment to decide.

WHAT IT DOES
• Spots sneaky trial traps: auto-renewals, "$0 today" offers, hard-to-cancel rules, lock-in contracts and cancellation fees, extra checkout fees, monthly prices that are actually billed yearly, fake urgency, guilt-trip opt-out buttons and pre-ticked paid add-ons.
• Shows prices in hours of your work: enter your hourly take-home pay, and "$142.99" becomes "7h 9m of your work". Works with $, €, £ and ₹.
• Pause & Think: when you click "Start Free Trial", "Subscribe" or "Place Order" on a risky page or late at night, a short 5-second pause asks you to take a breath first. You can continue, wait until tomorrow, or continue with a cancel reminder set.
• 1-click cancel reminders: save a trial and get desktop alerts 48 hours and 24 hours before it bills. Export any deadline to Google, Apple or Outlook Calendar (.ics).
• Cooling-Off Vault: park a purchase overnight, then mark it "Dodged" to see how much money you saved.
• Fine-print reader: pulls the important billing and cancellation clauses out of long terms. Optionally, add your own Google Gemini API key for a plain-English AI summary.

PRIVATE BY DESIGN
• All page analysis runs inside your browser.
• Your data stays on your device. No account, no analytics, no ads.
• Nothing leaves your computer unless you add your own Gemini key and click "Deep-Read Fine Print".
• Trusted-sites list: turn the shield off on sites you trust.

## Single purpose (Privacy practices tab)
Helps users avoid unwanted subscription charges and impulse purchases by detecting deceptive checkout and free-trial patterns on web pages, showing prices as work hours, and reminding them to cancel trials.

## Permission justifications (Privacy practices tab)
- **Host permissions / content script on all sites:** Subscription traps can appear on any shopping or sign-up page, so the content script reads page text locally to detect them. No page data leaves the browser.
- **storage:** Saves the user's settings, trial reminders and Cooling-Off Vault on the device.
- **alarms:** Schedules cancel reminders 48 hours and 24 hours before a saved trial bills.
- **notifications:** Shows those cancel reminders as desktop notifications.
- **activeTab:** Lets the toolbar popup show the scan result for the tab the user is looking at.
- **generativelanguage.googleapis.com:** Used only for the optional fine-print summary when the user has entered their own Gemini API key and clicks "Deep-Read Fine Print".
- **Remote code:** No. All code ships in the package.

## Data usage disclosures (Privacy practices tab)
Tick **Website content** only (page text is analysed locally; a fine-print excerpt goes to Google Gemini only when the user opts in with their own key).
Certify all three: not sold to third parties, not used for unrelated purposes, not used for creditworthiness or lending.

## Privacy policy URL
Host `store/PRIVACY_POLICY.md` publicly (e.g. GitHub Pages or a Gist) and paste its URL. Add your support email to it first.

## Graphics (in `store/assets/`)
- Screenshots 1280×800: `screenshot-1-trap-card.png`, `screenshot-2-pause-modal.png`, `screenshot-3-work-hours.png`, `screenshot-4-dashboard.png`
- Small promo tile 440×280: `promo-small-440x280.png`
- Store icon 128×128: `extension/icons/icon128.png`
