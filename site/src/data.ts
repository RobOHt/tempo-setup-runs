import type { AppCard, RunCard, RunDetail } from "../../harness/types.ts";
import list from "./data/apps.json";

export const apps = list as AppCard[];
const runs: { app: AppCard; run: RunCard }[] = apps.flatMap((app) => app.runs.map((run) => ({ app, run })));

/** Tempo's prompt, word for word. Everything on the page is about these unless it says otherwise. */
export const plain = runs.filter(({ run }) => !run.hint);
/** The same prompt plus one sentence naming the framework guide. */
export const hinted = runs.filter(({ run }) => run.hint);

/** The name a run goes by in links and data files, like "2" or "hint-1". */
export const slug = (run: RunCard): string => `${run.hint ? "hint-" : ""}${run.rep}`;

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** 95 becomes "1 min 35 s", 48 stays "48 s". */
export function duration(seconds: number): string {
  const whole = Math.round(seconds);
  if (whole < 60) return `${whole} s`;
  const rest = whole % 60;
  return rest ? `${Math.floor(whole / 60)} min ${rest} s` : `${whole / 60} min`;
}

export const seconds = (value: number): string => `${Math.round(value)} s`;

export function clock(seconds: number): string {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

const details = new Map<string, Promise<RunDetail>>();

export function loadDetail(name: string): Promise<RunDetail> {
  let found = details.get(name);
  if (!found) {
    found = fetch(`/data/${name}.json`).then((response) => {
      if (!response.ok) throw new Error(`The server answered ${response.status}`);
      return response.json() as Promise<RunDetail>;
    });
    found.catch(() => details.delete(name));
    details.set(name, found);
  }
  return found;
}
