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

  /** A canvas that draws one component, given as the lines that define `Box`, on `count` storyboards. */
  draw(name: string, lines: string[], count = 1): void {
    const boards = Array.from(
      { length: count },
      (_, index) => `<Storyboard id="box${index || ""}" name="Box" component={Box} layout={{ x: ${index * 500}, y: 0, width: 400, height: 800 }} />`,
    );
    this.write(
      `tempo/designs/canvases/${name}/index.canvas.tsx`,
      [
        'import { Canvas, Storyboard } from "tempo-sdk/canvas";',
        ...lines,
        "export default function Check() {",
        `  return <Canvas name="${name}">${boards.join("")}</Canvas>;`,
        "}",
        "",
      ].join("\n"),
    );
  }

  validate(): string {
    const { code, stdout, stderr } = this.run(["canvas", "validate", "tempo/designs/canvases/check"]);
    if (/^Bun v\d/m.test(stdout + stderr)) return `exit ${code}, crashed: ${(stderr.match(/^error: (.*)$/m)?.[1] ?? "").replaceAll(this.dir, ".").slice(0, 110)}`;
    const codes = [...new Set(stdout.match(/TS\d{4,5}/g) ?? [])];
    return `exit ${code}${codes.length ? `, ${codes.join(" ")}` : ""}`;
  }

  /** Captures one storyboard, or the whole canvas when `boards` is empty. */
  capture(extra: NodeJS.ProcessEnv = {}, name = "check", boards = ["box"]): string {
    const out = join(WORK, "shots", `${this.app.id}-${Date.now()}`);
    const { code, stdout, stderr } = this.run(["canvas", "screenshot", `tempo/designs/canvases/${name}`, ...boards, "--json", "--out", out], extra);
    let results: Board[];
    try {
      results = (JSON.parse(stdout.slice(stdout.indexOf("{"))) as { results: Board[] }).results;
    } catch {
      return `exit ${code}, ${(stderr.trim().split("\n").at(-1) ?? "").replaceAll(this.dir, ".").slice(0, 140)}`;
    }
    const failed = results.find((board) => !board.png);
    const count = results.length > 1 ? `${results.filter((board) => board.png).length} of ${results.length} rendered` : "";
    if (failed || !results.length)
      return `exit ${code}, ${count && `${count}, `}${(failed?.error ?? "no picture").replaceAll(this.dir, ".").replace(/\s+/g, " ").slice(0, 170)}`;
    if (count) return `exit ${code}, ${count}`;
    return `exit ${code}, ${flatnessOf(results[0].png as string) >= BLANK ? "BLANK picture" : "painted"}`;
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

/** One small change to a file that `tempo init` wrote. */
type Change = [file: "metro.config.js" | "babel.config.js" | "package.json", from: string, to: string];
/** Expo 58 loads files that exist only in a package's exports, and the starter has one path alias inside another. */
const TWO_LINES: Change = [
  "metro.config.js",
  "module.exports = config;",
  `config.resolver.unstable_enablePackageExports = true;
tempoTsconfigAliases.sort((a, b) => b.prefix.length - a.prefix.length);

module.exports = config;`,
];
/** Expo rewrites import.meta by default from 56 on. Before that it is an option. */
const IMPORT_META: Change = ["babel.config.js", 'presets: ["babel-preset-expo"]', 'presets: [["babel-preset-expo", { unstable_transformImportMeta: true }]]'];

const RED = '<View style={{ width: 240, height: 100, backgroundColor: "red" }}>';
const BOX = ['import { Text, View } from "react-native";', `const Box = () => ${RED}<Text>box</Text></View>;`];
const STORE = [
  'import { Text, View } from "react-native";',
  'import { create } from "zustand";',
  'import { devtools } from "zustand/middleware";',
  "const useCount = create<{ count: number }>()(devtools(() => ({ count: 42 })));",
  `const Box = () => ${RED}<Text>{useCount((state) => state.count)}</Text></View>;`,
];
const screen = (path: string) => [
  'import { SafeAreaProvider } from "react-native-safe-area-context";',
  `import Screen from "${path}";`,
  "const Box = () => <SafeAreaProvider><Screen /></SafeAreaProvider>;",
];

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
  const sdk = which === "obytes" ? 54 : Number(which);
  const id = which === "obytes" ? which : `expo-${which}`;
  const project =
    which === "obytes"
      ? new Project(id, "expo")
      : new Project(id, "expo", {
          command: ["npx", "--yes", "create-expo-app@latest", "--yes", "--template", `default@sdk-${which}`],
          expect: { host: "expo", ui: "react", appDir: "." },
        });
  if (which !== "obytes") spawnSync("npm", ["install", "--silent", "--no-audit", "--no-fund", "zustand@5"], { cwd: project.dir, env: project.env });

  const files = ["metro.config.js", "babel.config.js", "package.json"] as const;
  const written = Object.fromEntries(files.map((file) => [file, readFileSync(join(project.dir, "tempo", file), "utf8")]));
  const pin = /"typescript": "[^"]+"/.exec(written["package.json"])?.[0] ?? "";
  const typescript: Change = ["package.json", pin, '"typescript": "~5.9.3"'];
  /** Metro's cache does not know about its own config, so every setup gets a cache of its own. */
  const setup = (changes: Change[]): NodeJS.ProcessEnv => {
    project.stop();
    const next = { ...written };
    for (const [file, from, to] of changes) {
      if (!from || !next[file].includes(from)) throw new Error(`${id}: tempo init no longer writes ${from} in ${file}`);
      next[file] = next[file].replace(from, to);
    }
    for (const file of files) writeFileSync(join(project.dir, "tempo", file), next[file]);
    const TMPDIR = join(WORK, "tmp", `${id}-${Date.now()}`);
    mkdirSync(TMPDIR, { recursive: true });
    return { TMPDIR };
  };

  project.draw("box", BOX);
  project.draw("store", STORE);
  const home = which === "obytes" ? "" : ["src/app/index", "app/(tabs)/index"].find((path) => existsSync(join(project.dir, `${path}.tsx`)));
  const own = home ? screen(`@/${home.replace("src/", "")}`) : ['import { Button } from "@/components/ui";', 'const Box = () => <Button label="Save" />;'];
  const name = home ? "the starter's home screen" : "the app's button";
  project.draw("own", own);
  project.draw("five", own, 5);
  const version = (JSON.parse(readFileSync(join(project.dir, "node_modules/expo/package.json"), "utf8")) as { version: string }).version;

  let env = setup([]);
  report("expo", id, `expo ${version}, a red box, as tempo init wrote it`, project.capture(env, "box"));
  report("expo", id, `${name}, as tempo init wrote it`, project.capture(env, "own"));

  const older = sdk < 56 ? [typescript, IMPORT_META] : [];
  env = setup([TWO_LINES, ...older]);
  report("expo", id, "a red box, with the changes", project.capture(env, "box"));
  report("expo", id, "a zustand store, with the changes", project.capture(env, "store"));
  report("expo", id, `${name}, with the changes`, project.capture(env, "own"));
  report("expo", id, `five of ${name}, with the changes`, project.capture(env, "five", []));
  project.stop();
  project.write("tempo/tempo-host.js", "// Metro's hot reload looks for a file with the name of the page address.\n");
  report("expo", id, "the same five, plus an empty tempo/tempo-host.js", project.capture(env, "five", []));
  if (sdk < 56) {
    env = setup([TWO_LINES, typescript]);
    report("expo", id, "a zustand store, with import.meta left alone", project.capture(env, "store"));
  }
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
const key = ({ check, app }: Result) => `${check} ${app}`;
const ran = new Set(results.map(key));
const all = [...saved(TARGET).filter((result) => !ran.has(key(result))), ...results];
/** Always in the order the checks are listed, so that running one of them again changes only its own lines. */
const order = Object.keys(checks);
all.sort((a, b) => order.indexOf(a.check) - order.indexOf(b.check) || (a.check === "expo" ? EXPO.indexOf(a.app.replace("expo-", "")) - EXPO.indexOf(b.app.replace("expo-", "")) : 0));
writeFileSync(TARGET, `${JSON.stringify({ tempo: TEMPO_VERSION, results: all }, null, 2)}\n`);
