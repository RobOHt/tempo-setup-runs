import type { ReactNode } from "react";
import checks from "../../data/checks.json";
import type { AppCard, RunCard } from "../../harness/types.ts";
import { duration, hinted, median, plain } from "./data.ts";

type Item = { app: AppCard; run: RunCard };

/** The five apps whose screens are not React. */
const OTHER = new Set(["uptime-kuma", "chatwoot", "movies", "chat-ui", "astro-paper"]);
const other = plain.filter(({ app }) => OTHER.has(app.id));
const react = plain.filter(({ app }) => app.stack.startsWith("React") && app.id !== "obytes");

/** Captures that came back with nothing usable before the first good one. */
const misses = ({ run }: Item) =>
  run.calls.filter((call) => call.kind === "screenshot" && call.boards === 0 && (call.exit !== 0 || call.blank > 0) && (run.firstBoard === null || call.t < run.firstBoard)).length;
const first = (items: Item[]) => median(items.flatMap(({ run }) => (run.firstBoard === null ? [] : [run.firstBoard])));
const total = (items: Item[], count: (item: Item) => number) => items.reduce((sum, item) => sum + count(item), 0);
const having = (items: Item[], test: (run: RunCard) => boolean) => items.filter(({ run }) => test(run)).length;
const failedFirst = (items: Item[]) => items.filter((item) => misses(item) > 0).length;

function Bars({ title, rows, unit }: { title: string; rows: { label: string; value: number }[]; unit: (value: number) => string }) {
  const most = Math.max(...rows.map((row) => row.value), 1);
  return (
    <figure className="bars">
      <figcaption>{title}</figcaption>
      {rows.map((row, index) => (
        <div key={row.label}>
          <span>{row.label}</span>
          <span className={index === rows.length - 1 ? "bar strong" : "bar"}>
            <i style={{ width: `${(row.value / most) * 100}%` }} />
            <b>{unit(row.value)}</b>
          </span>
        </div>
      ))}
    </figure>
  );
}

/** What `harness/checks.ts expo` printed, one row for each Expo release. */
const expo = ["53", "54", "55", "56", "57", "58", "59"].map((sdk) => {
  const rows = checks.results.filter(({ check, app }) => check === "expo" && app === `expo-${sdk}`);
  const of = (what: string) => rows.find((row) => row.what.endsWith(what))?.outcome ?? "";
  return {
    sdk,
    version: /expo (\d+\.\d+\.\d+)/.exec(rows[0]?.what ?? "")?.[1] ?? sdk,
    box: of("a red box, as tempo init wrote it"),
    home: of("home screen, as tempo init wrote it"),
    five: of("five of the starter's home screen, with the changes"),
    changed: [of("a red box, with the changes"), of("a zustand store, with the changes"), of("the starter's home screen, with the changes"), of("plus an empty tempo/tempo-host.js")],
  };
});
const renders = (outcome: string) => outcome === "exit 0, painted" || outcome === "exit 0, 5 of 5 rendered";
const failing = (outcome: string) => (outcome.includes("did not start") ? "Host does not start" : "Fails, error 500");
/** "54, 55, 56 and 57" */
const listed = (rows: { sdk: string }[]) => rows.map(({ sdk }) => sdk).join(", ").replace(/, (\d+)$/, " and $1");

function Finding({ id, title, count, children }: { id: string; title: string; count: string; children: ReactNode }) {
  return (
    <article id={id}>
      <header>
        <h3>{title}</h3>
        <p>{count}</p>
      </header>
      <div>{children}</div>
    </article>
  );
}

