/**
 * Builds the GitHub Pages site into _site/:
 *   site/*               landing page + styles
 *   store/assets/*.png   screenshots  -> assets/
 *   extension/icons      icons        -> assets/
 *   demo/                live demo playground -> demo/
 *   store/PRIVACY_POLICY.md -> privacy.html
 *
 *   node scripts/build-site.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "_site");
const REPO_URL = "https://github.com/MK-146/impulse-shield";

const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, "extension", "manifest.json"), "utf8"));
const ZIP_URL = `${REPO_URL}/releases/download/v${version}/impulse-shield-${version}.zip`;

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, "assets"), { recursive: true });

const fill = (html) =>
  html.replaceAll("__VERSION__", version).replaceAll("__REPO_URL__", REPO_URL).replaceAll("__ZIP_URL__", ZIP_URL);

for (const name of fs.readdirSync(path.join(ROOT, "site"))) {
  const src = path.join(ROOT, "site", name);
  const dest = path.join(OUT, name);
  if (name.endsWith(".html")) fs.writeFileSync(dest, fill(fs.readFileSync(src, "utf8")));
  else fs.copyFileSync(src, dest);
}

for (const name of fs.readdirSync(path.join(ROOT, "store", "assets"))) {
  fs.copyFileSync(path.join(ROOT, "store", "assets", name), path.join(OUT, "assets", name));
}
for (const name of ["icon48.png", "icon128.png"]) {
  fs.copyFileSync(path.join(ROOT, "extension", "icons", name), path.join(OUT, "assets", name));
}

fs.cpSync(path.join(ROOT, "demo"), path.join(OUT, "demo"), { recursive: true });
// Give the demo pages the site icon (otherwise browsers request a missing /favicon.ico).
for (const name of fs.readdirSync(path.join(OUT, "demo")).filter((n) => n.endsWith(".html"))) {
  const file = path.join(OUT, "demo", name);
  const html = fs.readFileSync(file, "utf8");
  if (!/rel="icon"/.test(html)) {
    fs.writeFileSync(file, html.replace("</head>", '  <link rel="icon" type="image/png" href="../assets/icon48.png" />\n</head>'));
  }
}

// --- Minimal Markdown -> HTML for the privacy policy (headings, lists, tables, bold, code, links).
function escapeHtml(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
function inline(s) {
  return escapeHtml(s)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/_([^_]+)_/g, "<em>$1</em>")
    .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '<a href="$2">$1</a>')
    .replace(/(^|[\s(])(https?:\/\/[^\s<)]+?)([.,;:]?)(?=\s|$|\))/g, '$1<a href="$2">$2</a>$3')
    .replace(/([\w.+-]+@[\w-]+\.[\w.]+)/g, '<a href="mailto:$1">$1</a>');
}
function markdownToHtml(md) {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    const h = line.match(/^(#{1,3})\s+(.*)$/);
    if (h) {
      out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`);
      i++;
      continue;
    }
    if (line.startsWith("|")) {
      const rows = [];
      while (i < lines.length && lines[i].startsWith("|")) rows.push(lines[i++]);
      const cells = (r) => r.replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      const [head, , ...body] = rows;
      out.push(
        `<table><thead><tr>${cells(head).map((c) => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>` +
          body.map((r) => `<tr>${cells(r).map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`).join("") +
          "</tbody></table>"
      );
      continue;
    }
    const listMatch = line.match(/^(\s*)(-|\d+\.)\s+/);
    if (listMatch) {
      const ordered = /\d/.test(listMatch[2]);
      const items = [];
      while (i < lines.length && /^(\s*)(-|\d+\.)\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^(\s*)(-|\d+\.)\s+/, ""));
        i++;
      }
      const tag = ordered ? "ol" : "ul";
      out.push(`<${tag}>${items.map((it) => `<li>${inline(it)}</li>`).join("")}</${tag}>`);
      continue;
    }
    const para = [];
    while (i < lines.length && lines[i].trim() && !/^(#|\||\s*-\s|\s*\d+\.\s)/.test(lines[i])) para.push(lines[i++]);
    out.push(`<p>${inline(para.join(" "))}</p>`);
  }
  return out.join("\n");
}

const policyHtml = markdownToHtml(fs.readFileSync(path.join(ROOT, "store", "PRIVACY_POLICY.md"), "utf8"));
const indexHtml = fs.readFileSync(path.join(OUT, "index.html"), "utf8");
const header = indexHtml
  .slice(indexHtml.indexOf('<header class="nav">'), indexHtml.indexOf("</header>") + 9)
  .replaceAll('href="#', 'href="./#');
const footer = indexHtml.slice(indexHtml.indexOf('<footer class="footer">'), indexHtml.indexOf("</footer>") + 9);
fs.writeFileSync(
  path.join(OUT, "privacy.html"),
  `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Privacy Policy · Impulse Shield</title>
  <link rel="icon" type="image/png" href="assets/icon48.png" />
  <link rel="stylesheet" href="style.css" />
</head>
<body>
  ${header}
  <main class="doc">
${policyHtml}
  </main>
  ${footer}
</body>
</html>
`
);

fs.writeFileSync(path.join(OUT, ".nojekyll"), "");
const count = fs.readdirSync(OUT, { recursive: true }).length;
console.log(`Built _site/ (${count} entries) for v${version}`);
