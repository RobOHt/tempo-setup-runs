// Runs Tempo's documented setup prompt through Claude Code, unattended, on a
// fresh copy of each app, and keeps everything needed to score it afterwards.
//
//   node harness/run.ts --model claude-sonnet-5-6 --rep 1 --jobs 4 [app ...]
//   node harness/run.ts --hint --rep 1 uptime-kuma chatwoot movies chat-ui astro-paper
//
// --hint is the second arm: the same prompt plus one sentence that names the
// framework guide the Tempo CLI already ships.
// Needs `claude` signed in, and app copies made by harness/prepare.ts.
import { spawn, spawnSync } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { installedTempo, makeHome, runEnv } from "./env.ts";
import type { App, RunMeta } from "./types.ts";

const ROOT = resolve(import.meta.dirname, "..");
const RUNS = process.env.RUNS_DIR ?? join(ROOT, "runs");

/** Word for word from the README of @tempo-ai/cli, "Set up with an agent". */
export const PROMPT =
  "Set up Tempo using https://www.tempo.new/install, then create a teaser canvas.";

/** Tempo's own guide for each framework that is not React. */
const GUIDES: Record<string, string> = {
  vue: "tempo-canvas-framework-vue-nuxt",
  svelte: "tempo-canvas-framework-svelte",
  astro: "tempo-canvas-framework-astro",
};

export function promptFor(app: App, hint: boolean): string {
  if (!hint) return PROMPT;
  const guide = GUIDES[app.expect.ui];
  if (!guide) throw new Error(`${app.id} uses ${app.expect.ui}, which has no separate guide`);
  return `${PROMPT} Before you write the canvas, read \`tempo call get_guide --input '{"topic":"${guide}"}'\`.`;
}

const TIMEOUT_MS = 20 * 60_000;
const BUDGET_USD = "6";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    model: { type: "string", default: "claude-sonnet-5-6" },
    rep: { type: "string", default: "1" },
    jobs: { type: "string", default: "4" },
    hint: { type: "boolean", default: false },
  },
});
const ARM = values.hint ? "-hint" : "";

const apps: App[] = JSON.parse(readFileSync(join(ROOT, "harness/apps.json"), "utf8"));
const chosen = positionals.length ? apps.filter((app) => positionals.includes(app.id)) : apps;
if (positionals.length !== 0 && chosen.length !== positionals.length)
  throw new Error(`Unknown app in: ${positionals.join(", ")}`);

const runDir = (app: App, model: string, rep: string) => join(RUNS, "results", app.id, `${model}${ARM}-${rep}`);

/**
 * Copies the prepared app for one run. All copies happen before the first agent
 * starts, so no run is timed while the disk is busy with another one's files.
 * -c makes an APFS clone, which shares blocks with the original.
 */
function copyApp(app: App, model: string, rep: string): boolean {
  const dir = runDir(app, model, rep);
  if (existsSync(join(dir, "meta.json"))) return false;
  if (!existsSync(join(RUNS, "prepared", `${app.id}.ready`))) {
    console.log(`${app.id}: not prepared, skipped`);
    return false;
  }
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const copy = spawnSync("cp", ["-cR", join(RUNS, "prepared", app.id), join(dir, app.id)], { encoding: "utf8" });
  if (copy.status !== 0) throw new Error(`${app.id}: copy failed ${copy.stderr}`);
  makeHome(dir);
  return true;
}

async function runOne(app: App, model: string, rep: string): Promise<string> {
  const dir = runDir(app, model, rep);
  const repo = join(dir, app.id);
  const env = runEnv(app, RUNS, dir);
  const started = Date.now();
  const child = spawn(
    "claude",
    [
      "-p", promptFor(app, values.hint),
      "--model", model,
      "--output-format", "stream-json", "--verbose",
      // A classifier approves ordinary steps and refuses risky ones. That is the
      // closest unattended stand-in for a person reading each request.
      "--permission-mode", "auto",
      "--setting-sources", "project",
      "--strict-mcp-config",
      "--no-session-persistence",
      "--max-budget-usd", BUDGET_USD,
    ],
    { cwd: repo, env: { ...env, CLAUDE_ENV_FILE: join(dir, "env.sh") }, stdio: ["ignore", "pipe", "pipe"] },
  );

  const out = createWriteStream(join(dir, "stream.jsonl"));
  createInterface({ input: child.stdout }).on("line", (line) => {
    // The stream carries no clock of its own for every event, so stamp arrival.
    out.write(`{"at":${Date.now()},"event":${line}}\n`);
  });
  let stderr = "";
  child.stderr.on("data", (chunk) => (stderr += chunk));
  const timer = setTimeout(() => child.kill("SIGTERM"), TIMEOUT_MS);
  const code = await new Promise<number | null>((done) => child.on("close", done));
  clearTimeout(timer);
  const ms = Date.now() - started;
  await new Promise((done) => out.end(done));

  // Stop only what this run started. Other runs have their own project path.
  const tempo = installedTempo(dir);
  if (tempo)
    spawnSync(tempo, ["canvas", "preview", "stop", "--project"], { cwd: repo, env: { ...env, HOME: join(dir, "home") } });
  const meta: RunMeta = {
    app: app.id,
    model,
    hint: values.hint,
    rep: Number(rep),
    started,
    ms,
    exit: code,
    timedOut: ms >= TIMEOUT_MS,
    stderr: stderr.slice(0, 2000),
  };
  writeFileSync(join(dir, "meta.json"), JSON.stringify(meta, null, 2));
  return `${app.id}${ARM} ${rep}: exit ${code} in ${Math.round(ms / 1000)}s`;
}

const queue = chosen.filter((app) => copyApp(app, values.model, values.rep));
console.log(`starting ${queue.length} runs, ${values.jobs} at a time`);
await Promise.all(
  Array.from({ length: Number(values.jobs) }, async () => {
    for (let app = queue.shift(); app; app = queue.shift()) console.log(await runOne(app, values.model, values.rep));
  }),
);
