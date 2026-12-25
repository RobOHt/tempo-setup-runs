// Prepares what the page serves: one picture per run, one small summary that
// ships with the page, and one detail file per run that loads when it is opened.
//
//   node harness/publish.ts
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { PNG } from "pngjs";
import type { App, AppCard, Picture, RunCard, RunSummary, Score } from "./types.ts";

const ROOT = resolve(import.meta.dirname, "..");
const RUNS = process.env.RUNS_DIR ?? join(ROOT, "runs");
const PUBLIC = join(ROOT, "site/public");

const json = <T>(path: string): T => JSON.parse(readFileSync(path, "utf8")) as T;
const apps = json<App[]>(join(ROOT, "harness/apps.json"));
const runs = json<RunSummary[]>(join(ROOT, "site/src/data/runs.json"));

/** Tempo's own picture of the whole canvas, as WebP at no more than `max` px. */
function picture(source: string, target: string, max: number, width: number, height: number): Picture {
  const scale = Math.min(1, max / Math.max(width, height));
  const size = { width: Math.round(width * scale), height: Math.round(height * scale) };
  const out = spawnSync(
    "cwebp",
    ["-quiet", "-q", "84", "-alpha_q", "100", "-resize", String(size.width), String(size.height), source, "-o", target],
    { encoding: "utf8" },
  );
  if (out.status !== 0) throw new Error(`${source}: ${out.stderr}`);
  return { ...size, src: "" };
}

/**
 * Tempo makes no picture of the whole canvas when one storyboard fails. This
 * puts the ones that did render where the canvas file says they go.
 */
function assemble(score: Score, target: string): { png: string; width: number; height: number } | null {
  const placed = (score.screenshot?.result?.results ?? []).flatMap((board) => {
    if (!board.png || board.error || board.blank || !existsSync(board.png)) return [];
    const spot = score.source.match(new RegExp(`id="${board.storyboard}"[\\s\\S]{0,600}?layout=\\{\\{\\s*x:\\s*(-?\\d+),\\s*y:\\s*(-?\\d+)`));
    if (!spot) throw new Error(`${score.app}/${score.run}: no position for ${board.storyboard}`);
    return [{ image: PNG.sync.read(readFileSync(board.png)), x: Number(spot[1]), y: Number(spot[2]) }];
  });
  if (placed.length === 0) return null;
  const left = Math.min(...placed.map(({ x }) => x));
  const top = Math.min(...placed.map(({ y }) => y));
  const width = Math.max(...placed.map(({ image, x }) => x + image.width)) - left;
  const height = Math.max(...placed.map(({ image, y }) => y + image.height)) - top;
  const whole = new PNG({ width, height, fill: true });
  for (const { image, x, y } of placed) PNG.bitblt(image, whole, 0, 0, image.width, image.height, x - left, y - top);
  writeFileSync(target, PNG.sync.write(whole));
  return { png: target, width, height };
}

/** A picture is where the scorer put it, or in the same place inside a run that has been moved since. */
const find = (path: string | undefined, dir: string): string | undefined =>
  path && [path, join(dir, "shots", path.split("/shots/").at(-1) ?? "")].find((place) => existsSync(place));

for (const folder of ["runs", "data"]) {
  rmSync(join(PUBLIC, folder), { recursive: true, force: true });
  mkdirSync(join(PUBLIC, folder), { recursive: true });
}

const cards: AppCard[] = apps.map((app) => ({
  id: app.id,
  name: app.name,
  repo: app.repo,
  sha: app.sha,
  license: app.license,
  about: app.about,
  stack: app.stack,
  runs: runs
    .filter((run) => run.app === app.id)
    .map((run): RunCard => {
      const name = `${app.id}-${run.hint ? "hint-" : ""}${run.rep}`;
      const dir = join(RUNS, "results", app.id, run.run);
      const score = json<Score>(join(dir, "score.json"));
      for (const board of score.screenshot?.result?.results ?? []) board.png = find(board.png, dir);
      const composite = score.screenshot?.result?.composite;
      const own = composite && { ...composite, png: find(composite.png, dir) };
      const whole = own?.png ? own : assemble(score, join(dir, "assembled.png"));
      let small: Picture | null = null;
      let large: Picture | null = null;
      if (whole?.png && whole.width && whole.height) {
        small = { ...picture(whole.png, join(PUBLIC, `runs/${name}-s.webp`), 1000, whole.width, whole.height), src: `runs/${name}-s.webp` };
        large = { ...picture(whole.png, join(PUBLIC, `runs/${name}-l.webp`), 2600, whole.width, whole.height), src: `runs/${name}-l.webp` };
      }
      writeFileSync(
        join(PUBLIC, `data/${name}.json`),
        JSON.stringify({ steps: run.steps, message: run.message, tempo: run.tempo, refusals: run.refusals }),
      );
      return {
        rep: run.rep,
        model: run.model,
        hint: run.hint,
        seconds: run.seconds,
        firstBoard: run.firstBoard,
        cost: run.cost,
        turns: run.turns,
        renders: run.renders,
        clean: run.final.valid,
        boards: run.final.boards,
        validates: run.validates,
        screenshots: run.screenshots,
        firstValidate: run.firstValidate,
        problems: run.problems,
        signs: run.signs,
        drawnAsReact: run.drawnAsReact,
        changedAppFiles: run.final.changedAppFiles,
        refusals: run.refusals.length,
        note: run.note,
        calls: run.tempo.map(({ t, s, kind, exit, boards, blank }) => ({ t, s, kind, exit, boards: boards.length, blank: blank.length })),
        small,
        large,
      };
    }),
}));

writeFileSync(join(ROOT, "site/src/data/apps.json"), JSON.stringify(cards, null, 1));

/** One line per run, for anyone who would rather open a spreadsheet. */
const columns: [string, (run: RunSummary) => string | number | boolean | null][] = [
  ["app", (run) => run.app],
  ["prompt", (run) => (run.hint ? "with guide" : "as published")],
  ["run", (run) => run.rep],
  ["seconds", (run) => run.seconds],
  ["first_storyboard_s", (run) => run.firstBoard],
  ["cost_usd", (run) => run.cost],
  ["turns", (run) => run.turns],
  ["storyboards", (run) => run.final.boards.length],
  ["rendered", (run) => run.final.rendered],
  ["passes_validate", (run) => run.final.valid],
  ["validate_calls", (run) => run.validates.total],
  ["validate_failed", (run) => run.validates.failed],
  ["capture_calls", (run) => run.screenshots.total],
  ["capture_failed", (run) => run.screenshots.failed],
  ["capture_waited_30s", (run) => run.screenshots.waited],
  ["capture_waited_after_404_or_500", (run) => run.screenshots.notServed],
  ["blank_pictures", (run) => run.tempo.reduce((sum, call) => sum + call.blank.length, 0)],
  ["drawn_as_react_first", (run) => run.drawnAsReact],
  ["validate_problems", (run) => run.problems.join(" ")],
  ["other_problems", (run) => run.signs.join(" ")],
];
mkdirSync(join(ROOT, "data"), { recursive: true });
writeFileSync(
  join(ROOT, "data/runs.csv"),
  [columns.map(([name]) => name).join(","), ...runs.map((run) => columns.map(([, value]) => value(run) ?? "").join(","))].join("\n") + "\n",
);
console.log(`${cards.reduce((sum, card) => sum + card.runs.length, 0)} runs published`);
