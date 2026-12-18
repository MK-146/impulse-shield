/**
 * Builds the Chrome Web Store upload: dist/impulse-shield-<version>.zip
 * with manifest.json at the zip root.
 *
 *   npm run package
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXT_DIR = path.join(ROOT, "extension");
const DIST = path.join(ROOT, "dist");

const manifest = JSON.parse(fs.readFileSync(path.join(EXT_DIR, "manifest.json"), "utf8"));

// Every file the manifest and pages reference must exist.
const required = [
  manifest.background.service_worker,
  manifest.action.default_popup,
  manifest.options_page,
  ...Object.values(manifest.icons),
  ...Object.values(manifest.action.default_icon),
  ...manifest.content_scripts.flatMap((c) => c.js)
];
for (const rel of required) {
  if (!fs.existsSync(path.join(EXT_DIR, rel))) {
    console.error(`Missing file referenced by manifest: ${rel}`);
    process.exit(1);
  }
}

// Refuse to ship stray files (editor backups, secrets, OS junk).
const stray = [];
(function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (/^\.|\.(map|log|bak|tmp|zip)$|^Thumbs\.db$|\.env/i.test(entry.name)) stray.push(full);
  }
})(EXT_DIR);
if (stray.length) {
  console.error(`Remove these files before packaging:\n${stray.join("\n")}`);
  process.exit(1);
}

fs.mkdirSync(DIST, { recursive: true });
const out = path.join(DIST, `impulse-shield-${manifest.version}.zip`);
fs.rmSync(out, { force: true });

if (process.platform === "linux") {
  execFileSync("zip", ["-r", "-X", out, "."], { cwd: EXT_DIR, stdio: "inherit" });
} else {
  // bsdtar (bundled with Windows 10+ and macOS) writes zip with -a.
  // On Windows call System32's bsdtar directly: Git Bash's GNU tar cannot write zip.
  const tarBin =
    process.platform === "win32"
      ? path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe")
      : "tar";
  const entries = fs.readdirSync(EXT_DIR);
  execFileSync(tarBin, ["-a", "-c", "-f", out, ...entries], { cwd: EXT_DIR, stdio: "inherit" });
}

const kb = (fs.statSync(out).size / 1024).toFixed(1);
console.log(`Built ${path.relative(ROOT, out)} (${kb} KB), version ${manifest.version}`);
