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
const expo = Object.values(
  checks.results
    .filter(({ check, app }) => check === "expo" && app.startsWith("expo-"))
    .reduce<Record<string, { sdk: string; version: string; asWritten: string; fixed: string; store: string; all: string }>>((rows, { app, what, outcome }) => {
      const row = (rows[app] ??= { sdk: app.replace("expo-", ""), version: "", asWritten: "", fixed: "", store: "", all: "" });
      if (what.endsWith("as tempo init wrote it")) {
        row.version = /\d+\.\d+\.\d+/.exec(what)?.[0] ?? "";
        row.asWritten = outcome;
      } else if (what.startsWith("exports on for @expo/log-box")) row.fixed = outcome;
      else if (what === "the same, with a zustand store") row.store = outcome;
      else row.all = outcome;
      return rows;
    }, {}),
).sort((a, b) => Number(a.sdk) - Number(b.sdk));
const painted = (outcome: string) => outcome === "exit 0, painted";
/** Names like "53, 54 and 55". */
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
          The CLI already ships a guide for each of these frameworks. The setup guide names Vue, Svelte and Astro, but nothing on the way
          points to those guides. So I ran the same five apps again with one more sentence in the prompt, telling the agent to read the
          right one first. It never made that mistake again.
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
          When a storyboard throws, the page reports it at once. The screenshot command waits out a 30 second timeout first and then
          prints that same error. A storyboard that renders takes 5 seconds to capture. One that throws on its first render takes 35.
        </p>
        <p>
          Some errors do clear by themselves, for example when Vite reloads after bundling a new package. A few seconds of grace after the
          first error would cover that and still hand most of the time back.
        </p>
      </Finding>

      <Finding
        id="expo"
        title="A new Expo project cannot render a storyboard"
        count={`${expo.filter((row) => !painted(row.asWritten)).length} of the ${expo.length} Expo releases I tried fail right after tempo init, today's default among them`}
      >
        <p>
          I made a new project with <code>create-expo-app</code> for each release, ran <code>tempo init</code> and captured one red box.
          On December 25, 2026, Expo 58 is the current release and 59 is a preview. The failures have two causes.
        </p>
        <table>
          <thead>
            <tr>
              <th scope="col">Expo</th>
              <th scope="col">After tempo init</th>
              <th scope="col">With both changes below</th>
            </tr>
          </thead>
          <tbody>
            {expo.map((row) => (
              <tr key={row.sdk}>
                <th scope="row">{row.version}</th>
                <td className={painted(row.asWritten) ? undefined : "bad"}>
                  {painted(row.asWritten) ? "Renders" : row.asWritten.includes("did not start") ? "Canvas host does not start" : "Error 500 from Metro"}
                </td>
                <td className={painted(row.fixed) && painted(row.store) ? undefined : "bad"}>{painted(row.fixed) && painted(row.store) ? "Renders" : "Fails"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>
          <b>Before Expo 56 it is TypeScript.</b> <code>tempo init</code> pins 7.1.1-rc in <code>tempo/package.json</code>. Expo's command line still
          calls the older TypeScript API and stops with <code>Cannot read properties of undefined (reading 'getCurrentDirectory')</code>.
          With <code>~5.9.3</code> or <code>~6.0.3</code> it starts.
        </p>
        <p>
          <b>From Expo 58 it is one import.</b> <code>@expo/metro-runtime</code> now loads <code>@expo/log-box/LogBox</code>, a path that exists only in that package's{" "}
          <code>exports</code>. The <code>tempo/metro.config.js</code> that <code>tempo init</code> writes turns those off, and says why. On the
          web some packages ship code there that a canvas cannot run, such as <code>zustand/middleware</code>. That still holds. With exports
          on for everything, a store like that breaks on Expo {listed(expo.filter((row) => !painted(row.all)))}. Turning them on for this one
          package avoids it. These lines go just above the last line of that file.
        </p>
        <pre><code>{`const resolve = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, name, platform) =>
  name.startsWith("@expo/log-box/")
    ? context.resolveRequest(
        { ...context, unstable_enablePackageExports: true },
        name,
        platform,
      )
    : resolve(context, name, platform);`}</code></pre>
        <p>
          The Expo app in the runs above is on Expo 54, so it hit the TypeScript problem each time. In one of its three runs the host then
          stopped partway through capturing the whole canvas, though each storyboard rendered alone. I have not found that cause.
        </p>
      </Finding>

      <Finding id="stylesheet" title="The guide's own example does not pass validate" count={`${css.length} of ${plain.length} runs`}>
        <p>
          The teaser canvas guide has the agent import the app's stylesheet on line two of the canvas. <code>tempo canvas validate</code> then
          exits 1 with a type error on that line, TS2882, and the guide asks for exit 0 and no type errors before moving on. The{" "}
          <code>tsconfig.json</code> that <code>tempo init</code> writes has no type declaration for stylesheets. Some agents work around
          it. In {cssLeft} runs the finished canvas still exits 1.
        </p>
        <p>
          One more file from <code>tempo init</code> would settle it. With a <code>tempo/designs/styles.d.ts</code> like this, the same import
          passes on each of the nine apps where I could reproduce it.
        </p>
        <pre><code>{`declare module "*.css";\ndeclare module "*.scss";`}</code></pre>
      </Finding>

      <Finding id="blank" title="On one app every storyboard came back blank" count={`${having(chatbot, (run) => run.calls.some((call) => call.blank > 0))} of ${chatbot.length} runs on Vercel's chatbot, one of which gave up`}>
        <p>
          The screenshot command exits 0 and returns a picture of the right size with nothing on it. Two agents worked out why. The
          third never did. It told the user the teaser was not working yet and offered to draft a report to Tempo.
        </p>
        <p>
          The app sets <code>overflow-x: hidden</code> on <code>html</code> and <code>body</code>, and <code>position: relative</code> on{" "}
          <code>body</code>. On Tempo's Next.js host the body has no height, so together those rules clip every storyboard away. One line
          in <code>tempo/app/globals.css</code> fixes it. Refusing a capture that is one flat colour would catch the next case like it.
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
          a fresh copy and an empty home folder. Claude Code 2.1.356 with Claude Sonnet 5.6 gets Tempo's prompt word for word and works
          until it decides it is done. It installs Tempo 0.2.17202 itself, with Tempo's installer.
        </p>
        <p>
          Afterwards a script asks the same Tempo release to validate and capture the canvas, and checks that no picture is blank. What
          the agent says about its own work does not count. Every finding after the first also has a check that reproduces it without an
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