export function Findings() {
  const css = plain.filter(({ run }) => run.problems.includes("TS2882"));
  const cssLeft = css.filter(({ run }) => !run.clean).length;
  const chatbot = plain.filter(({ app }) => app.id === "chatbot");
  const astro = plain.filter(({ app }) => app.id === "astro-paper");
  const movies = plain.filter(({ app }) => app.id === "movies");
  const failedShots = total(plain, ({ run }) => run.screenshots.failed);
  const waited = total(plain, ({ run }) => run.screenshots.waited);
  const notServed = total(plain, ({ run }) => run.screenshots.notServed);
  const share = Math.round((waited * 30 * 100) / total(plain, ({ run }) => run.seconds));
  return (
    <section className="findings">
      <h2>What got in the way</h2>

      <Finding
        id="frameworks"
        title="Outside React, the only example is still React"
        count={`Tripped ${having(other, (run) => run.drawnAsReact)} of ${other.length} runs on Vue, Nuxt, Svelte and Astro apps`}
      >
        <p>
          The teaser canvas guide has one example and it is React. In {having(other, (run) => run.drawnAsReact)} of {other.length} runs on the
          other frameworks the agent drew a Vue, Svelte or Astro component as if it were React. The capture failed, and the agent went
          through <code>node_modules</code> until it found <code>VueStoryboard</code>, <code>SvelteStoryboard</code> or{" "}
          <code>AstroStoryboard</code>.
        </p>
        <p>
          The CLI already ships a guide for each of these frameworks, which it serves once <code>tempo init</code> has run. The setup guide
          names Vue, Svelte and Astro, but none of the setup guides mentions them. So I ran the same five apps again with one
          more sentence in the prompt, telling the agent to read the right one first. It never made that mistake again.
        </p>
        <pre><code>{`tempo call get_guide --input '{"topic":"tempo-canvas-framework-vue-nuxt"}'`}</code></pre>
        <div className="pair">
          <Bars
            title="Time to the first storyboard, median"
            unit={duration}
            rows={[
              { label: "Tempo's prompt", value: first(other) },
              { label: "With that sentence", value: first(hinted) },
            ]}
          />
          <Bars
            title={`Failed captures before it, all ${other.length} runs`}
            unit={String}
            rows={[
              { label: "Tempo's prompt", value: total(other, misses) },
              { label: "With that sentence", value: total(hinted, misses) },
            ]}
          />
        </div>
        <p>
          The rest is what these apps need from any canvas host. Chatwoot's Vite setup belongs to Rails, SvelteKit has modules of its own,
          and Astro wants a start command. That is why the first capture still failed in {failedFirst(hinted)} of {hinted.length} runs with
          the extra sentence, down from all {failedFirst(other)} without it. The six React web apps got their first storyboard after{" "}
          {duration(first(react))}.
        </p>
      </Finding>

      <Finding id="timeout" title="A failed capture takes half a minute to say so" count={`${waited} of ${failedShots} failed captures, ${share}% of all the time the agents spent`}>
        <p>
          When a storyboard throws or never loads, the screenshot command waits out a 30 second timeout and then prints the error the page
          gave. A storyboard that renders takes 5 seconds to capture. One that throws on its first render takes 35.
        </p>
        <p>
          Some of that wait is needed, because a storyboard can log an error and still render a few seconds later. But in {notServed} of
          these {waited} the dev server had answered 404 or 500 for the page or one of its files. Stopping early in those cases looks safe
          from the outside, and would give back about half of the time.
        </p>
      </Finding>

      <Finding
        id="expo"
        title="A new Expo project cannot render its own home screen"
        count={`${expo.every((row) => !renders(row.home)) ? "All" : `${expo.filter((row) => !renders(row.home)).length} of the`} ${expo.length} Expo releases I tried, right after tempo init. On ${expo.filter((row) => !renders(row.box)).length} of them not even a red box renders`}
      >
        <p>
          I made a new project with <code>create-expo-app</code> for each release, ran <code>tempo init</code>, and captured a red box and the
          starter's own home screen. On December 25, 2026, Expo 58 is the current release and 59 is a preview.
        </p>
        <table>
          <thead>
            <tr>
              <th scope="col">Expo</th>
              <th scope="col">Red box</th>
              <th scope="col">Home screen</th>
              <th scope="col">Both, with the changes below</th>
            </tr>
          </thead>
          <tbody>
            {expo.map((row) => (
              <tr key={row.sdk}>
                <th scope="row">{row.version}</th>
                {[row.box, row.home].map((outcome, index) => (
                  <td key={index} className={renders(outcome) ? undefined : "bad"}>
                    {renders(outcome) ? "Renders" : failing(outcome)}
                  </td>
                ))}
                <td className={row.changed.every(renders) ? undefined : "bad"}>{row.changed.every(renders) ? "Renders" : "Fails"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>
          <b>Expo 56 and later need two lines</b> at the end of <code>tempo/metro.config.js</code>, just above the last one.
        </p>
        <pre><code>{`config.resolver.unstable_enablePackageExports = true;
tempoTsconfigAliases.sort((a, b) => b.prefix.length - a.prefix.length);`}</code></pre>
        <p>
          <code>tempo init</code> turns package exports off there and says why. Packages like <code>zustand/middleware</code> ship{" "}
          <code>import.meta</code> in them, which a web bundle cannot run. Since Expo 56 that reason is gone, because Expo rewrites{" "}
          <code>import.meta</code> by default. And Expo itself has come to rely on exports. What Expo Router imports needs them from 55 on, and from 58 so
          does <code>@expo/metro-runtime</code>, which every canvas loads. A store that uses <code>zustand/middleware</code> still renders with
          both lines in place.
        </p>
        <p>
          The second line is for the home screen's pictures. The starter maps <code>@/*</code> to one folder and <code>@/assets/*</code> to
          another, and the config tries the shorter one first. TypeScript takes the longest match.
        </p>
        <p>
          <b>Expo 53 to 55 need two more changes.</b> There the rewrite is an option, <code>unstable_transformImportMeta</code> for{" "}
          <code>babel-preset-expo</code> in <code>tempo/babel.config.js</code>. And the host never starts, because <code>tempo init</code> pins
          TypeScript 7.1.1-rc in <code>tempo/package.json</code>, which those releases cannot use. <code>~5.9.3</code> works.
        </p>
        <p>
          <b>On Expo {listed(expo.filter((row) => !renders(row.five)))} a full canvas can stop the host.</b> With five home screens on one
          canvas, the process ends after the third. Metro's hot reload looks for a file named after the page address, <code>/tempo-host</code>,
          and there is none. An empty <code>tempo/tempo-host.js</code> prevents it. The Expo app in the runs above is on Expo 54 and hit this
          in all three. Two agents found the cause, and the third finished with one storyboard missing.
        </p>
        <p>
          The next <code>tempo init</code> writes both config files again, so the lasting place for this is the template behind them.
        </p>
      </Finding>

      <Finding id="stylesheet" title="The guide's own example does not pass validate" count={`${css.length} of ${plain.length} runs`}>
        <p>
          The teaser canvas guide has the agent import the app's stylesheet on line two of the canvas. <code>tempo canvas validate</code> then
          exits 1 with a type error on that line, TS2882, and the guide asks for exit 0 and no type errors before moving on. The{" "}
          <code>tsconfig.json</code> that <code>tempo init</code> writes has no type declaration for stylesheets. Some agents work around
          it. In {cssLeft} runs the finished canvas still exits 1, two of them for other type errors as well.
        </p>
        <p>
          One more file from <code>tempo init</code> would cover it. With a <code>tempo/designs/styles.d.ts</code> like this, the same import
          passes on each of the nine apps where I could reproduce it. Other kinds of stylesheet need a line of their own. On Vite,{" "}
          <code>{'/// <reference types="vite/client" />'}</code> covers them all.
        </p>
        <pre><code>{`declare module "*.css";\ndeclare module "*.scss";`}</code></pre>
      </Finding>

      <Finding id="blank" title="On one app every component came back blank" count={`${having(chatbot, (run) => run.calls.some((call) => call.blank > 0))} of ${chatbot.length} runs on Vercel's chatbot, one of which gave up`}>
        <p>
          The screenshot command exits 0 and returns a picture of the right size with nothing on it. Two agents worked out why. The
          third never did, and finished with only its landing page showing. It told the user the teaser was not working yet and offered to
          draft a report to Tempo.
        </p>
        <p>
          The app sets <code>overflow-x: hidden</code> on <code>html</code> and <code>body</code>, and <code>position: relative</code> on{" "}
          <code>body</code>. On Tempo's Next.js host the body has no height, so together those rules clip every component away. One line in{" "}
          <code>tempo/app/globals.css</code> fixes it, below the block that Tempo manages. A warning when a capture is one flat colour would
          catch the next case like it.
        </p>
        <pre><code>{"html, body { overflow: visible !important; }"}</code></pre>
      </Finding>

      <Finding id="nuxt" title="On Nuxt, the open preview blocks the next capture" count={`${having(movies, (run) => run.signs.includes("lock"))} of ${movies.length} runs on Nuxt Movies`}>
        <p>
          The guide has the agent open the live preview after the first storyboard and keep capturing new ones. Nuxt allows one dev server
          per folder and the preview already has it, so each capture after that fails. Tempo's message says to close the other session, and
          that works. Setting <code>NUXT_IGNORE_LOCK=1</code> also let both run in my test, but then two servers share one build folder.
          Capturing through the server that is already running would avoid the choice.
        </p>
        <p>
          Astro refused a second server the same way in {having(astro, (run) => run.signs.includes("lock"))} of its {astro.length} runs, but
          I could not reproduce that one on its own.
        </p>
        <p>
          On a new Nuxt project <code>validate</code> also crashes with a stack trace until the canvas host has started once, because the{" "}
          <code>tsconfig.json</code> there extends a file that does not exist yet.
        </p>
      </Finding>
    </section>
  );
}

export function Method() {
  return (
    <section className="method">
      <h2>How I ran it</h2>
      <div>
        <p>
          Each app is pinned to one commit with its own dependencies already installed, the way a developer would have it. Each run gets
          a fresh copy and a home folder without Tempo in it. The usual package caches are there. Claude Code 2.1.356 with Claude Sonnet 5.6 gets Tempo's prompt word for word and works
          until it decides it is done. It installs Tempo 0.2.17202 itself, with Tempo's installer.
        </p>
        <p>
          Afterwards a script asks the same Tempo release to validate and capture the canvas, and checks that no picture is blank. What
          the agent says about its own work does not count. Umami does not start without a secret in <code>APP_SECRET</code>, so the script
          sets a throwaway one for it, as the agents did. Every finding after the first also has a check that reproduces it without an
          agent.
        </p>
        <p>
          The limits are three runs per app, one model, one Mac, and apps I picked. The unattended runs do not open browser tabs. I used
          no Tempo account, so sharing and visual review are not covered.
        </p>
        <h3>A correction</h3>
        <p>
          On December 22 I sent Tempo an earlier page. It called it a bug that <code>canvas validate</code> returns <code>valid: true</code>{" "}
          while a canvas has type errors. Tempo documents that, and counts type errors separately. I was wrong and took the page down.
        </p>
      </div>
    </section>
  );
}
