import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { App } from "./types.ts";

/** Every run installs this release, so a new one mid-study changes nothing. */
export const TEMPO_VERSION = "0.2.17202";
const SHIM = resolve(import.meta.dirname, "tempo-shim.mjs");
const HOME = process.env.HOME ?? "";

/**
 * The environment for one app: no variables from an outer Claude session, and
 * the exact pnpm the app pins when it refuses every other version.
 */
export function appEnv(app: App, runs: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env))
    if (!key.startsWith("CLAUDE") && !key.startsWith("ANTHROPIC")) env[key] = value;
  // This script runs on one Node version. Drop that version's folder from PATH
  // so a version manager's shims can pick the one each app asks for, as they
  // would for a person working in that folder.
  env.PATH = (env.PATH ?? "")
    .split(":")
    .filter((dir) => !dir.includes("/js_runtime/node/"))
    .join(":");
  if (app.pnpm) {
    const prefix = join(runs, "tools", `pnpm-${app.pnpm}`);
    if (!existsSync(join(prefix, "node_modules/.bin/pnpm"))) {
      mkdirSync(prefix, { recursive: true });
      const install = spawnSync("npm", ["install", "--silent", "--prefix", prefix, `pnpm@${app.pnpm}`], { env, encoding: "utf8" });
      if (install.status !== 0) throw new Error(`pnpm ${app.pnpm}: ${install.stderr}`);
    }
    env.PATH = `${join(prefix, "node_modules/.bin")}:${env.PATH}`;
  }
  return env;
}

/**
 * A home folder of its own for each run. It starts without Tempo, so the agent
 * has to install it, and nothing a run does in `~` reaches the real one. The
 * package caches and the Node version manager are linked in, because a
 * developer's machine has those.
 */
export function makeHome(dir: string): string {
  const home = join(dir, "home");
  mkdirSync(join(home, "Library"), { recursive: true });
  for (const path of [".local", ".npm", ".cache", "Library/Caches", "Library/pnpm"])
    if (existsSync(join(HOME, path))) symlinkSync(join(HOME, path), join(home, path));

  // Claude Code reads this file before every shell command. Once Tempo's own
  // installer has linked ~/.tempo/bin/tempo to a release, the link is swapped
  // for a script that logs the call and then runs that same release.
  writeFileSync(
    join(dir, "env.sh"),
    [
      `export HOME='${home}'`,
      `if [ -L "$HOME/.tempo/bin/tempo" ]; then`,
      `  real="$(readlink "$HOME/.tempo/bin/tempo")"`,
      `  rm -f "$HOME/.tempo/bin/tempo"`,
      `  printf '#!/bin/sh\\nTEMPO_REAL_BIN="%s" exec node "%s" "$@"\\n' "$real" '${SHIM}' > "$HOME/.tempo/bin/tempo"`,
      `  chmod +x "$HOME/.tempo/bin/tempo"`,
      `  unset real`,
      `fi`,
      "",
    ].join("\n"),
  );
  // An unattended run should not open browser tabs.
  const bin = join(dir, "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "open"), `#!/bin/sh\necho "$*" >> '${join(dir, "open.log")}'\nexit 0\n`);
  chmodSync(join(bin, "open"), 0o755);
  return home;
}

/** The release a run installed, or null when it never got that far. */
export function installedTempo(dir: string): string | null {
  const versions = join(dir, "home/.tempo/cli/versions");
  const found = existsSync(versions) ? readdirSync(versions).map((name) => join(versions, name, "tempo")) : [];
  return found.find((path) => existsSync(path)) ?? null;
}

export function runEnv(app: App, runs: string, dir: string): NodeJS.ProcessEnv {
  const env = appEnv(app, runs);
  return {
    ...env,
    PATH: `${join(dir, "bin")}:${env.PATH}`,
    TEMPO_VERSION,
    TEMPO_RUN_LOG: join(dir, "tempo.jsonl"),
    TEMPO_NO_UPDATE_CHECK: "1",
    TEMPO_AUTO_UPDATE: "0",
    // The caches a developer already has, by their real paths.
    PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? join(HOME, "Library/Caches/ms-playwright"),
  };
}
