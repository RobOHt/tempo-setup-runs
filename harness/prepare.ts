// Puts a pinned copy of each app, with its own dependencies installed, under
// $RUNS_DIR/prepared/<app>. That is the state a developer's checkout is in.
//
//   node harness/prepare.ts [app ...]
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { App } from "./types.ts";
import { appEnv } from "./env.ts";

const ROOT = resolve(import.meta.dirname, "..");
const RUNS = process.env.RUNS_DIR ?? join(ROOT, "runs");
const apps: App[] = JSON.parse(readFileSync(join(ROOT, "harness/apps.json"), "utf8"));
const only = process.argv.slice(2);

async function prepare(app: App): Promise<string> {
  const dir = join(RUNS, "prepared", app.id);
  const marker = join(RUNS, "prepared", `${app.id}.ready`);
  if (existsSync(marker)) return `${app.id}: ready`;
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
    for (const args of [
      ["init", "-q"],
      ["remote", "add", "origin", `https://github.com/${app.repo}.git`],
      ["fetch", "-q", "--depth", "1", "origin", app.sha],
      ["checkout", "-q", "-B", "main", "FETCH_HEAD"],
    ]) {
      const step = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
      if (step.status !== 0) return `${app.id}: git ${args[0]} failed: ${step.stderr.trim()}`;
    }
  }
  const [command, ...args] = app.prepare.command;
  let output = "";
  const child = spawn(command, args, {
    cwd: join(dir, app.prepare.dir),
    env: { ...appEnv(app, RUNS), CI: "1", HUSKY: "0" },
  });
  child.stdout.on("data", (chunk) => (output += chunk));
  child.stderr.on("data", (chunk) => (output += chunk));
  const code = await new Promise((done) => child.on("close", done));
  if (code !== 0) return `${app.id}: install exited ${code}\n${output.slice(-600)}`;
  const dirty = spawnSync("git", ["status", "--short"], { cwd: dir, encoding: "utf8" }).stdout.trim();
  if (dirty) return `${app.id}: install changed tracked files\n${dirty}`;
  writeFileSync(marker, `${app.sha}\n`);
  return `${app.id}: installed`;
}

const chosen = only.length ? apps.filter((app) => only.includes(app.id)) : apps;
const queue = [...chosen];
await Promise.all(
  Array.from({ length: 4 }, async () => {
    for (let app = queue.shift(); app; app = queue.shift()) console.log(await prepare(app));
  }),
);
