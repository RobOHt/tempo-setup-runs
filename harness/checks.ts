// Reproduces each finding with the Tempo CLI alone. No agent, no model.
//
//   node harness/prepare.ts            once, to fetch the apps
//   node harness/checks.ts [name ...]  stylesheet, blank, wait, crash, preview, expo, startup
//   node harness/checks.ts expo:58     one Expo release, and this one needs no prepare.ts
//
// Every check starts from a fresh copy of the app, runs `tempo init`, and shows
// what happens before and after one small change to the project's own files.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { BLANK, flatnessOf } from "./blank.ts";
import { appEnv, TEMPO_VERSION } from "./env.ts";
import type { App, Board } from "./types.ts";

const ROOT = resolve(import.meta.dirname, "..");
const RUNS = process.env.RUNS_DIR ?? join(ROOT, "runs");
const WORK = process.env.CHECKS_DIR ?? join(RUNS, "checks");
const TARGET = process.env.CHECKS_OUT ?? join(ROOT, "data/checks.json");
const apps: App[] = JSON.parse(readFileSync(join(ROOT, "harness/apps.json"), "utf8"));

/** One release for every check, installed by Tempo's own script. */
function tempoBinary(): string {
  if (process.env.TEMPO_BIN) return process.env.TEMPO_BIN;
  const home = join(WORK, "home");
  const binary = join(home, ".tempo/bin/tempo");
  if (!existsSync(binary)) {
    mkdirSync(home, { recursive: true });
    const install = spawnSync("sh", ["-c", "curl -fsSL https://www.tempo.new/install.sh | sh"], {
      env: { ...process.env, HOME: home, TEMPO_VERSION },
      encoding: "utf8",
    });
    if (install.status !== 0) throw new Error(install.stderr);
  }
  return binary;
}
const TEMPO = tempoBinary();

interface Result {
  check: string;
  app: string;
  what: string;
  outcome: string;
}
const results: Result[] = [];
const saved = (path: string): Result[] => (existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as { results: Result[] }).results : []);
function report(check: string, app: string, what: string, outcome: string): void {
  results.push({ check, app, what, outcome });
  console.log(`${check.padEnd(11)} ${app.padEnd(13)} ${what.padEnd(46)} ${outcome}`);
}

class Project {
  readonly dir: string;
  readonly app: App;
  readonly env: NodeJS.ProcessEnv;

  /** A fresh copy of one of the 12 apps, or a new project made by `create`. */
  constructor(id: string, check: string, create?: { command: string[]; expect: App["expect"] }) {
    const known = apps.find((item) => item.id === id);
    const app = known ?? (create && ({ id, expect: create.expect } as App));
    if (!app) throw new Error(`No app called ${id}`);
    this.app = app;
    this.dir = join(WORK, `${check}-${id}`);
    rmSync(this.dir, { recursive: true, force: true });
    mkdirSync(WORK, { recursive: true });
    const [command, ...args] = create ? [...create.command, this.dir] : ["cp", "-cR", join(RUNS, "prepared", id), this.dir];
    const made = spawnSync(command, args, { cwd: WORK, env: { ...appEnv(app, RUNS), CI: "1" }, encoding: "utf8" });
    if (made.status !== 0) throw new Error(made.stderr);
    if (create) spawnSync("git", ["init", "-q", this.dir]);
    this.env = {
      ...appEnv(app, RUNS),
      TEMPO_NO_UPDATE_CHECK: "1",
      TEMPO_AUTO_UPDATE: "0",
      PLAYWRIGHT_BROWSERS_PATH:
        process.env.PLAYWRIGHT_BROWSERS_PATH ?? join(process.env.HOME ?? "", "Library/Caches/ms-playwright"),
    };
    const { host, ui, appDir } = app.expect;
    const init = this.run(["init", "--json", "--host", host, "--ui", ui, ...(appDir === "." ? [] : ["--app-dir", appDir])]);
    if (init.code !== 0) throw new Error(`tempo init: ${init.stderr}`);
  }

