// Scores finished runs from what is on disk, not from what the agent said.
//
//   node harness/score.ts [--jobs 3] [app ...]
//
// For each run it asks the unmodified Tempo CLI to validate the canvas and to
// photograph it, reads the canvas file, and lists every file the run changed.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { BLANK, flatnessOf } from "./blank.ts";
import { installedTempo, runEnv } from "./env.ts";
import type { App, Score } from "./types.ts";

const ROOT = resolve(import.meta.dirname, "..");
const RUNS = process.env.RUNS_DIR ?? join(ROOT, "runs");
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { jobs: { type: "string", default: "3" }, force: { type: "boolean", default: false } },
});
const apps: App[] = JSON.parse(readFileSync(join(ROOT, "harness/apps.json"), "utf8"));

interface Output {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Runs the release this run installed, with no logging in between. */
function tempo(app: App, dir: string, args: string[]): Promise<Output> {
  return new Promise((done) => {
    const binary = installedTempo(dir);
    if (!binary) return done({ code: null, stdout: "", stderr: "Tempo was never installed" });
    const child = spawn(binary, args, {
      cwd: join(dir, app.id),
      env: { ...runEnv(app, RUNS, dir), ...app.captureEnv, HOME: join(dir, "home") },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    const timer = setTimeout(() => child.kill("SIGTERM"), 8 * 60_000);
    child.on("close", (code) => {
      clearTimeout(timer);
      done({ code, stdout, stderr });
    });
  });
}

function parse<T>(text: string): T | null {
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

/** Every canvas file in the project, newest layout first. */
function canvasFiles(repo: string): string[] {
  const found = spawnSync("find", [".", "-name", "index.canvas.*", "-not", "-path", "*/node_modules/*"], {
    cwd: repo,
    encoding: "utf8",
  });
  return found.stdout.split("\n").filter(Boolean).map((file) => file.replace(/^\.\//, ""));
}

/** Imports that resolve to a file of the app itself, outside tempo/. */
function appImports(repo: string, file: string, source: string): string[] {
  const specs = [...source.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)].map((match) => match[1]);
  const own = new Set<string>();
  for (const spec of specs) {
    if (spec.startsWith(".")) {
      const path = relative(repo, resolve(repo, dirname(file), spec));
      if (!path.startsWith("..") && !path.split("/").includes("tempo")) own.add(path);
    } else if (/^[@~#$]\/|^\$lib|^#/.test(spec)) own.add(spec);
  }
  return [...own];
}

async function score(app: App, run: string): Promise<string> {
  const dir = join(RUNS, "results", app.id, run);
  const target = join(dir, "score.json");
  if (existsSync(target) && !values.force) return `${app.id}/${run}: already scored`;
  const repo = join(dir, app.id);

  const files = canvasFiles(repo);
  const changed = spawnSync("git", ["status", "--porcelain", "--untracked-files=all"], { cwd: repo, encoding: "utf8" })
    .stdout.split("\n")
    .filter(Boolean)
    .map((line) => ({ state: line.slice(0, 2).trim(), path: line.slice(3) }));
  const config = existsSync(join(repo, "tempo/tempo.config.json"))
    ? parse<Record<string, unknown>>(readFileSync(join(repo, "tempo/tempo.config.json"), "utf8"))
    : null;

  const canvas = files.find((file) => file.includes("teaser")) ?? files[0];
  const result: Score = {
    app: app.id,
    run,
    canvas: canvas ?? null,
    canvases: files,
    config,
    changedOutsideTempo: changed.filter((file) => !file.path.startsWith("tempo/")),
    changedInTempo: changed.filter((file) => file.path.startsWith("tempo/")).map((file) => file.path),
    appImports: [],
    source: "",
    validate: null,
    screenshot: null,
  };

  if (canvas) {
    result.source = readFileSync(join(repo, canvas), "utf8");
    result.appImports = appImports(repo, canvas, result.source);
    const folder = dirname(canvas);
    const validate = await tempo(app, dir, ["canvas", "validate", folder, "--json"]);
    result.validate = { exit: validate.code, result: parse(validate.stdout), stderr: validate.stderr.slice(0, 2000) };
    const shots = join(dir, "shots");
    rmSync(shots, { recursive: true, force: true });
    mkdirSync(shots, { recursive: true });
    const shot = await tempo(app, dir, ["canvas", "screenshot", folder, "--json", "--out", shots]);
    result.screenshot = { exit: shot.code, result: parse(shot.stdout), stderr: shot.stderr.slice(0, 4000) };
    // Tempo can exit 0 with a picture that has nothing on it, so look.
    for (const board of result.screenshot.result?.results ?? [])
      if (board.png && existsSync(board.png)) {
        board.flat = Math.round(flatnessOf(board.png) * 1e4) / 1e4;
        board.blank = board.flat >= BLANK;
      }
  }
  writeFileSync(target, JSON.stringify(result, null, 2));
  const boards = result.screenshot?.result?.results ?? [];
  const good = boards.filter((board) => board.png && !board.error && !board.blank).length;
  const blank = boards.filter((board) => board.blank).length;
  return `${app.id}/${run}: validate exit ${result.validate?.exit ?? "none"}, ${good}/${boards.length} boards rendered${blank ? `, ${blank} blank` : ""}`;
}

if (import.meta.main) {
  const queue: [App, string][] = [];
  for (const app of apps) {
    if (positionals.length && !positionals.includes(app.id)) continue;
    const dir = join(RUNS, "results", app.id);
    if (!existsSync(dir)) continue;
    for (const run of readdirSync(dir).sort()) if (existsSync(join(dir, run, "meta.json"))) queue.push([app, run]);
  }
  await Promise.all(
    Array.from({ length: Number(values.jobs) }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) console.log(await score(...next));
    }),
  );
}
