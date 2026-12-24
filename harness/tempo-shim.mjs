#!/usr/bin/env node
// Stands in for ~/.tempo/bin/tempo during a run, once Tempo is installed. It passes every command through
// to the real, unmodified CLI and writes down what was asked, how long it took
// and what came back. One thing differs from a plain install: `--open` is
// dropped, so an unattended run does not open browser tabs.
import { spawn } from "node:child_process";
import { appendFileSync, copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

const { TEMPO_REAL_BIN, TEMPO_RUN_LOG } = process.env;
if (!TEMPO_REAL_BIN || !TEMPO_RUN_LOG) {
  console.error("tempo-shim: TEMPO_REAL_BIN and TEMPO_RUN_LOG must be set");
  process.exit(1);
}

const asked = process.argv.slice(2);
const args = asked.filter((arg) => arg !== "--open");
const started = Date.now();
const KEEP = 1_500_000;

const child = spawn(TEMPO_REAL_BIN, args, { stdio: ["inherit", "pipe", "pipe"] });

const seen = { stdout: { bytes: 0, text: "" }, stderr: { bytes: 0, text: "" } };
for (const name of ["stdout", "stderr"]) {
  child[name].on("data", (chunk) => {
    seen[name].bytes += chunk.length;
    if (seen[name].text.length < KEEP) seen[name].text += chunk.toString("utf8");
    process[name].write(chunk);
  });
}

/** Later captures overwrite earlier ones, so keep a copy of each picture. */
function keepPictures() {
  try {
    const { results } = JSON.parse(seen.stdout.text.slice(seen.stdout.text.indexOf("{")));
    const frames = join(dirname(TEMPO_RUN_LOG), "frames");
    mkdirSync(frames, { recursive: true });
    for (const { png, storyboard } of results)
      if (png) copyFileSync(png, join(frames, `${started}-${storyboard.replace(/[^\w-]/g, "_")}.png`));
  } catch {
    // Not a capture with JSON output, so there is nothing to keep.
  }
}

let done = false;
function finish(code, signal) {
  if (done) return;
  done = true;
  if (args[0] === "canvas" && args[1] === "screenshot") keepPictures();
  appendFileSync(
    TEMPO_RUN_LOG,
    `${JSON.stringify({
      asked,
      cwd: process.cwd(),
      started,
      ms: Date.now() - started,
      code,
      signal,
      stdoutBytes: seen.stdout.bytes,
      stderrBytes: seen.stderr.bytes,
      stdout: seen.stdout.text,
      stderr: seen.stderr.text,
    })}\n`,
  );
  process.exitCode = code ?? 1;
  // A background preview can keep the pipes open after the command returns.
  child.stdout.destroy();
  child.stderr.destroy();
}
child.on("close", finish);
child.on("exit", (code, signal) => setTimeout(() => finish(code, signal), 750));
child.on("error", (error) => {
  console.error(`tempo-shim: ${error.message}`);
  finish(1, null);
});
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(signal, () => child.kill(signal));
}