  run(args: string[], extra: NodeJS.ProcessEnv = {}): { code: number | null; stdout: string; stderr: string } {
    const { status, stdout, stderr } = spawnSync(TEMPO, args, {
      cwd: this.dir,
      env: { ...this.env, ...extra },
      encoding: "utf8",
      timeout: 5 * 60_000,
      maxBuffer: 64 * 1024 * 1024,
    });
    return { code: status, stdout, stderr };
  }

  write(path: string, text: string): void {
    mkdirSync(dirname(join(this.dir, path)), { recursive: true });
    writeFileSync(join(this.dir, path), text);
  }

  append(path: string, text: string): void {
    writeFileSync(join(this.dir, path), `${readFileSync(join(this.dir, path), "utf8")}\n${text}\n`);
  }

  /** A canvas with one red box. A stylesheet is imported the way the teaser canvas guide does it. */
  canvas(stylesheet?: string, body = 'createElement("div", { style: { width: 240, height: 100, background: "red" } }, "box")', extra: string[] = []): void {
    const folder = "tempo/designs/canvases/check";
    const style = !stylesheet || stylesheet.startsWith("@") ? stylesheet : relative(folder, stylesheet);
    this.write(
      `${folder}/index.canvas.tsx`,
      [
        'import { Canvas, Storyboard } from "tempo-sdk/canvas";',
        style && `import "${style}";`,
        'import { createElement } from "react";',
        ...extra,
        `const Box = () => { ${body.startsWith("throw") ? body : `return ${body}`}; };`,
        "export default function Check() {",
        '  return <Canvas name="Check"><Storyboard id="box" name="Box" component={Box} layout={{ x: 0, y: 0 }} /></Canvas>;',
        "}",
        "",
      ]
        .filter(Boolean)
        .join("\n"),
    );
  }

  validate(): string {
    const { code, stdout, stderr } = this.run(["canvas", "validate", "tempo/designs/canvases/check"]);
    if (/^Bun v\d/m.test(stdout + stderr)) return `exit ${code}, crashed: ${(stderr.match(/^error: (.*)$/m)?.[1] ?? "").replaceAll(this.dir, ".").slice(0, 110)}`;
    const codes = [...new Set(stdout.match(/TS\d{4,5}/g) ?? [])];
    return `exit ${code}${codes.length ? `, ${codes.join(" ")}` : ""}`;
  }

  capture(extra: NodeJS.ProcessEnv = {}): string {
    const out = join(WORK, "shots", `${Date.now()}`);
    const { code, stdout, stderr } = this.run(["canvas", "screenshot", "tempo/designs/canvases/check", "box", "--json", "--out", out], extra);
    let board: Board | undefined;
    try {
      board = (JSON.parse(stdout.slice(stdout.indexOf("{"))) as { results: Board[] }).results[0];
    } catch {
      return `exit ${code}, ${(stderr.trim().split("\n").at(-1) ?? "").replaceAll(this.dir, ".").slice(0, 140)}`;
    }
    if (!board?.png) return `exit ${code}, ${(board?.error ?? "no picture").replaceAll(this.dir, ".").replace(/\s+/g, " ").slice(0, 170)}`;
    return `exit ${code}, ${flatnessOf(board.png) >= BLANK ? "BLANK picture" : "painted"}`;
  }

  stop(): void {
    this.run(["canvas", "preview", "stop", "--project"]);
  }
}

