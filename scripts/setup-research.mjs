/**
 * One-time setup for the persistent research engine.
 *
 * Prefers Python 3.11 because crawl4ai does not yet ship wheels for 3.14.
 * Creates services/research-engine/.venv and installs requirements.txt.
 *
 *   npm run research:setup
 *   npm run research:setup -- --with-browser
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const serviceDir = path.join(root, "services", "research-engine");
const venvDir = path.join(serviceDir, ".venv");
const withBrowser = process.argv.includes("--with-browser");

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: serviceDir,
    stdio: "inherit",
    shell: false,
    ...options,
  });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

function probe(command, args) {
  const result = spawnSync(command, args, { cwd: serviceDir, encoding: "utf8", shell: false });
  if (result.status !== 0) return null;
  return `${result.stdout || ""}${result.stderr || ""}`.trim();
}

function venvPython() {
  return process.platform === "win32"
    ? path.join(venvDir, "Scripts", "python.exe")
    : path.join(venvDir, "bin", "python");
}

console.log("Brand Forge · research engine setup");
console.log(`service: ${serviceDir}`);

if (!existsSync(serviceDir)) {
  console.error("The research service directory is missing.");
  process.exit(1);
}

let selected = null;
if (process.env.PYTHON) {
  const version = probe(process.env.PYTHON, ["--version"]);
  if (version) selected = { command: process.env.PYTHON, args: [], version };
}

const candidates =
  process.platform === "win32"
    ? [
        { command: "py", args: ["-3.11"] },
        { command: "py", args: ["-3.12"] },
        { command: "python", args: [] },
        { command: "python3.11", args: [] },
      ]
    : [
        { command: "python3.11", args: [] },
        { command: "python3.12", args: [] },
        { command: "python3", args: [] },
        { command: "python", args: [] },
      ];

if (!selected) {
  for (const candidate of candidates) {
    const version = probe(candidate.command, [...candidate.args, "--version"]);
    if (version) {
      selected = { ...candidate, version };
      break;
    }
  }
}

if (!selected) {
  console.error("No Python interpreter was found. Install Python 3.11 and retry.");
  process.exit(1);
}

console.log(`python: ${selected.version} (${[selected.command, ...selected.args].join(" ")})`);
const match = /(\d+)\.(\d+)/.exec(selected.version);
if (match) {
  const major = Number(match[1]);
  const minor = Number(match[2]);
  if (major < 3 || (major === 3 && minor < 10)) {
    console.error("Python 3.10+ is required (3.11 recommended for crawl4ai).");
    process.exit(1);
  }
  if (major === 3 && minor >= 14) {
    console.warn("Python 3.14 detected. crawl4ai may be unavailable; the httpx fallback will be used.");
  }
}

if (!existsSync(venvPython())) {
  console.log("Creating virtual environment …");
  const status = run(selected.command, [...selected.args, "-m", "venv", venvDir]);
  if (status !== 0) process.exit(status);
} else {
  console.log("Virtual environment already exists.");
}

console.log("Installing Python requirements (this can take a few minutes) …");
let status = run(venvPython(), ["-m", "pip", "install", "--upgrade", "pip"]);
if (status !== 0) {
  console.warn("pip upgrade failed; continuing with the existing pip.");
}
status = run(venvPython(), ["-m", "pip", "install", "-r", "requirements.txt"]);
if (status !== 0) {
  console.error("Dependency installation failed.");
  process.exit(status);
}

if (withBrowser) {
  const setupCommand =
    process.platform === "win32"
      ? path.join(venvDir, "Scripts", "crawl4ai-setup.exe")
      : path.join(venvDir, "bin", "crawl4ai-setup");
  if (existsSync(setupCommand)) {
    console.log("Installing the Crawl4AI browser runtime …");
    const browserStatus = run(setupCommand, []);
    if (browserStatus !== 0) {
      console.warn("Crawl4AI browser setup failed; the httpx extractor remains available.");
    }
  } else {
    console.warn("crawl4ai-setup was not found; skipping browser installation.");
  }
}

mkdirSync(path.join(root, "data", "news-revamp"), { recursive: true });
console.log("");
console.log("Research engine is ready.");
console.log("  npm run research:serve   # start on http://127.0.0.1:8001");
console.log("  npm run dev:all          # Next.js + research engine");
if (!withBrowser) {
  console.log("  npm run research:setup -- --with-browser   # optional Crawl4AI browser runtime");
}
