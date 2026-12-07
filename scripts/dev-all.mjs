/**
 * Start both Next.js dev server and the Python FastAPI research engine directly
 * via Node without spawning a shell (`cmd.exe`), so `npm run dev:all` works
 * reliably on Windows even when System32 is missing from PATH.
 */

import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const nextBin = path.join(root, "node_modules", "next", "dist", "bin", "next");
const researchScript = path.join(root, "scripts", "run-research.mjs");

if (!existsSync(nextBin)) {
  console.error("Next.js binary is missing at node_modules/next/dist/bin/next.");
  console.error("Run `npm install` first.");
  process.exit(1);
}

if (!existsSync(researchScript)) {
  console.error("Research launcher is missing at scripts/run-research.mjs.");
  process.exit(1);
}

function buildChildEnv() {
  const env = { ...process.env };
  if (process.platform === "win32") {
    const systemRoot = env.SystemRoot || env.WINDIR || "C:\\Windows";
    const system32 = path.join(systemRoot, "System32");
    const pathKey = Object.keys(env).find((key) => key.toLowerCase() === "path") || "PATH";
    const currentPath = env[pathKey] || "";
    const parts = currentPath.split(";").filter(Boolean);
    const hasSystem32 = parts.some(
      (entry) => entry.replace(/[\\/]+$/, "").toLowerCase() === system32.toLowerCase(),
    );
    if (!hasSystem32) {
      env[pathKey] = currentPath ? `${currentPath};${system32}` : system32;
    }
  }
  return env;
}

const childEnv = buildChildEnv();
const processes = [];
let shuttingDown = false;
let finalExitCode = 0;

function pipeWithPrefix(stream, target, prefix) {
  if (!stream) return;
  let remainder = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk) => {
    const text = remainder + chunk;
    const lines = text.split(/\r?\n/);
    remainder = lines.pop() ?? "";
    for (const line of lines) {
      target.write(`${prefix}${line}\n`);
    }
  });
  stream.on("end", () => {
    if (remainder) {
      target.write(`${prefix}${remainder}\n`);
      remainder = "";
    }
  });
}

function terminateTree(entry) {
  if (entry.exited) return;
  if (entry.child.connected) {
    try {
      entry.child.send("shutdown");
    } catch {
      // Ignore closed IPC channel.
    }
  }
  if (!entry.child.killed) {
    try {
      entry.child.kill("SIGTERM");
    } catch {
      // Ignore already-exited child errors during teardown.
    }
  }
}

function forceKillTree(entry) {
  if (entry.exited) return;
  if (process.platform === "win32" && entry.child.pid) {
    const systemRoot = process.env.SystemRoot || process.env.WINDIR || "C:\\Windows";
    const taskkill = path.join(systemRoot, "System32", "taskkill.exe");
    if (existsSync(taskkill)) {
      spawnSync(taskkill, ["/PID", String(entry.child.pid), "/T", "/F"], {
        stdio: "ignore",
        shell: false,
      });
      return;
    }
  }
  try {
    entry.child.kill("SIGKILL");
  } catch {
    // Ignore force-kill failure on exited child.
  }
}

function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  finalExitCode = exitCode;

  for (const entry of processes) {
    terminateTree(entry);
  }

  const timer = setTimeout(() => {
    for (const entry of processes) {
      forceKillTree(entry);
    }
    process.exit(finalExitCode);
  }, 3000);
  timer.unref();
}

function launch(name, colorAnsi, args) {
  const prefix = `${colorAnsi}[${name}]\x1b[0m `;
  const child = spawn(process.execPath, args, {
    cwd: root,
    env: childEnv,
    stdio: ["ignore", "pipe", "pipe", "ipc"],
    shell: false,
  });

  const entry = { name, child, exited: false };
  processes.push(entry);

  pipeWithPrefix(child.stdout, process.stdout, prefix);
  pipeWithPrefix(child.stderr, process.stderr, prefix);

  child.on("error", (err) => {
    entry.exited = true;
    process.stderr.write(`${prefix}Failed to start: ${err.message}\n`);
    shutdown(1);
  });

  child.on("exit", (code, signal) => {
    entry.exited = true;
    if (!shuttingDown) {
      const exitStatus = code ?? (signal ? 0 : 1);
      if (exitStatus !== 0) {
        process.stderr.write(`${prefix}exited with code ${exitStatus}\n`);
      }
      shutdown(exitStatus);
      return;
    }

    if (processes.every((item) => item.exited)) {
      process.exit(finalExitCode);
    }
  });
}

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => shutdown(0));
}

launch("next", "\x1b[36m", [nextBin, "dev", ...process.argv.slice(2)]);
launch("research", "\x1b[32m", [researchScript]);
