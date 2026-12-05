// Typed readers for the artifacts tasknet_verifier.py writes. Layout (relative to the
// verifier's cwd, which the extension sets to the model's workspace folder):
//
//   .tasksat/schedules/<key>/latest/            copy of the newest run
//   .tasksat/schedules/<key>/<YYYY-MM-DD_HH-MM-SS>/
//       metadata.json  properties.json  schedule.json  task_colors.json  timeline.json
//       lint.json (absent = clean)  unsat_core.json  console_output.txt
//       gantt.png  timeline.png  temporal.png  structure.png
//       errors/<prop>_{schedule,timeline}.json, <prop>_timeline.png
//       realizability_unsat_core.json  compositional_unsat_core.json

import * as fs from 'fs';
import * as path from 'path';
import type {
  ErrorTrace, LintFinding, Metadata, PropertyResult, ReportData, Schedule, TimelineEvolution, UnsatCore,
} from './shared';

/**
 * The result-folder key of a model: its path relative to the output root, posix
 * separators, `.tn` kept (`tests/x/rover2.tn`); outside the root `_external/<abs>`.
 * Mirrors model_key() in src/smt/tasksat_paths.py — keep the two in sync.
 */
export function modelKey(file: string, root: string): string {
  const real = (p: string) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
  const rel = path.relative(real(root), real(file));
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return rel.split(path.sep).join('/');
  return `_external/${real(file).split(path.sep).join('/').replace(/^\/+/, '')}`;
}

/** Every model folder (name ends in `.tn`) under <cwd>/.tasksat/schedules, as keys. */
export function listModelKeys(cwd: string): string[] {
  const base = schedulesRoot(cwd);
  const out: string[] = [];
  const walk = (dir: string, rel: string) => {
    let ents: fs.Dirent[];
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (!e.isDirectory()) continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.name.endsWith('.tn')) out.push(r); else walk(path.join(dir, e.name), r);
    }
  };
  walk(base, '');
  return out.sort();
}

export function schedulesRoot(cwd: string): string {
  return path.join(cwd, '.tasksat', 'schedules');
}

export function runDir(cwd: string, name: string, run = 'latest'): string {
  return path.join(schedulesRoot(cwd), name, run);
}

export function readJson<T>(file: string): T | undefined {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return undefined;
  }
}

export function readMetadata(cwd: string, name: string, run = 'latest'): Metadata | undefined {
  return readJson<Metadata>(path.join(runDir(cwd, name, run), 'metadata.json'));
}

/** Timestamped run folders for a model, newest first. */
export function listRuns(cwd: string, name: string): string[] {
  const dir = path.join(schedulesRoot(cwd), name);
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter(d => d.isDirectory() && d.name !== 'latest')
      .map(d => d.name)
      .sort()
      .reverse();
  } catch {
    return [];
  }
}

/**
 * Assemble everything the report webview renders. `toUri` turns an absolute file
 * path into a webview-loadable URI (Webview.asWebviewUri).
 */
export function loadReport(
  cwd: string, name: string, run: string, toUri: (file: string) => string,
): ReportData | undefined {
  const dir = runDir(cwd, name, run);
  const metadata = readJson<Metadata>(path.join(dir, 'metadata.json'));
  if (!metadata) return undefined;

  const file = (f: string) => path.join(dir, f);
  const exists = (f: string) => fs.existsSync(file(f));
  // Cache-bust: `latest/` is overwritten in place, and webviews cache images by URI.
  const bust = `?t=${encodeURIComponent(metadata.timestamp ?? Date.now())}`;
  const img = (f: string) => (exists(f) ? toUri(file(f)) + bust : undefined);

  const errors: ErrorTrace[] = [];
  const errDir = file('errors');
  if (fs.existsSync(errDir)) {
    const props = new Set<string>();
    for (const f of fs.readdirSync(errDir)) {
      const m = f.match(/^(.*)_(schedule|timeline)\.(json|png)$/);
      if (m) props.add(m[1]);
    }
    for (const p of [...props].sort()) {
      const png = path.join(errDir, `${p}_timeline.png`);
      errors.push({
        property: p,
        image: fs.existsSync(png) ? toUri(png) + bust : undefined,
        schedule: readJson<Schedule>(path.join(errDir, `${p}_schedule.json`)),
        timeline: readJson<TimelineEvolution>(path.join(errDir, `${p}_timeline.json`)),
      });
    }
  }

  let consoleOutput: string | undefined;
  try {
    consoleOutput = fs.readFileSync(file('console_output.txt'), 'utf8');
  } catch { /* absent */ }

  const jsonFiles = fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort();

  return {
    name: path.posix.basename(name, '.tn'),
    key: name,
    run,
    runs: listRuns(cwd, name),
    metadata,
    properties: readJson<PropertyResult[]>(file('properties.json')),
    lint: readJson<LintFinding[]>(file('lint.json')),
    unsatCore: readJson<UnsatCore>(file('unsat_core.json')),
    schedule: readJson<Schedule>(file('schedule.json')),
    taskColors: readJson<Record<string, string>>(file('task_colors.json')),
    timeline: readJson<TimelineEvolution>(file('timeline.json')),
    images: {
      gantt: img('gantt.png'),
      timeline: img('timeline.png'),
      temporal: img('temporal.png'),
      structure: img('structure.png'),
    },
    errors,
    consoleOutput,
    jsonFiles,
    cwd,
  };
}
