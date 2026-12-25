// Turns the raw logs of every scored run into one data file for the page.
//
//   node harness/analyze.ts            writes site/src/data/runs.json
//   node harness/analyze.ts --print    also prints a table
//
// Nothing here calls a model or the Tempo CLI. Everything is read from
// stream.jsonl (Claude Code), tempo.jsonl (the logging shim), meta.json and
// score.json, so the numbers can be rebuilt from the same files.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { BLANK, flatnessOf } from "./blank.ts";
import type { App, RunMeta, RunSummary, Score, Step, TempoCall, ValidateResult } from "./types.ts";

const ROOT = resolve(import.meta.dirname, "..");
const RUNS = process.env.RUNS_DIR ?? join(ROOT, "runs");

/** Facts about a run that its log does not hold, each with its reason. */
const NOTES = JSON.parse(readFileSync(join(ROOT, "harness/notes.json"), "utf8")) as Record<string, { blankBefore?: number; say?: string; why: string }>;

const lines = <T>(path: string): T[] =>
  existsSync(path)
    ? readFileSync(path, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as T)
    : [];
const json = <T>(path: string): T => JSON.parse(readFileSync(path, "utf8")) as T;

type Content =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> }
  | { type: "tool_result"; tool_use_id: string; is_error?: boolean; content: unknown };
interface StreamEvent {
  at: number;
  event: {
    type: string;
    subtype?: string;
    model?: string;
    claude_code_version?: string;
    cwd?: string;
    parent_tool_use_id?: string | null;
    message?: { content: Content[] | string };
    num_turns?: number;
    total_cost_usd?: number;
    is_error?: boolean;
    result?: string;
    permission_denials?: { tool_name: string; tool_input: Record<string, unknown> }[];
  };
}

export type CallKind = "guide" | "init" | "host" | "validate" | "screenshot" | "preview" | "other";

/** What a Tempo command was for. `--new` marks the throwaway host check. */
export function callKind(asked: string[]): CallKind {
  const [group, verb, third] = asked;
  if (group === "guide" || group === "help" || group === "--version" || asked.includes("--help")) return "guide";
  if (group === "init") return "init";
  if (group === "canvas") {
    if (verb === "validate") return "validate";
    if (verb === "screenshot") return "screenshot";
    if (verb === "preview" && third === "start") return asked.includes("--new") ? "host" : "preview";
    if (verb === "preview" || verb === "dev" || verb === "stop") return "preview";
  }
  return "other";
}

/** TypeScript codes and issue kinds a `canvas validate` call reported. */
export function validateProblems(call: TempoCall): string[] {
  // An uncaught error prints a stack trace and the runtime's version.
  if (call.code !== 0 && /^Bun v\d/m.test(call.stdout + call.stderr)) return ["crash"];
  const found = new Set<string>();
  const parsed = safeParse<ValidateResult>(call.stdout);
  if (parsed) {
    for (const issue of parsed.issues ?? []) found.add(issue.check ?? issue.kind);
    for (const error of parsed.type_errors ?? []) if (error.provenance === "canvas") found.add(`TS${error.code}`);
    return [...found];
  }
  const canvasPart = call.stdout.split(/Type errors in app files/i)[0];
  for (const match of canvasPart.matchAll(/\bTS(\d{4,5})\b/g)) found.add(`TS${match[1]}`);
  for (const match of call.stdout.matchAll(/^\s*([a-z]+(?:_[a-z]+)+): /gm)) found.add(match[1]);
  return [...found];
}

/** The page had already reported an error, and the command sat out its 30 seconds all the same. */
export function waitedOut(call: TempoCall): "no" | "threw" | "not served" {
  // With --json the error is on stdout. Without it, only stdout says what the page reported.
  const reported = /Timeout [\s\S]*?The page reported:?\s*([\s\S]*)/.exec(`${call.stdout}\n${call.stderr}`)?.[1];
  if (call.code === 0 || call.ms < 30_000 || reported === undefined) return "no";
  return /^(?:404|500) http/.test(reported) ? "not served" : "threw";
}

