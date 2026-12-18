# Privacy Policy — Sneaky-Trap & Impulse Shield

_Last updated: December 18, 2026_

Sneaky-Trap & Impulse Shield ("the extension") helps you spot hidden subscription traps, see prices as hours of work, pause impulse purchases and remember to cancel free trials.

## What the extension reads

To find traps, the extension reads the text, button labels and checkboxes of the web pages you visit. **This analysis runs entirely inside your browser.** Page content is not stored, logged or sent to the developer or any third party.

## What the extension stores

These items are saved only on your device, in Chrome's local extension storage (`chrome.storage.local`):

- Your settings: currency, hourly pay, late-night hours, pause mode and trusted-site list.
- Trial reminders you save: page title, page address, price label and charge date.
- Cooling-Off Vault items you save: page title, page address, price and the trap names found.
- Your optional Google Gemini API key, if you enter one.

A short-lived scan result for each open tab is kept in session storage. It is used to show the toolbar badge and is deleted when the tab or browser closes.

The developer has no server and cannot see any of this data. To delete it all, remove the extension or clear the items on the Dashboard.

## Optional AI fine-print audit (Google Gemini)

The extension makes no network requests by default. Only when **both** of these are true:

1. you have entered your own Gemini API key in Dashboard Settings, **and**
2. you click **"Deep-Read Fine Print"** on a page,

the extension sends that page's title, address and a fine-print excerpt (up to 3,500 characters) to the Google Gemini API (`generativelanguage.googleapis.com`), using your key. Google handles that request under its own terms and privacy policy: https://policies.google.com/privacy. Without a key, the fine-print audit runs fully offline.

## What the extension does not do

- It does not collect personal or financial information, passwords, or payment details.
- It does not track browsing history, use analytics or show ads.
- It does not sell or transfer user data to third parties, or use it for purposes unrelated to its single purpose.
- It does not use data to decide creditworthiness or for lending.

## Permissions

| Permission | Why it is needed |
|---|---|
| Content script on all sites | Detect trial traps and checkout prices on whatever shopping page you open. |
| `storage` | Save your settings, reminders and vault on your device. |
| `alarms` | Fire cancel reminders 48 hours and 24 hours before a trial bills. |
| `notifications` | Show those reminders as desktop notifications. |
| `activeTab` | Show the current tab's scan result in the toolbar popup. |
| Host access to `generativelanguage.googleapis.com` | Only for the optional Gemini fine-print audit described above. |

## Contact

Questions about this policy: madhveshkanjariya@gmail.com
