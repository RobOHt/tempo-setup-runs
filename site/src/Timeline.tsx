import { useState } from "react";
import type { AppCard, RunCard } from "../../harness/types.ts";
import { clock, duration } from "./data.ts";

interface Row {
  app: AppCard;
  run: RunCard;
}

const NAMES: Record<string, string> = {
  guide: "Reading a Tempo guide",
  init: "Setting up the project",
  host: "Checking that the canvas host starts",
  validate: "Validating the canvas",
  screenshot: "Capturing storyboards",
  preview: "Preview",
  other: "Another Tempo command",
};

/** One run as a strip of time. Solid parts are Tempo commands, the rest is the agent. */
function Strip({ run, span, onPick }: { run: RunCard; span: number; onPick: (text: string | null) => void }) {
  const shown = Math.min(run.seconds, span);
  const share = (seconds: number) => `${(seconds / shown) * 100}%`;
  return (
    <div className={run.seconds > span ? "strip cut" : "strip"} style={{ width: `${(shown / span) * 100}%` }}>
      {run.calls.filter((call) => call.t < span).map((call, index) => {
        const failed = call.exit !== 0 || call.blank > 0;
        const text = `${clock(call.t)}  ${NAMES[call.kind] ?? call.kind}, ${call.s < 1 ? "under 1 s" : duration(call.s)}${call.blank > 0 ? ", came back blank" : failed ? ", failed" : ""}`;
        return (
          <span
            key={index}
            className={failed ? "call failed" : "call"}
            style={{ left: share(call.t), width: `max(2px, ${share(call.s)})` }}
            onPointerEnter={() => onPick(text)}
            onPointerLeave={() => onPick(null)}
          />
        );
      })}
      {run.firstBoard !== null && run.firstBoard < span && (
        <span
          className="first"
          style={{ left: share(run.firstBoard) }}
          onPointerEnter={() => onPick(`${clock(run.firstBoard ?? 0)}  First storyboard on screen`)}
          onPointerLeave={() => onPick(null)}
        />
      )}
    </div>
  );
}

export function Timeline({ rows, href }: { rows: Row[]; href: (app: string, run: RunCard) => string }) {
  const [picked, setPicked] = useState<{ key: string; text: string } | null>(null);
  // One very long run would squeeze every other one, so the axis ends after the
  // second longest and the caption says how long the longest took.
  const [longest, next = longest] = rows.map(({ run }) => run.seconds).sort((a, b) => b - a);
  const isOutlier = longest > next * 1.5;
  const span = Math.max(60, isOutlier ? next * 1.04 : longest);
  const outlier = isOutlier ? rows.find(({ run }) => run.seconds === longest) : undefined;
  const step = span > 480 ? 2 : 1;
  const minutes = Array.from({ length: Math.floor(span / 60 / step) + 1 }, (_, index) => index * step);

  return (
    <figure className="timeline">
      <ul className="key">
        <li><span className="swatch call" /> A Tempo command is running</li>
        <li><span className="swatch agent" /> The agent is reading or writing</li>
        <li><span className="swatch failed" /> A Tempo command that failed, or a blank capture</li>
        <li><span className="swatch first" /> First storyboard on screen</li>
      </ul>
      <div className="plot">
        <div className="grid" aria-hidden="true">
          {minutes.map((minute) => (
            <span key={minute} className={(minute * 60) / span > 0.9 ? "late" : undefined} style={{ left: `${((minute * 60) / span) * 100}%` }}>
              {minute === 0 ? "0" : `${minute} min`}
            </span>
          ))}
        </div>
        {rows.map(({ app, run }, index) => {
          const key = `${app.id}-${run.rep}`;
          const isFirst = index === 0 || rows[index - 1].app.id !== app.id;
          return (
            <div key={key} className={isFirst ? "row lead" : "row"}>
              <a href={href(app.id, run)} aria-label={`${app.name}, run ${run.rep}, ${duration(run.seconds)}`}>
                {isFirst ? app.name : ""}
              </a>
              <div className="track">
                <Strip run={run} span={span} onPick={(text) => setPicked(text ? { key, text } : null)} />
                {picked?.key === key && <output>{picked.text}</output>}
              </div>
            </div>
          );
        })}
      </div>
      {outlier && (
        <figcaption>
          {outlier.app.name}, run {outlier.run.rep}, is cut short here. It took {duration(outlier.run.seconds)}. {outlier.run.note}
        </figcaption>
      )}
    </figure>
  );
}