/** The teaser canvas guide imports the app's stylesheet, and `validate` reports a type error on that line. */
function stylesheet(): void {
  // Nine of the ten apps where an agent's run hit TS2882. On the tenth, the Expo
  // app, a canvas with nothing but this import passes.
  const sheets: Record<string, string> = {
    "shadcn-admin": "src/styles/index.css",
    memos: "web/src/index.css",
    excalidraw: "excalidraw-app/index.scss",
    "epic-stack": "app/styles/tailwind.css",
    "uptime-kuma": "src/assets/app.scss",
    chatwoot: "app/javascript/dashboard/assets/scss/app.scss",
    movies: "@unocss/reset/tailwind.css",
    "chat-ui": "src/styles/main.css",
    "astro-paper": "src/styles/global.css",
  };
  for (const [id, sheet] of Object.entries(sheets)) {
    const project = new Project(id, "stylesheet");
    if (!sheet.startsWith("@") && !existsSync(join(project.dir, sheet))) throw new Error(`${id}: no ${sheet}`);
    // Starts the host once, so that nothing below is about missing packages.
    project.canvas();
    project.capture();
    project.canvas(sheet);
    report("stylesheet", id, "as tempo init wrote it", project.validate());
    project.write("tempo/designs/styles.d.ts", 'declare module "*.css";\ndeclare module "*.scss";\n');
    report("stylesheet", id, "plus tempo/designs/styles.d.ts", project.validate());
    project.stop();
  }
}

/** Two common CSS rules clip every storyboard on the Next.js host, and the capture still succeeds. */
function blank(): void {
  const project = new Project("chatbot", "blank");
  project.canvas();
  report("blank", "chatbot", "the app's own globals.css", project.capture());
  project.append("tempo/app/globals.css", "html, body { overflow: visible !important; }");
  report("blank", "chatbot", "plus overflow: visible in tempo/app/globals.css", project.capture());
  project.stop();
}

/** A component that throws on its first render still holds the capture until a 30 second timeout. */
function wait(): void {
  const project = new Project("shadcn-admin", "wait");
  const timed = (what: string) => {
    const started = Date.now();
    const outcome = project.capture();
    report("wait", "shadcn-admin", what, `${Math.round((Date.now() - started) / 1000)} s, ${outcome}`);
  };
  project.canvas();
  project.capture();
  timed("a storyboard that renders");
  project.canvas(undefined, 'throw new Error("thrown on the first render")');
  timed("a storyboard that throws at once");
  project.stop();
}

/** On a new Nuxt project the first validate crashes, because it needs a file only the host creates. */
function crash(): void {
  const project = new Project("movies", "crash");
  project.canvas();
  report("crash", "movies", "first validate, host never started", project.validate());
  project.capture();
  report("crash", "movies", "validate again, host has run once", project.validate());
  project.stop();
}

/** Nuxt allows one dev server per folder, and an open preview already has it. */
function preview(): void {
  const project = new Project("movies", "preview");
  project.canvas();
  report("preview", "movies", "capture, no preview open", project.capture());
  project.run(["canvas", "preview", "start", "tempo/designs/canvases/check", "--port", "0", "--json"]);
  report("preview", "movies", "capture, preview open", project.capture());
  report("preview", "movies", "the same, with NUXT_IGNORE_LOCK=1", project.capture({ NUXT_IGNORE_LOCK: "1" }));
  project.stop();
  report("preview", "movies", "capture, preview closed again", project.capture());
}

/** Every Expo release from 53 on, as its own new project, and one real app. */
const EXPO = ["53", "54", "55", "56", "57", "58", "59", "obytes"];

/** Expo 58 and later import a file that exists only in that package's `exports`. */
const LOG_BOX = `
const resolve = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, name, platform) =>
  name.startsWith("@expo/log-box/")
    ? context.resolveRequest({ ...context, unstable_enablePackageExports: true }, name, platform)
    : resolve(context, name, platform);
`;
const STORE = ['import { create } from "zustand";', 'import { devtools } from "zustand/middleware";', "const useCount = create()(devtools(() => ({ count: 42 })));"];

/** Runs each Expo project in a process of its own, because one takes a minute or two. */
async function expo(): Promise<void> {
  const parts = EXPO.map(async (which) => {
    const out = join(WORK, `expo-${which}.json`);
    rmSync(out, { force: true });
    const child = spawn(process.execPath, [import.meta.filename, `expo:${which}`], { env: { ...process.env, CHECKS_OUT: out }, stdio: "inherit" });
    const code = await new Promise((done) => child.on("close", done));
    if (code !== 0) throw new Error(`expo:${which} stopped with ${code}`);
    return saved(out);
  });
  results.push(...(await Promise.all(parts)).flat());
}