/** Boards a screenshot call returned, and the error text of any that failed. */
export function shotBoards(call: TempoCall): { ok: string[]; failed: { id: string; error: string }[] } {
  const parsed = safeParse<{ results?: { storyboard: string; png?: string; error?: string }[] }>(call.stdout);
  const results = parsed?.results ?? [];
  return {
    ok: results.filter((board) => board.png && !board.error).map((board) => board.storyboard),
    failed: results.filter((board) => board.error).map((board) => ({ id: board.storyboard, error: board.error ?? "" })),
  };
}

function safeParse<T>(text: string): T | null {
  const start = text.indexOf("{");
  if (start < 0) return null;
  try {
    return JSON.parse(text.slice(start)) as T;
  } catch {
    return null;
  }
}

/** Keeps both ends of a long error, because the page's own message comes last. */
function shorten(text: string): string {
  return text.length <= 900 ? text : `${text.slice(0, 300)} … ${text.slice(-580)}`;
}

/** What each finding looks like in the output of a Tempo command. */
const SIGNS: Record<string, RegExp> = {
  /** Nuxt, Astro or Next.js refuse a second dev server while the preview holds the first. */
  lock: /Another (?:Nuxt|astro|next) dev server[^\n]{0,40} running/i,
  /** Expo's command line reading an API that TypeScript 7 no longer has. */
  typescript: /reading 'getCurrentDirectory'/,
  /** The Next.js host running the app's startup hook. */
  startup: /loading instrumentation hook/,
};

/** What React says when a storyboard hands it another framework's component. */
const DRAWN_AS_REACT = /Element type is invalid: expected a string[\s\S]*but got: object|ref_node\.before/;

/** Every finding a run ran into, by name. */
export function signsOf(calls: TempoCall[]): string[] {
  const failed = calls.filter((call) => call.code !== 0).map((call) => call.stdout + call.stderr);
  const found = Object.keys(SIGNS).filter((name) => failed.some((text) => SIGNS[name].test(text)));
  if (calls.some((call) => validateProblems(call).includes("crash"))) found.push("crash");
  return found.sort();
}

