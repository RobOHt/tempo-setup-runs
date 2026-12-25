import { describe, expect, it } from "vitest";
import { callKind, clean, shotBoards, signsOf, validateProblems, waitedOut } from "../harness/analyze.ts";
import type { TempoCall } from "../harness/types.ts";

const call = (stdout: string, code = 1, stderr = ""): TempoCall => ({
  asked: [], cwd: "", started: 0, ms: 0, code, signal: null, stdoutBytes: 0, stderrBytes: 0, stdout, stderr,
});

describe("what a Tempo command was for", () => {
  it.each([
    [["guide", "create-teaser-canvas"], "guide"],
    [["--version"], "guide"],
    [["canvas", "validate", "--help"], "guide"],
    [["init", "--json"], "init"],
    [["canvas", "validate", "x"], "validate"],
    [["canvas", "screenshot", "x", "button", "--json"], "screenshot"],
    [["canvas", "preview", "start", "--new", "--name", "host-check"], "host"],
    [["canvas", "preview", "start", "x", "--open"], "preview"],
    [["canvas", "preview", "stop", "host-check"], "preview"],
    [["canvas", "create", "teaser"], "other"],
  ])("%j is %s", (asked, kind) => expect(callKind(asked)).toBe(kind));
});

describe("captures that sat out the timeout", () => {
  // The three shapes in the logs, shortened. Without --json the error is on stdout and only the host's notes are on stderr.
  const timeout = "settle.target: Timeout 30000ms of polling exceeded after 31084ms. The page reported: ";
  const starting = "Starting the canvas host in ./tempo (installing its dependencies first, if needed, can take minutes)";
  const capture = (stdout: string, ms = 36_000, code = 1) => waitedOut({ ...call(stdout, code, starting), ms });
  it("tells a storyboard that threw from a page that was not served", () => {
    expect(capture(`{"results":[{"error":"${timeout}Error: No QueryClient set"}]}`)).toBe("threw");
    expect(capture(`${timeout}Error: No QueryClient set`)).toBe("threw");
    expect(capture(`{"results":[{"error":"${timeout}500 http://127.0.0.1:1/x.svelte; Failed to load resource"}]}`)).toBe("not served");
    expect(capture(`{"results":[{"error":"${timeout}404 http://localhost:3036/tempo-host"}]}`)).toBe("not served");
  });
  it("leaves out captures that ended sooner, passed, or never reached a page", () => {
    expect(capture(`${timeout}Error: x`, 9_000)).toBe("no");
    expect(capture("{}", 40_000, 0)).toBe("no");
    expect(capture("the canvas host did not start", 60_000)).toBe("no");
  });
});

describe("reading validate's plain output", () => {
  // Shortened from a real run.
  const text = `tempo/designs/canvases/teaser/index.canvas.tsx: invalid, 2 type errors in canvas files, 1 in app files
Checks: canvas format passed, imports passed, types passed, host failed

host_setup_issue: The canvas host's dependencies are not installed (tempo-sdk is not in tempo/node_modules).
  Fix: Run \`tempo canvas dev\` once.

Type errors in canvas files:
  tempo/designs/canvases/teaser/index.canvas.tsx:1 TS2307: Cannot find module 'tempo-sdk/canvas'.
  tempo/designs/canvases/teaser/index.canvas.tsx:2 TS2882: Cannot find module for side-effect import.

Type errors in app files:
  src/lib/utils.ts:4 TS7016: Could not find a declaration file.
`;
  it("lists issues and type errors in the canvas, and leaves out the app's own", () => {
    expect(validateProblems(call(text)).sort()).toEqual(["TS2307", "TS2882", "host_setup_issue"]);
  });

  it("reads the JSON form the same way", () => {
    const json = JSON.stringify({
      valid: false,
      issues: [{ kind: "host_setup_issue", check: "dependencies_not_installed" }],
      type_errors: [
        { code: 2882, provenance: "canvas" },
        { code: 7016, provenance: "app" },
      ],
    });
    expect(validateProblems(call(json)).sort()).toEqual(["TS2882", "dependencies_not_installed"]);
  });

  it("knows a crash from a report", () => {
    const trace = "error: Failed to parse tsconfig at tempo/tsconfig.json: Cannot read file\n      at map (1:11)\n\nBun v1.3.14 (macOS arm64)\n";
    expect(validateProblems(call("", 1, trace))).toEqual(["crash"]);
  });

  it("does not take a warning for a failure", () => {
    const warned = "teaser/index.canvas.tsx: valid, 0 type errors\n\nwarning client_runtime_api: app/x.ts:1 process.env is read\n";
    expect(validateProblems(call(warned, 0))).toEqual([]);
  });
});

describe("reading a screenshot call", () => {
  it("splits boards that rendered from boards that did not", () => {
    const out = JSON.stringify({ results: [{ storyboard: "button", png: "/x/button.png" }, { storyboard: "form", png: null, error: "Timeout" }] });
    expect(shotBoards(call(out))).toEqual({ ok: ["button"], failed: [{ id: "form", error: "Timeout" }] });
  });
  it("has nothing to say about output that is not JSON", () => {
    expect(shotBoards(call("command not found"))).toEqual({ ok: [], failed: [] });
  });
});

describe("removing local paths", () => {
  it("hides the run folder, the temp folder and the home folder", () => {
    const repo = "/private/tmp/work/results/memos/run-1/memos";
    const text = clean(`${repo}/web/src/a.tsx /var/folders/79/abc/T/shot.png ${process.env.HOME}/.npm`, repo);
    expect(text).toBe("./web/src/a.tsx $TMPDIR/shot.png ~/.npm");
  });
});

describe("removing paths that are cut off or renamed", () => {
  const slug = (process.env.HOME ?? "").replaceAll("/", "-");
  it.each([
    [`cat /tmp/claude-501/v.log`, "cat $TMPDIR/v.log"],
    [`the package \`/private/tmp/claude-501/${slug}`, "the package `$WORK"],
    [`ls ~/.claude/projects/-private-tmp-claude-501-${slug}-Documents-x`, "ls $WORK"],
    [`/private/tmp/claude-501/${slug}-Documents/1-2/scratchpad/field/home/.tempo`, "$WORK/field/home/.tempo"],
    [`leave /app/routes/users/index.tsx alone`, "leave /app/routes/users/index.tsx alone"],
  ])("%s", (text, expected) => expect(clean(text, "/nowhere")).toBe(expected));
});

describe("recognising a finding in the output", () => {
  it("only counts commands that failed", () => {
    const text = "Another Nuxt dev server is already running:\n  PID: 1";
    expect(signsOf([call("", 1, text)])).toEqual(["lock"]);
    expect(signsOf([call("", 0, text)])).toEqual([]);
  });
  it.each([
    ["Another Nuxt dev server (PID 97305) is running in this worktree", "lock"],
    ["Another astro dev server is already running.", "lock"],
    ["TypeError: Cannot read properties of undefined (reading 'getCurrentDirectory')", "typescript"],
    ["Error: An error occurred while loading instrumentation hook: APP_SECRET must be set", "startup"],
  ])("%s", (text, sign) => expect(signsOf([call(text)])).toEqual([sign]));
});