function expoProject(which: string): void {
  const created = which !== "obytes";
  const id = created ? `expo-${which}` : which;
  const project = created
    ? new Project(id, "expo", {
        command: ["npx", "--yes", "create-expo-app@latest", "--yes", "--template", `default@sdk-${which}`],
        expect: { host: "expo", ui: "react", appDir: "." },
      })
    : new Project(id, "expo");
  if (created) spawnSync("npm", ["install", "--silent", "--no-audit", "--no-fund", "zustand@5"], { cwd: project.dir, env: project.env });
  const paths = { metro: join(project.dir, "tempo/metro.config.js"), pkg: join(project.dir, "tempo/package.json") };
  const written = { metro: readFileSync(paths.metro, "utf8"), pkg: readFileSync(paths.pkg, "utf8") };
  const pin = /"typescript": "([^"]+)"/.exec(written.pkg)?.[1];
  const off = "unstable_enablePackageExports = false";
  if (!pin || !written.metro.includes(off) || !written.metro.includes("module.exports = config;")) throw new Error(`${id}: tempo init writes something else now`);
  /** Metro's cache does not know about its own config, so every setup gets a cache of its own. */
  const setup = (metro: string, typescript: string): NodeJS.ProcessEnv => {
    project.stop();
    writeFileSync(paths.metro, metro);
    writeFileSync(paths.pkg, written.pkg.replace(`"typescript": "${pin}"`, `"typescript": "${typescript}"`));
    const TMPDIR = join(WORK, "tmp", `${id}-${Date.now()}`);
    mkdirSync(TMPDIR, { recursive: true });
    return { TMPDIR };
  };
  const version = (JSON.parse(readFileSync(join(project.dir, "node_modules/expo/package.json"), "utf8")) as { version: string }).version;
  const store = () => project.canvas(undefined, 'createElement("div", { style: { width: 240, height: 100, background: "red" } }, String(useCount((state) => state.count)))', STORE);

  project.canvas();
  let env = setup(written.metro, pin);
  report("expo", id, `expo ${version}, as tempo init wrote it`, project.capture(env));

  env = setup(written.metro.replace("module.exports = config;", `${LOG_BOX}\nmodule.exports = config;`), "~5.9.3");
  report("expo", id, "exports on for @expo/log-box, typescript ~5.9.3", project.capture(env));
  store();
  report("expo", id, "the same, with a zustand store", project.capture(env));

  env = setup(written.metro.replace(off, "unstable_enablePackageExports = true"), "~5.9.3");
  report("expo", id, "exports on for everything, with a zustand store", project.capture(env));
  project.stop();
}

/** The Next.js host runs the app's own startup hook, which can need secrets. */
function startup(): void {
  const project = new Project("umami", "startup");
  project.canvas();
  report("startup", "umami", "no APP_SECRET set", project.capture());
  report("startup", "umami", "any APP_SECRET", project.capture(project.app.captureEnv));
  project.stop();
}

const checks: Record<string, () => void | Promise<void>> = { stylesheet, blank, wait, crash, preview, expo, startup };
for (const which of EXPO) checks[`expo:${which}`] = () => expoProject(which);
const chosen = process.argv.slice(2);
for (const name of chosen.length ? chosen : Object.keys(checks).filter((key) => !key.includes(":"))) {
  if (!checks[name]) throw new Error(`No check called ${name}. There is ${Object.keys(checks).join(", ")}.`);
  await checks[name]();
}
mkdirSync(dirname(TARGET), { recursive: true });
const ran = new Set(results.map((result) => result.check));
writeFileSync(TARGET, `${JSON.stringify({ tempo: TEMPO_VERSION, results: [...saved(TARGET).filter((result) => !ran.has(result.check)), ...results] }, null, 2)}\n`);
