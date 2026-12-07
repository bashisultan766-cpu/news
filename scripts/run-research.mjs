/**
 * Start the persistent FastAPI research engine with the service venv.
 * Next.js proxies to this process via NEWS_ENGINE_URL.
 */

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const serviceDir = path.join(root, "services", "research-engine");
const venvDir = path.join(serviceDir, ".venv");
const python =
  process.platform === "win32"
    ? path.join(venvDir, "Scripts", "python.exe")
    : path.join(venvDir, "bin", "python");

if (!existsSync(python)) {
  console.error("The research engine venv is missing.");
  console.error("Run `npm run research:setup` first.");
  process.exit(1);
}

const port = process.env.RESEARCH_ENGINE_PORT || process.env.PORT_RESEARCH || "8001";
const host = process.env.RESEARCH_ENGINE_HOST || "127.0.0.1";

console.log(`Starting research engine on http://${host}:${port}`);

const child = spawn(
  python,
  ["-m", "uvicorn", "main:app", "--host", host, "--port", port],
  {
    cwd: serviceDir,
    stdio: "inherit",
    env: { ...process.env, PYTHONUNBUFFERED: "1" },
  },
);

child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exit(code ?? 0);
});

function stopChild(signal = "SIGTERM") {
  if (!child.killed) {
    try {
      child.kill(signal);
    } catch {
      // Ignore child exit race during teardown.
    }
  }
}

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => stopChild(signal));
}

process.on("message", (message) => {
  if (message === "shutdown") stopChild("SIGTERM");
});

process.on("disconnect", () => stopChild("SIGTERM"));