const HOME = process.env.HOME ?? "\0";
/** How tools spell a home folder inside a folder name, like -Users-me. */
const HOME_SLUG = HOME.replaceAll("/", "-").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const LEAKS: [RegExp, string][] = [
  [/\/(?:private\/)?var\/folders\/[^\s"']+\/T\//g, "$TMPDIR/"],
  [/\/(?:private\/)?tmp\/claude-\d+\/[^\s"']*?\/scratchpad/g, "$WORK"],
  // Also catches a path that an error message cut off halfway.
  [new RegExp(`[^\\s"'\`]*${HOME_SLUG}[^\\s"'\`]*`, "g"), "$WORK"],
  [/\/(?:private\/)?tmp\/claude-\d+/g, "$TMPDIR"],
];

/** Local folders mean nothing to a reader, and should not be published. */
export function clean(text: string, repo: string): string {
  let result = text.replaceAll(`/private${repo}`, ".").replaceAll(repo, ".");
  for (const [leak, stand] of LEAKS) result = result.replace(leak, () => stand);
  return result.replaceAll(HOME, "~");
}

function toolLabel(name: string, input: Record<string, unknown>, repo: string): string {
  const path = typeof input.file_path === "string" ? clean(input.file_path, repo).replace(/^\.\//, "") : "";
  switch (name) {
    case "Bash":
      return clean(String(input.command ?? ""), repo).slice(0, 240);
    case "Read":
    case "Write":
    case "Edit":
      return `${name} ${path}`;
    case "Glob":
    case "Grep":
      return `${name} ${String(input.pattern ?? "").slice(0, 120)}`;
    case "WebFetch":
      return `Fetch ${String(input.url ?? "")}`;
    case "Agent":
      return `Helper agent: ${String(input.description ?? "").toLowerCase()}`;
    default:
      return name;
  }
}

function summarize(app: App, run: string): RunSummary {
  const dir = join(RUNS, "results", app.id, run);
  const meta = json<RunMeta>(join(dir, "meta.json"));
  const score = json<Score>(join(dir, "score.json"));
  const calls = lines<TempoCall>(join(dir, "tempo.jsonl"));
  const stream = lines<StreamEvent>(join(dir, "stream.jsonl"));
  // The logs name the folder the run was made in, wherever it has been moved since.
  const repo = stream.find(({ event }) => event.type === "system" && event.subtype === "init")?.event.cwd ?? join(dir, app.id);
  const at = (time: number) => Math.max(0, Math.round((time - meta.started) / 100) / 10);

  const steps: Step[] = [];
  const open = new Map<string, Step>();
  let version = "";
  let cost = 0;
  let turns = 0;
  let final = "";
  let refusals: string[] = [];
  for (const { at: time, event } of stream) {
    if (event.type === "system" && event.subtype === "init") version = event.claude_code_version ?? "";
    if (event.type === "result") {
      cost = event.total_cost_usd ?? 0;
      turns = event.num_turns ?? 0;
      final = clean(event.result ?? "", repo);
      refusals = (event.permission_denials ?? []).map((denial) => toolLabel(denial.tool_name, denial.tool_input, repo));
    }
    // A helper agent's own steps are not the main thread's.
    if (event.parent_tool_use_id || typeof event.message?.content !== "object") continue;
    for (const part of event.message.content) {
      if (part.type === "text" && part.text.trim())
        steps.push({ t: at(time), kind: "say", label: clean(part.text.trim(), repo).slice(0, 600) });
      else if (part.type === "tool_use") {
        const step: Step = { t: at(time), kind: "do", tool: part.name, label: toolLabel(part.name, part.input, repo) };
        open.set(part.id, step);
        steps.push(step);
      } else if (part.type === "tool_result") {
        const step = open.get(part.tool_use_id);
        if (step) {
          step.s = Math.round((at(time) - step.t) * 10) / 10;
          if (part.is_error) step.failed = true;
        }
      }
    }
  }

  const isBlank = (call: TempoCall, board: string): boolean => {
    const picture = join(dir, "frames", `${call.started}-${board.replace(/[^\w-]/g, "_")}.png`);
    if (existsSync(picture)) return flatnessOf(picture) >= BLANK;
    return at(call.started) < (NOTES[`${app.id}/${run}`]?.blankBefore ?? 0);
  };
  const tempo = calls.map((call) => {
    const kind = callKind(call.asked);
    const shot = kind === "screenshot" ? shotBoards(call) : null;
    const blank = shot?.ok.filter((board) => isBlank(call, board)) ?? [];
    return {
      t: at(call.started),
      s: Math.round(call.ms / 100) / 10,
      kind,
      command: `tempo ${clean(call.asked.join(" "), repo)}`,
      exit: call.code,
      problems: kind === "validate" && call.code !== 0 ? validateProblems(call) : [],
      boards: shot?.ok.filter((board) => !blank.includes(board)) ?? [],
      blank,
      errors: [
        ...(shot?.failed.map((board) => `${board.id}: ${shorten(clean(board.error, repo))}`) ?? []),
        ...(call.code !== 0 && kind !== "validate" && !shot?.failed.length ? [clean(call.stderr || call.stdout, repo).slice(-700)] : []),
      ],
    };
  });

  const validates = tempo.filter((call) => call.kind === "validate");
  const shots = tempo.filter((call) => call.kind === "screenshot");
  const waits = calls.filter((call) => callKind(call.asked) === "screenshot").map(waitedOut);
  const firstBoard = shots.find((call) => call.boards.length > 0);
  const boards = score.screenshot?.result?.results ?? [];
  const good = boards.filter((board) => board.png && !board.error && !board.blank);
  const canvasErrors = score.validate?.result?.canvas_type_errors ?? null;

  return {
    app: app.id,
    run,
    model: meta.model,
    hint: meta.hint ?? false,
    rep: meta.rep,
    agent: version,
    seconds: Math.round(meta.ms / 1000),
    cost: Math.round(cost * 100) / 100,
    turns,
    exit: meta.exit,
    timedOut: meta.timedOut,
    host: (score.config?.hostFramework as string | undefined) ?? null,
    firstBoard: firstBoard ? Math.round(firstBoard.t + firstBoard.s) : null,
    firstValidate: validates[0] ? { exit: validates[0].exit, problems: validates[0].problems } : null,
    validates: { total: validates.length, failed: validates.filter((call) => call.exit !== 0).length },
    screenshots: {
      total: shots.length,
      failed: shots.filter((call) => call.exit !== 0).length,
      waited: waits.filter((wait) => wait !== "no").length,
      notServed: waits.filter((wait) => wait === "not served").length,
    },
    problems: [...new Set(validates.flatMap((call) => call.problems))].sort(),
    signs: signsOf(calls),
    drawnAsReact:
      app.expect.ui !== "react" &&
      calls.some((call) => call.code !== 0 && DRAWN_AS_REACT.test(call.stdout + call.stderr) && (!firstBoard || at(call.started) < firstBoard.t)),
    final: {
      valid: score.validate?.exit === 0,
      canvasTypeErrors: canvasErrors,
      boards: boards.map((board) => ({
        id: board.storyboard,
        kind: board.kind,
        width: board.width ?? null,
        height: board.height ?? null,
        error: board.error ? clean(board.error, repo).slice(0, 700) : null,
        blank: board.blank ?? false,
      })),
      rendered: good.length,
      appImports: score.appImports.length,
      changedAppFiles: score.changedOutsideTempo.map((file) => `${file.state} ${file.path}`),
    },
    renders: good.length > 0 && good.length === boards.length,
    refusals,
    note: NOTES[`${app.id}/${run}`]?.say ?? null,
    message: final.slice(0, 4000),
    tempo,
    steps,
  };
}

if (import.meta.main) {
  const apps = json<App[]>(join(ROOT, "harness/apps.json"));
  const runs: RunSummary[] = [];
  for (const app of apps) {
    const dir = join(RUNS, "results", app.id);
    if (!existsSync(dir)) continue;
    for (const run of readdirSync(dir).sort())
      if (existsSync(join(dir, run, "score.json"))) runs.push(summarize(app, run));
  }
  mkdirSync(join(ROOT, "site/src/data"), { recursive: true });
  writeFileSync(join(ROOT, "site/src/data/runs.json"), JSON.stringify(runs, null, 1));
  if (process.argv.includes("--print"))
    for (const run of runs)
      console.log(
        [
          run.app.padEnd(13),
          `${run.hint ? "hint" : "plain"}-${run.rep}`.padEnd(8),
          run.renders ? "renders" : "BROKEN ",
          run.final.valid ? "clean" : "dirty",
          `${String(run.seconds).padStart(4)}s`,
          `first ${String(run.firstBoard ?? "-").padStart(4)}s`,
          `$${run.cost.toFixed(2)}`,
          `boards ${run.final.rendered}/${run.final.boards.length}`,
          `val ${run.validates.failed}/${run.validates.total} failed`,
          `shot ${run.screenshots.failed}/${run.screenshots.total} failed`,
          `first: ${run.firstValidate ? run.firstValidate.problems.join(",") || "ok" : "-"}`,
          `all: ${run.problems.join(",") || "-"}`,
          `signs: ${run.signs.join(",") || "-"}`,
          `blank ${run.tempo.reduce((sum, call) => sum + call.blank.length, 0)}`,
          `outside: ${run.final.changedAppFiles.length}`,
          `refused ${run.refusals.length}`,
        ].join("  "),
      );
}
