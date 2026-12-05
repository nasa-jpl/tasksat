// Types shared by the extension host and the report webview. They mirror the JSON
// artifacts tasknet_verifier.py writes to .tasksat/schedules/<name>/<run>/.
// Keep this file free of imports: the webview bundle includes it too.

export type RunStatus =
  | 'success' | 'violated' | 'unsat' | 'timeout'
  | 'syntax_error' | 'wellformedness_error' | 'error'
  | 'structure_only' | string;

export interface Metadata {
  source_path: string;
  timestamp: string;
  status: RunStatus;
  error_message?: string;
  duration_sec?: number;
  command?: string;
  mode?: string;
  num_violations?: number;
  validity_check_sec?: number;
  property_check_sec?: number;
  compositional?: unknown;
  [k: string]: unknown;
}

export interface PropertyResult {
  name: string;
  status: 'holds' | 'violated' | 'unknown' | string;
  duration_sec?: number;
  formula?: string;
  note?: string;
  per_session?: boolean;
  counterexample_initial_state?: Record<string, unknown>;
  aa?: string;
  ae?: string;
  session?: string;
  [k: string]: unknown;
}

export interface LintFinding {
  severity: 'proven' | 'advisory';
  rule: string;
  message: string;
}

export interface ImpactingTask {
  id: string; type: string; delta: unknown; start_range: unknown; duration_range: unknown;
}

export interface UnsatCore {
  empty?: boolean;
  core_size?: number;
  raw_core?: string[];
  raw_smt_formulas?: string[];
  analysis?: {
    categories?: Record<string, Record<string, unknown> & { impacting_tasks?: ImpactingTask[] }>;
    suggestions?: string[];
  };
  [k: string]: unknown;
}

/** task id -> [start, end] */
export type Schedule = Record<string, [number, number]>;

export interface TimelineData {
  type: 'state' | 'atomic' | 'rate' | 'cumulative' | 'claimable' | string;
  // state: string; atomic: boolean; rate: {value, rate}; cumulative/claimable: number
  values: unknown[];
}

export interface TimelineEvolution {
  zones: number[];
  timelines: Record<string, TimelineData>;
}

export interface ErrorTrace {
  property: string;
  image?: string;           // webview URI of <prop>_timeline.png
  schedule?: Schedule;
  timeline?: TimelineEvolution;
}

/** Everything the report webview needs, assembled by the host. */
export interface ReportData {
  name: string;             // file stem (display)
  key: string;              // result-folder key, e.g. tests/x/rover2.tn
  run: string;              // 'latest' or a timestamp folder name
  runs: string[];           // all timestamped runs, newest first
  metadata: Metadata;
  properties?: PropertyResult[];
  lint?: LintFinding[];
  unsatCore?: UnsatCore;
  schedule?: Schedule;
  /** task id -> hex colour, as in the Gantt image (task_colors.json; absent in old runs). */
  taskColors?: Record<string, string>;
  timeline?: TimelineEvolution;
  images: { gantt?: string; timeline?: string; temporal?: string; structure?: string };
  errors: ErrorTrace[];
  consoleOutput?: string;
  /** Extra JSON files that can be opened from the report (e.g. realizability_unsat_core). */
  jsonFiles: string[];
  /** metadata.command with `python` replaced by the interpreter the extension uses. */
  terminalCommand?: string;
  /** Folder the command must run in (artifacts land in <cwd>/.tasksat/). */
  cwd: string;
}

export type HostToWebview =
  | { type: 'report'; data: ReportData }
  | { type: 'empty'; name: string }
  | { type: 'running'; running: boolean };

export type WebviewToHost =
  | { type: 'ready' }
  | { type: 'verify' }
  | { type: 'verifyWithOptions' }
  | { type: 'openSource' }
  | { type: 'openJson'; file: string }
  | { type: 'openImage'; image: keyof ReportData['images'] | string }
  | { type: 'selectRun'; run: string }
  | { type: 'copyCommand' }
  | { type: 'runInTerminal' }
  | { type: 'openDocs'; page?: string };
