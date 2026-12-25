export interface App {
  id: string;
  name: string;
  repo: string;
  sha: string;
  license: string;
  /** What the app is, for a reader who has never heard of it. */
  about: string;
  stack: string;
  /** The Tempo host and UI framework a correct setup should end up with. */
  expect: { host: string; ui: string; appDir: string };
  /** Set when the app refuses every pnpm version but one. */
  pnpm?: string;
  /** What the scorer must set for the app to start, when the agent had to set it too. */
  captureEnv?: Record<string, string>;
  /** How the app's own developers install it, and where. */
  prepare: { dir: string; command: string[] };
}

export interface RunMeta {
  app: string;
  model: string;
  /** The second arm, whose prompt names Tempo's own framework guide. */
  hint?: boolean;
  rep: number;
  started: number;
  ms: number;
  exit: number | null;
  timedOut: boolean;
  stderr: string;
}

/** One line of tempo.jsonl, written by tempo-shim.mjs. */
export interface TempoCall {
  asked: string[];
  cwd: string;
  started: number;
  ms: number;
  code: number | null;
  signal: string | null;
  stdoutBytes: number;
  stderrBytes: number;
  stdout: string;
  stderr: string;
}

export interface Board {
  storyboard: string;
  kind: string;
  png?: string;
  width?: number;
  height?: number;
  error?: string;
  /** Added by the scorer: the share of the picture that is one colour. */
  flat?: number;
  blank?: boolean;
}

/** What `tempo canvas validate --json` prints, as far as it is used here. */
export interface ValidateResult {
  valid: boolean;
  issues: { kind: string; check?: string; message?: string }[];
  canvas_type_errors: number;
  type_errors: { file: string; line: number; code: number; message: string; provenance: string }[];
}

export interface Score {
  app: string;
  run: string;
  canvas: string | null;
  canvases: string[];
  config: Record<string, unknown> | null;
  changedOutsideTempo: { state: string; path: string }[];
  changedInTempo: string[];
  appImports: string[];
  source: string;
  validate: { exit: number | null; result: ValidateResult | null; stderr: string } | null;
  screenshot: {
    exit: number | null;
    result: { results: Board[]; composite?: { png?: string; width?: number; height?: number; error?: string } } | null;
    stderr: string;
  } | null;
}

/** One thing the agent said or did, in order. */
export interface Step {
  /** Seconds since the run started. */
  t: number;
  kind: "say" | "do";
  tool?: string;
  label: string;
  /** How long a tool call took, in seconds. */
  s?: number;
  failed?: boolean;
}

export interface RunSummary {
  app: string;
  run: string;
  model: string;
  hint: boolean;
  rep: number;
  agent: string;
  seconds: number;
  cost: number;
  turns: number;
  exit: number | null;
  timedOut: boolean;
  host: string | null;
  firstBoard: number | null;
  firstValidate: { exit: number | null; problems: string[] } | null;
  validates: { total: number; failed: number };
  /** `waited` sat out a 30 second timeout, `notServed` did so after a 404 or 500 for the page or one of its files. */
  screenshots: { total: number; failed: number; waited: number; notServed: number };
  problems: string[];
  /** Findings this run ran into: lock, typescript, startup, crash. */
  signs: string[];
  /** The agent put a Vue, Svelte or Astro component in a React storyboard first. */
  drawnAsReact: boolean;
  final: {
    valid: boolean;
    canvasTypeErrors: number | null;
    boards: { id: string; kind: string; width: number | null; height: number | null; error: string | null; blank: boolean }[];
    rendered: number;
    appImports: number;
    changedAppFiles: string[];
  };
  /** Every storyboard came back as a picture when Tempo captured the canvas. */
  renders: boolean;
  refusals: string[];
  /** Something a reader should know about this run, from notes.json. */
  note: string | null;
  message: string;
  tempo: {
    t: number;
    s: number;
    kind: string;
    command: string;
    exit: number | null;
    problems: string[];
    /** Storyboards that came back with something painted on them. */
    boards: string[];
    /** Storyboards that came back as one flat colour, with a successful exit. */
    blank: string[];
    errors: string[];
  }[];
  steps: Step[];
}

export interface Picture {
  src: string;
  width: number;
  height: number;
}

/** What the page ships with for each run. The rest loads when it is opened. */
export interface RunCard {
  rep: number;
  model: string;
  hint: boolean;
  seconds: number;
  firstBoard: number | null;
  cost: number;
  turns: number;
  renders: boolean;
  clean: boolean;
  boards: RunSummary["final"]["boards"];
  validates: RunSummary["validates"];
  screenshots: RunSummary["screenshots"];
  firstValidate: RunSummary["firstValidate"];
  problems: string[];
  signs: string[];
  drawnAsReact: boolean;
  changedAppFiles: string[];
  refusals: number;
  note: string | null;
  calls: { t: number; s: number; kind: string; exit: number | null; boards: number; blank: number }[];
  small: Picture | null;
  large: Picture | null;
}

export interface AppCard {
  id: string;
  name: string;
  repo: string;
  sha: string;
  license: string;
  about: string;
  stack: string;
  runs: RunCard[];
}

export interface RunDetail {
  steps: Step[];
  message: string;
  tempo: RunSummary["tempo"];
  refusals: string[];
}
