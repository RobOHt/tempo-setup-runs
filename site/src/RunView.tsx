import { useEffect, useState } from "react";
import type { AppCard, RunCard, RunDetail } from "../../harness/types.ts";
import { clock, duration, loadDetail, slug } from "./data.ts";
import { Stage } from "./Stage.tsx";

interface Props {
  app: AppCard;
  run: RunCard;
  href: (app: string, run: RunCard) => string;
}

function useDetail(name: string) {
  const [state, setState] = useState<{ name: string; detail?: RunDetail; error?: string }>({ name });
  useEffect(() => {
    let live = true;
    loadDetail(name).then(
      (detail) => live && setState({ name, detail }),
      (error: Error) => live && setState({ name, error: error.message }),
    );
    return () => {
      live = false;
    };
  }, [name]);
  return state.name === name ? state : { name };
}

/** Shows `code` the way the agent meant it. */
function Prose({ text }: { text: string }) {
  return text.replaceAll("**", "").split("`").map((part, index) => (index % 2 ? <code key={index}>{part}</code> : part));
}

/** The closing message is Markdown. Tables become plain rows, which is enough to read it. */
function plainText(message: string): string {
  return message
    .split("\n")
    .filter((line) => !/^\s*\|[\s:|-]+\|\s*$/.test(line))
    .map((line) => (/^\s*\|.*\|\s*$/.test(line) ? line.trim().slice(1, -1).split("|").map((cell) => cell.trim()).join(", ") : line))
    .join("\n")
    .replace(/\*\*|`/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
}

type Call = RunDetail["tempo"][number];

/** Why a Tempo command failed, as short as its own message allows. */
export function reason(call: Call): string {
  if (call.blank.length > 0) return "Exit 0, but the picture is blank";
  if (call.problems.length > 0) return call.problems.map((problem) => (problem === "crash" ? "crashed with a stack trace" : problem)).join(", ");
  const text = call.errors.join(" ").replace(/\s+/g, " ").trim();
  // The page's own error comes last, after a long log of the wait for it.
  const told = text.match(/The page reported: (.*)$/)?.[1] ?? text.replace(/^[\w-]+: /, "");
  return told.length > 260 ? `${told.slice(0, 260)}…` : told || "No message";
}

/** What a run left behind, in one sentence. */
export function outcome(run: RunCard): string {
  const count = run.boards.length;
  if (count === 0) return "No canvas";
  const good = run.boards.filter((board) => !board.error && !board.blank).length;
  const boards = good === count ? `${count} storyboards, all of them render` : `${good} of ${count} storyboards render`;
  return run.clean ? `${boards}, and the canvas passes validate` : `${boards}, but the canvas does not pass validate`;
}

export function RunView({ app, run, href }: Props) {
  const { detail, error } = useDetail(`${app.id}-${slug(run)}`);
  const picture = run.large;
  const failures = detail?.tempo.filter((call) => call.exit !== 0 || call.blank.length > 0) ?? [];
  return (
    <article className="run">
      <header>
        <a className="back" href="#/">All apps</a>
        <h1>{app.name}</h1>
        <p>
          {app.about}. {app.stack}. <a href={`https://github.com/${app.repo}/tree/${app.sha}`}>{app.repo}</a>, {app.license}
          {app.license.includes(" ") ? "" : " licence"}.
        </p>
        <nav aria-label="Runs">
          {app.runs.map((other) => (
            <a key={slug(other)} href={href(app.id, other)} aria-current={other === run ? "page" : undefined}>
              {other.hint ? `With the guide ${other.rep}` : `Run ${other.rep}`}
            </a>
          ))}
        </nav>
      </header>
      {picture ? (
        <Stage
          key={picture.src}
          label={`The canvas from ${app.name}, run ${run.rep}`}
          frames={[{ id: picture.src, src: `/${picture.src}`, alt: `The ${app.name} teaser canvas: ${run.boards.map((board) => board.id).join(", ")}`, x: 0, y: 0, width: picture.width, height: picture.height }]}
        />
      ) : (
        <p className="nothing">This run ended without a canvas that could be captured.</p>
      )}
      <div className="run-body">
        <dl className="facts">
          <div><dt>Result</dt><dd>{outcome(run)}.</dd></div>
          <div><dt>First storyboard</dt><dd>{run.firstBoard === null ? "Never" : `After ${duration(run.firstBoard)}`}</dd></div>
          <div><dt>Finished</dt><dd>After {duration(run.seconds)}</dd></div>
          <div><dt>Cost</dt><dd>${run.cost.toFixed(2)} at list price, {run.turns} turns</dd></div>
          <div><dt>Validate</dt><dd>{run.validates.failed} of {run.validates.total} calls failed{run.problems.length ? ` (${run.problems.join(", ")})` : ""}</dd></div>
          <div>
            <dt>Files changed outside tempo/</dt>
            <dd>{run.changedAppFiles.length ? run.changedAppFiles.map((file) => file.replace(/^\S+\s+/, "")).join(", ") : "None"}</dd>
          </div>
        </dl>
        <section>
          {run.note && <p className="note">{run.note}</p>}
          {failures.length > 0 && (
            <>
              <h2>Tempo commands that failed</h2>
              <ol className="failures">
                {failures.map((call, index) => (
                  <li key={index}>
                    <time>{clock(call.t)}</time>
                    <div>
                      <code>{call.command.replace(/tempo\/designs\/canvases\//g, "")}</code>
                      <p>{reason(call)}</p>
                    </div>
                    <span>{call.s >= 1 ? duration(call.s) : "under 1 s"}</span>
                  </li>
                ))}
              </ol>
            </>
          )}
          <h2>What the agent did</h2>
          {error && <p>The log did not load. {error}.</p>}
          {!detail && !error && <p>Loading the log…</p>}
          {detail && (
            <ol className="steps">
              {detail.steps.filter((step, index, all) => step.kind === "do" || index < all.length - 1).map((step, index) => (
                <li key={index} className={`${step.kind}${step.failed ? " failed" : ""}`}>
                  <time>{clock(step.t)}</time>
                  {step.kind === "say" ? <p><Prose text={step.label} /></p> : <code>{step.label}</code>}
                  {step.kind === "do" && step.s !== undefined && step.s >= 2 && <span>{duration(step.s)}</span>}
                </li>
              ))}
            </ol>
          )}
          {detail?.message && (
            <details className="closing">
              <summary>What it told the user at the end</summary>
              <p>{plainText(detail.message)}</p>
            </details>
          )}
        </section>
      </div>
    </article>
  );
}
