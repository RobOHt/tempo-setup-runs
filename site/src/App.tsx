import { useEffect, useMemo, useState } from "react";
import type { RunCard } from "../../harness/types.ts";
import { apps, duration, median, plain, slug } from "./data.ts";
import { Findings, Method } from "./Findings.tsx";
import { RunView } from "./RunView.tsx";
import { Stage } from "./Stage.tsx";
import { Timeline } from "./Timeline.tsx";
import { arrange } from "./view.ts";

const href = (app: string, run: RunCard) => `#/${app}/${slug(run)}`;

function useRoute() {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const onChange = () => setHash(window.location.hash);
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  const [, id, rep] = hash.match(/^#\/([a-z0-9-]+)\/((?:hint-)?\d+)$/) ?? [];
  const app = apps.find((item) => item.id === id);
  const run = app?.runs.find((item) => slug(item) === rep);
  return app && run ? { app, run } : null;
}

export function App() {
  const route = useRoute();
  const open = route ? `${route.app.id}/${slug(route.run)}` : "";
  useEffect(() => {
    document.title = route ? `${route.app.name}, Tempo setup runs` : "Tempo setup runs";
    if (open) window.scrollTo(0, 0);
  }, [open]);
  // A link like #expo goes to that finding, which is not in the page yet when the browser looks for it.
  const finding = route ? "" : (/^#([a-z]+)$/.exec(window.location.hash)?.[1] ?? "");
  useEffect(() => {
    if (finding) void document.fonts.ready.then(() => document.getElementById(finding)?.scrollIntoView());
  }, [finding]);
  return route ? <RunView app={route.app} run={route.run} href={href} /> : <Home />;
}

/** Width over height of the first screen's canvas, in quarters so small resizes change nothing. */
function stageShape(): number {
  const wide = window.innerWidth >= 900;
  const width = wide ? window.innerWidth * 0.95 - 352 : window.innerWidth;
  const height = wide ? Math.min(736, window.innerHeight * 0.92) : 480;
  return Math.round((width / height) * 4) / 4;
}

function Home() {
  const [shape, setShape] = useState(stageShape);
  useEffect(() => {
    const onResize = () => setShape(stageShape());
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const frames = useMemo(() => {
    const pictures = apps.flatMap((app) => {
      const own = app.runs.filter((item) => !item.hint && item.small);
      const run = own.find((item) => item.renders) ?? own[0];
      return run?.small
        ? [{ ...run.small, id: app.id, title: app.name, note: app.stack, alt: `Teaser canvas for ${app.name}`, src: `/${run.small.src}`, href: href(app.id, run) }]
        : [];
    });
    return arrange(pictures, shape, { gap: shape > 1 ? 150 : 230 });
  }, [shape]);

  const rendered = plain.filter(({ run }) => run.renders).length;
  const first = median(plain.flatMap(({ run }) => (run.firstBoard === null ? [] : [run.firstBoard])));
  const cost = median(plain.map(({ run }) => run.cost));

  return (
    <>
      <header className="hero">
        <div className="hero-text">
          <h1>Tempo's setup prompt on {apps.length} open source apps</h1>
          <p>
            Tempo asks new users to paste one line into their coding agent. I gave that line to Claude Code in {apps.length}{" "}
            real codebases, with Tempo not installed and nobody there to help. These are the canvases it built.
          </p>
          <blockquote>
            <code>Set up Tempo using https://www.tempo.new/install, then create a teaser canvas.</code>
          </blockquote>
        </div>
        <Stage
          frames={frames}
          label="The canvases, one per app. Drag to move, pinch or use the buttons to zoom, click one to open its run."
          onOpen={(id) => {
            const frame = frames.find((item) => item.id === id);
            if (frame) window.location.hash = frame.href;
          }}
        />
      </header>
      <main>
        <section className="figures">
          <p><b>{rendered} of {plain.length}</b> runs ended with every storyboard rendering</p>
          <p><b>{duration(first)}</b> from pasting the prompt to the first storyboard, installer included (median)</p>
          <p><b>${cost.toFixed(2)}</b> of Claude Sonnet 5.6 per run at list price (median)</p>
        </section>
        <section>
          <h2>Where the time goes</h2>
          <Timeline rows={plain} href={href} />
        </section>
        <Findings />
        <Method />
      </main>
      <footer>
        <p>
          Made by Robin Zhong in Waterloo, Ontario. I am not affiliated with Tempo. <a href="https://github.com/RobOHt/tempo-setup-runs">Code and raw data</a>
        </p>
      </footer>
    </>
  );
}
