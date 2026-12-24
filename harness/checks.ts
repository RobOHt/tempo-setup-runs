// Reproduces each finding with the Tempo CLI alone. No agent, no model.
//
//   node harness/prepare.ts            once, to fetch the apps
//   node harness/checks.ts [name ...]  stylesheet, blank, wait, crash, preview, expo, startup
//
// Every check starts from a fresh copy of the app, runs `tempo init`, and shows
// what happens before and after one small change to the project's own files.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { BLANK, flatnessOf } from "./blank.ts";
import { appEnv, TEMPO_VERSION } from "./env.ts";
import type { App, Board } from "./types.ts";

const ROOT = resolve(import.meta.dirname, "..");
const RUNS = process.env.RUNS_DIR ?? join(ROOT, "runs");
const WORK = process.env.CHECKS_DIR ?? join(RUNS, "checks");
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
  canvas(stylesheet?: string, body = 'createElement("div", { style: { width: 240, height: 100, background: "red" } }, "box")'): void {
    const folder = "tempo/designs/canvases/check";
    const style = !stylesheet || stylesheet.startsWith("@") ? stylesheet : relative(folder, stylesheet);
    this.write(
      `${folder}/index.canvas.tsx`,
      [
        'import { Canvas, Storyboard } from "tempo-sdk/canvas";',
        style && `import "${style}";`,
        'import { createElement } from "react";',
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

/** Two separate problems. New projects need package exports, older ones an older TypeScript. */
function expo(): void {
  const edit = (project: Project, file: string, from: string, to: string) => {
    const path = join(project.dir, file);
    const text = readFileSync(path, "utf8");
    if (!text.includes(from)) throw new Error(`${file} no longer contains ${from}`);
    writeFileSync(path, text.replace(from, to));
  };
  const typescript = (project: Project) =>
    (JSON.parse(readFileSync(join(project.dir, "tempo/package.json"), "utf8")) as { devDependencies: Record<string, string> }).devDependencies.typescript;

  const fresh = new Project("new-expo-app", "expo", {
    command: ["npx", "--yes", "create-expo-app@latest", "--yes"],
    expect: { host: "expo", ui: "react", appDir: "." },
  });
  const { dependencies } = JSON.parse(readFileSync(join(fresh.dir, "package.json"), "utf8")) as { dependencies: Record<string, string> };
  fresh.canvas();
  report("expo", "new-expo-app", `expo ${dependencies.expo}, as tempo init wrote it`, fresh.capture());
  edit(fresh, "tempo/metro.config.js", "unstable_enablePackageExports = false", "unstable_enablePackageExports = true");
  report("expo", "new-expo-app", "package exports on in tempo/metro.config.js", fresh.capture());
  fresh.stop();

  const older = new Project("obytes", "expo");
  older.canvas();
  const pinned = typescript(older);
  report("expo", "obytes", `expo 54, typescript ${pinned} from tempo init`, older.capture());
  edit(older, "tempo/package.json", `"typescript": "${pinned}"`, '"typescript": "~5.9.3"');
  report("expo", "obytes", "expo 54, typescript ~5.9.3", older.capture());
  older.stop();
}

/** The Next.js host runs the app's own startup hook, which can need secrets. */
function startup(): void {
  const project = new Project("umami", "startup");
  project.canvas();
  report("startup", "umami", "no APP_SECRET set", project.capture());
  report("startup", "umami", "any APP_SECRET", project.capture(project.app.captureEnv));
  project.stop();
}

const checks: Record<string, () => void> = { stylesheet, blank, wait, crash, preview, expo, startup };
const chosen = process.argv.slice(2);
for (const name of chosen.length ? chosen : Object.keys(checks)) {
  if (!checks[name]) throw new Error(`No check called ${name}. There is ${Object.keys(checks).join(", ")}.`);
  checks[name]();
}
mkdirSync(join(ROOT, "data"), { recursive: true });
const target = process.env.CHECKS_OUT ?? join(ROOT, "data/checks.json");
const earlier: Result[] = existsSync(target) ? (JSON.parse(readFileSync(target, "utf8")) as { results: Result[] }).results : [];
const ran = new Set(results.map((result) => result.check));
writeFileSync(target, `${JSON.stringify({ tempo: TEMPO_VERSION, results: [...earlier.filter((result) => !ran.has(result.check)), ...results] }, null, 2)}\n`);
