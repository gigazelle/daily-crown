// Starts the Worker locally on a free port, checks it responds, then shuts it
// down with all of Wrangler's child processes.
//   npm run smoke
// Checks: health page, unsigned interaction rejected (401), unknown path (404),
// and one cron tick. Uses the local D1 (migrated first). If the local database
// has servers configured, the cron tick polls them with the real bot token.
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import net, { type AddressInfo } from "node:net";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const wrangler = path.join(root, "node_modules", "wrangler", "bin", "wrangler.js");

/** A port nothing is listening on (the OS picks it), so we never hit another local server. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => resolve(port));
    });
  });
}

/** Stops Wrangler and the node/workerd processes it spawned. */
function stop(child: ChildProcess): void {
  if (child.pid === undefined || child.exitCode !== null) return;
  try {
    if (process.platform === "win32") execFileSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    else process.kill(-child.pid, "SIGTERM");
  } catch {
    // already gone
  }
}

console.log("Migrating the local database…");
execFileSync(process.execPath, [wrangler, "d1", "migrations", "apply", "daily-crown", "--local"], {
  cwd: root,
  stdio: ["ignore", "ignore", "inherit"],
});

const port = await freePort();
const base = `http://127.0.0.1:${port}`;
console.log(`Starting the Worker on ${base}…`);
const child = spawn(process.execPath, [wrangler, "dev", "--test-scheduled", "--port", String(port), "--ip", "127.0.0.1"], {
  cwd: root,
  stdio: ["ignore", "pipe", "pipe"],
  detached: process.platform !== "win32", // own process group, so stop() can kill the tree
});
let log = "";
child.stdout!.on("data", (d) => (log += d));
child.stderr!.on("data", (d) => (log += d));
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => (stop(child), process.exit(1)));

const results: { name: string; ok: boolean; detail: string }[] = [];
try {
  const deadline = Date.now() + 90_000;
  while (!/Ready on/.test(log)) {
    if (child.exitCode !== null) throw new Error(`wrangler dev exited early:\n${log}`);
    if (Date.now() > deadline) throw new Error(`wrangler dev didn't start within 90s:\n${log}`);
    await new Promise((r) => setTimeout(r, 250));
  }

  const check = async (name: string, path: string, init: RequestInit, expect: (res: Response, body: string) => boolean) => {
    try {
      const res = await fetch(base + path, init);
      const body = await res.text();
      results.push({ name, ok: expect(res, body), detail: `${res.status} ${body.slice(0, 60).replace(/\s+/g, " ")}` });
    } catch (e) {
      results.push({ name, ok: false, detail: String(e) });
    }
  };

  await check("health page", "/", {}, (r, b) => r.status === 200 && b.includes("Daily Crown is running"));
  await check("unsigned interaction rejected", "/interactions", { method: "POST", body: '{"type":1}' }, (r) => r.status === 401);
  await check("unknown path", "/nope", {}, (r) => r.status === 404);
  await check("cron tick", "/__scheduled?cron=*/15+*+*+*+*", {}, (r, b) => r.status === 200 && b.includes("Ran scheduled event"));

  // The scheduled handler logs its outcome; give the log a moment to arrive.
  await new Promise((r) => setTimeout(r, 1000));
  const dispatched = /dispatch \{[^}]*\}/.exec(log)?.[0];
  results.push({ name: "cron dispatched", ok: Boolean(dispatched), detail: dispatched ?? "no dispatch line in the log" });
  const errors = log.split("\n").filter((l) => /\b(Error|Uncaught|✘)\b/.test(l));
  results.push({ name: "no errors logged", ok: errors.length === 0, detail: errors.slice(0, 3).join(" | ") || "none" });
} catch (e) {
  results.push({ name: "start wrangler dev", ok: false, detail: (e as Error).message });
} finally {
  stop(child);
}

for (const r of results) console.log(`${r.ok ? "✓" : "✗"} ${r.name.padEnd(30)} ${r.detail}`);
const failed = results.filter((r) => !r.ok).length;
console.log(failed ? `\n${failed} check(s) failed.` : "\nAll checks passed. Wrangler has been stopped.");
process.exit(failed ? 1 : 0);
