/**
 * Dev startup script for RedirectGenius AI
 *
 * Flow:
 * 1. Kill stale processes on VITE_PORT
 * 2. Start Cloudflare tunnel -> wait for HTTPS URL
 * 3. Patch shopify.app.toml + .env with real tunnel URL
 * 4. Start Vite dev server on VITE_PORT (PORT env var passed explicitly)
 * 5. Start shopify app dev --tunnel-url <url>:SHOPIFY_PORT
 *    (Shopify CLI proxy uses SHOPIFY_PORT — separate from Vite — no conflict)
 */

import { spawn, execSync } from "child_process";
import { existsSync, readFileSync, writeFileSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import http from "http";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const TOML = resolve(ROOT, "shopify.app.toml");
const ENV  = resolve(ROOT, ".env");

const VITE_PORT    = 3000;  // Cloudflare tunnel → Vite
const SHOPIFY_PORT = 59000; // Shopify CLI proxy (separate, no conflict)

// ── Load .env into process.env ───────────────────────────────────────────────
function loadEnv() {
  try {
    const raw = readFileSync(ENV, "utf8");
    for (const line of raw.split("\n")) {
      const m = line.match(/^([A-Z_][A-Z0-9_]*)="?([^"]*)"?$/);
      if (m) process.env[m[1]] = m[2];
    }
  } catch {}
}
loadEnv();

// ── Step 0: Kill stale processes ──────────────────────────────────────────────
function killPort(port) {
  try {
    const out = execSync(`netstat -ano | findstr ":${port} "`, { encoding: "utf8", shell: true });
    const pids = [...new Set((out.match(/\d+$/gm) || []))];
    for (const pid of pids) {
      try { execSync(`taskkill /F /PID ${pid}`, { shell: true, stdio: "ignore" }); } catch {}
    }
    if (pids.length) console.log(`[dev] Cleared port ${port} (PIDs: ${pids.join(", ")})`);
  } catch {}
}

console.log("[dev] Cleaning up stale processes...");
killPort(VITE_PORT);
killPort(SHOPIFY_PORT);
console.log("[dev] Done\n");

// ── Find cloudflared ────────────────────────────────────────────────────────
const CLOUDFLARED =
  existsSync("C:\\Program Files (x86)\\cloudflared\\cloudflared.exe")
    ? "C:\\Program Files (x86)\\cloudflared\\cloudflared.exe"
    : "cloudflared";

console.log(`[dev] cloudflared: ${CLOUDFLARED}`);
console.log("[dev] Starting Cloudflare tunnel (please wait ~15s)...\n");

// ── 1. Start tunnel → forwards to Vite ─────────────────────────────────────
const tunnel = spawn(CLOUDFLARED, ["tunnel", "--url", `http://localhost:${VITE_PORT}`], {
  stdio: ["ignore", "pipe", "pipe"],
  shell: false,
});

const tunnelUrl = await new Promise((resolve, reject) => {
  let buf = "";

  const onData = (data) => {
    const text = data.toString();
    buf += text;
    text.split("\n").forEach((line) => {
      if (line.trim()) console.log(`[tunnel] ${line.trim()}`);
    });
    const m = buf.match(/https:\/\/\S+\.trycloudflare\.com/);
    if (m) resolve(m[0].trim());
  };

  tunnel.stdout.on("data", onData);
  tunnel.stderr.on("data", onData);
  tunnel.on("exit", (code) => { if (code !== 0) reject(new Error(`cloudflared exited with code ${code}`)); });
  setTimeout(() => reject(new Error("Timed out waiting for tunnel URL")), 90_000);
});

console.log(`\n[dev] Tunnel ready: ${tunnelUrl}\n`);

// ── 2. Patch shopify.app.toml ───────────────────────────────────────────────
let toml = readFileSync(TOML, "utf8");
toml = toml.replace(/application_url\s*=\s*"[^"]*"/, `application_url = "${tunnelUrl}"`);
toml = toml.replace(
  /redirect_urls\s*=\s*\[[^\]]*\]/s,
  `redirect_urls = [\n  "${tunnelUrl}/auth/callback",\n  "${tunnelUrl}/auth/shopify/callback",\n  "${tunnelUrl}/api/auth/callback"\n]`
);
toml = toml.replace(
  /(\[app_proxy\]\s*\n)url\s*=\s*"[^"]*"/,
  `$1url = "${tunnelUrl}/api/track-404"`
);
writeFileSync(TOML, toml);
console.log("[dev] shopify.app.toml updated");

// ── 3. Patch .env ───────────────────────────────────────────────────────────
let envFile = readFileSync(ENV, "utf8");
if (/^SHOPIFY_APP_URL=/m.test(envFile)) {
  envFile = envFile.replace(/^SHOPIFY_APP_URL=.*$/m, `SHOPIFY_APP_URL="${tunnelUrl}"`);
} else {
  envFile += `\nSHOPIFY_APP_URL="${tunnelUrl}"\n`;
}
writeFileSync(ENV, envFile);
process.env.SHOPIFY_APP_URL = tunnelUrl;
console.log("[dev] .env updated\n");

// ── 4. Start Vite ───────────────────────────────────────────────────────────
console.log("[dev] Starting Vite dev server...\n");

const vite = spawn("npx", ["remix", "vite:dev"], {
  stdio: "inherit",
  shell: true,
  cwd: ROOT,
  env: { ...process.env, PORT: String(VITE_PORT), SHOPIFY_APP_URL: tunnelUrl },
});

// Wait for Vite to be ready
await new Promise((resolve) => {
  const check = () => {
    const req = http.get(`http://localhost:${VITE_PORT}`, (res) => {
      res.resume();
      console.log(`\n[dev] Vite ready on port ${VITE_PORT}`);
      resolve();
    });
    req.on("error", () => setTimeout(check, 1000));
    req.end();
  };
  setTimeout(check, 3000);
});

// ── 5. Start Shopify CLI ────────────────────────────────────────────────────
console.log("[dev] Starting Shopify CLI...\n");

const shopify = spawn(
  "shopify",
  ["app", "dev", "--tunnel-url", `${tunnelUrl}:${SHOPIFY_PORT}`],
  {
    stdio: "inherit",
    shell: true,
    cwd: ROOT,
    env: { ...process.env, PORT: String(VITE_PORT), SHOPIFY_APP_URL: tunnelUrl },
  }
);

// ── Cleanup ─────────────────────────────────────────────────────────────────
function cleanup() {
  try { vite.kill(); } catch {}
  try { tunnel.kill(); } catch {}
  try { execSync(`taskkill /F /T /PID ${shopify.pid}`, { shell: true, stdio: "ignore" }); } catch {
    try { shopify.kill(); } catch {}
  }
  process.exit(0);
}

process.on("SIGINT",  cleanup);
process.on("SIGTERM", cleanup);
vite.on("exit",    (c) => { if (c) { console.error(`[vite] exited ${c}`);    cleanup(); } });
shopify.on("exit", (c) => { if (c) { console.error(`[shopify] exited ${c}`); cleanup(); } });
