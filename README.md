# Tempo setup runs

Tempo tells new users to paste one line into their coding agent:

> Set up Tempo using https://www.tempo.new/install, then create a teaser canvas.

This repository runs that line through Claude Code on 12 open source apps, with Tempo not installed and nobody there to help, and scores what comes out with Tempo's own commands.

**Results: https://tempo-setup-runs.robinzhongsh2.workers.dev**

![The canvases the agent built](docs/uat/home.png)

## In short

51 runs, Claude Sonnet 5.6 in Claude Code, Tempo CLI 0.2.17202, December 24, 2026.

- 34 of 36 runs of Tempo's prompt ended with every storyboard rendering, at a median cost of $0.62.
- The teaser canvas guide only has a React example. In 12 of 15 runs on Vue, Nuxt, Svelte and Astro apps the agent first drew a component as if it were React. Tempo's CLI ships a guide for each of those frameworks, and none of the setup guides mentions them.
- Adding one sentence that names the guide took the median time to a first storyboard on those five apps from 3 min 1 s to 1 min 25 s, and the failed captures before it from 41 to 12.
- Right after `tempo init`, a new Expo project cannot render its own home screen on any of the 7 Expo releases I tried, and on 5 of them not even a red box. On the current release two lines in one file fix both.
- 63 of 99 failed captures waited out a 30 second timeout. In 32 of those the dev server had already answered 404 or 500.

The page has the rest, with a tested fix for most of it.

## What is here

| Folder | What it holds |
| --- | --- |
| `harness/` | The runner, the scorer and the checks |
| `harness/apps.json` | The 12 apps, each pinned to a commit |
| `data/runs.csv` | One line per run |
| `data/checks.json` | Output of the checks |
| `site/` | The page, with a log and a picture for each run |
| `tests/` | Unit tests, and an acceptance script that walks through the page |

## Reproduce a finding, no agent needed

```sh
npm install
node harness/checks.ts expo:58   # one new Expo 58 project, two or three minutes, nothing else to fetch

node harness/prepare.ts          # fetches and installs the 12 apps, about 6 GB
node harness/checks.ts           # stylesheet, blank, wait, crash, preview, expo, startup
```

Each check copies an app, runs `tempo init`, and prints what happens before and after a small change to the project's own files. Name one or more to run only those. The output from macOS is in `data/checks.json`, and running a check replaces its own lines there.

| Check | What it shows |
| --- | --- |
| `stylesheet` | The teaser canvas guide's stylesheet import makes `validate` exit 1, and one declaration file fixes it |
| `blank` | Two CSS rules in a Next.js app blank every component storyboard while the capture exits 0 |
| `wait` | A storyboard that throws at once takes 35 seconds to come back |
| `crash` | `validate` crashes on a Nuxt project whose canvas host has never started |
| `preview` | An open preview makes every capture fail on Nuxt |
| `expo` | New projects on Expo 53 to 59 and one real app, as `tempo init` leaves them and with a few lines changed |
| `startup` | The Next.js canvas host runs the app's startup hook, which may want a secret |

## Run the agent

```sh
node harness/run.ts --rep 1 --jobs 4                 # Tempo's prompt, all 12 apps
node harness/run.ts --hint --rep 1 uptime-kuma       # plus one sentence naming Tempo's framework guide
node harness/score.ts && node harness/analyze.ts --print && node harness/publish.ts
```

This needs `claude` signed in and `cwebp` installed, and costs about 60 cents a run at list price. It has only been run on macOS on Apple silicon.

## How a run is scored

1. The app is copied from a pinned commit with its own dependencies installed. The run gets a home folder without Tempo in it, with the usual package caches linked in.
2. Claude Code gets the prompt and works until it stops. A classifier approves ordinary steps, as a person would. It installs Tempo with Tempo's own installer.
3. Every call to the `tempo` command goes through a small script that writes down the arguments, the time, the output and a copy of each picture. It changes nothing except dropping `--open`.
4. Afterwards the same Tempo release validates and captures the canvas. A storyboard counts as rendered when it comes back without an error and is not one flat colour. Umami does not start without a secret, so the scorer sets a throwaway `APP_SECRET` for it, as the agents did.

## Tests

`npm test` runs the unit tests, `npm run build` typechecks and builds the page, and `node tests/uat.ts <address>` walks through it in a browser.

## Limits

Three runs per app, one model, one machine, and apps I chose. No Tempo account is involved, so sharing and visual review are not covered. This is not affiliated with Tempo, and nothing here changes or contains Tempo's code.

On December 22 I sent Tempo an earlier project that called it a bug that `canvas validate` returns `valid: true` while a canvas has type errors. Tempo documents that behaviour. I was wrong and took it down.
