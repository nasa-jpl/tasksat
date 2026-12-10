// Runs the TaskSAT verifier as a subprocess (a checkout's tasknet_verifier.py, or the
// installed `tasksat` command — see resolveInvocation), in the model's workspace folder,
// with --output-dir set to that folder (results go to <folder>/.tasksat/).

import { ChildProcess, spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { modelKey } from './artifacts';
import { bundledPython } from './bundled';

export type RunKind = 'verify' | 'lint' | 'structure' | 'transform';

export interface VerifyOptions {
  mode: 'optimize' | 'satisfy';
  realizability: boolean;
  compositional: boolean;
  unsatCore: boolean;
  timeout: number;          // seconds, 0 = none
  propertyTimeout: number;  // seconds, 0 = verifier default
}

export interface RunResult {
  kind: RunKind;
  outcome: 'completed' | 'cancelled' | 'failed-to-start';
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationSec: number;
  /** Folder the verifier ran in (artifacts are under <cwd>/.tasksat/). */
  cwd: string;
  /** Model name = file stem (for display). */
  name: string;
  /** Result-folder key (artifacts.modelKey): .tasksat/schedules/<key>/. */
  key: string;
}

export function defaultOptions(): VerifyOptions {
  const c = vscode.workspace.getConfiguration('tasksat');
  return {
    mode: 'optimize',
    realizability: c.get<boolean>('realizability', false),
    compositional: c.get<boolean>('compositional', false),
    unsatCore: c.get<boolean>('unsatCore', true),
    timeout: c.get<number>('timeout', 0),
    propertyTimeout: c.get<number>('propertyTimeout', 0),
  };
}

/**
 * Folder whose `.tasksat/` holds this model's results (also the verifier's cwd).
 * The workspace folder containing the file, else the file's own directory. The
 * extension passes it as `--output-dir`, so it never depends on the verifier's own
 * default (`find_output_root()` — the project root above the .tn, which for a .tn
 * inside a workspace is normally this same folder).
 */
export function cwdFor(file: vscode.Uri): string {
  return vscode.workspace.getWorkspaceFolder(file)?.uri.fsPath ?? path.dirname(file.fsPath);
}

function workspaceRoots(file: vscode.Uri): string[] {
  const own = vscode.workspace.getWorkspaceFolder(file)?.uri.fsPath;
  const all = (vscode.workspace.workspaceFolders ?? []).map(f => f.uri.fsPath);
  return own ? [own, ...all.filter(r => r !== own)] : all;
}

function expand(p: string, file: vscode.Uri): string {
  const root = vscode.workspace.getWorkspaceFolder(file)?.uri.fsPath ?? '';
  return p.replace(/\$\{workspaceFolder\}/g, root).replace(/^~(?=$|\/)/, process.env.HOME ?? '~');
}

export function resolvePython(file: vscode.Uri): string {
  const configured = vscode.workspace.getConfiguration('tasksat').get<string>('pythonPath', '').trim();
  if (configured) return expand(configured, file);
  for (const root of workspaceRoots(file)) {
    for (const rel of ['.venv/bin/python3', '.venv/bin/python', '.venv/Scripts/python.exe']) {
      const p = path.join(root, rel);
      if (fs.existsSync(p)) return p;
    }
  }
  return process.platform === 'win32' ? 'python' : 'python3';
}

/** How the verifier is started: `[command, ...prefixArgs, file.tn, flags...]`. */
export interface Invocation {
  command: string;
  prefix: string[];
  /** The interpreter in play (for `python ...` commands recorded by earlier runs). */
  python: string;
  /**
   * 'script' = a tasknet_verifier.py (checkout); 'bundled' = the wheel shipped in the
   * extension, in its private environment (set up on first use); 'installed' = a
   * `tasksat` the user installed.
   */
  kind: 'script' | 'bundled' | 'installed';
}

/** Install command shown when TaskSAT is not found (until it is on PyPI). */
export const INSTALL_SPEC = 'git+https://github.com/nasa-jpl/tasksat';

function onPath(exe: string): string | undefined {
  const names = process.platform === 'win32' ? [`${exe}.exe`, `${exe}.cmd`] : [exe];
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    for (const n of names) {
      const p = path.join(dir, n);
      try { if (dir && fs.statSync(p).isFile()) return p; } catch { /* not here */ }
    }
  }
  return undefined;
}

/**
 * Which verifier to run, in order:
 * 1. `tasksat.verifierPath` — a `.py` runs with the Python, anything else as an executable;
 * 2. a TaskSAT checkout in the workspace (`src/smt/tasknet_verifier.py`) — developer mode;
 * 3. `<tasksat.pythonPath> -m tasksat` if that setting is set, else `<workspace>/.venv/bin/tasksat`;
 * 4. the verifier shipped in the extension (bundled.ts) — what a normal user gets;
 * 5. (builds without the shipped wheel) `tasksat` on PATH, else `python3 -m tasksat`.
 */
export function resolveInvocation(file: vscode.Uri): Invocation {
  const python = resolvePython(file);
  const cfg = vscode.workspace.getConfiguration('tasksat');
  const configured = cfg.get<string>('verifierPath', '').trim();
  if (configured) {
    const v = expand(configured, file);
    return v.endsWith('.py')
      ? { command: python, prefix: [v], python, kind: 'script' }
      : { command: v, prefix: [], python, kind: 'installed' };
  }
  for (const root of workspaceRoots(file)) {
    const p = path.join(root, 'src', 'smt', 'tasknet_verifier.py');
    if (fs.existsSync(p)) return { command: python, prefix: [p], python, kind: 'script' };
  }
  if (cfg.get<string>('pythonPath', '').trim()) {
    return { command: python, prefix: ['-m', 'tasksat'], python, kind: 'installed' };
  }
  for (const root of workspaceRoots(file)) {
    for (const rel of ['.venv/bin/tasksat', '.venv/Scripts/tasksat.exe']) {
      const p = path.join(root, rel);
      if (fs.existsSync(p)) return { command: p, prefix: [], python, kind: 'installed' };
    }
  }
  const own = bundledPython();
  if (own) return { command: own, prefix: ['-m', 'tasksat'], python: own, kind: 'bundled' };
  const exe = onPath('tasksat');
  if (exe) return { command: exe, prefix: [], python, kind: 'installed' };
  return { command: python, prefix: ['-m', 'tasksat'], python, kind: 'installed' };
}

/** True when a finished run shows that the `tasksat` package is not installed. */
export function notInstalled(r: RunResult): boolean {
  return r.outcome === 'failed-to-start' || /No module named '?tasksat'?/.test(r.stderr);
}

export function buildArgs(prefix: string[], tn: string, kind: RunKind, o: VerifyOptions, outputDir?: string): string[] {
  const args = [...prefix, tn, ...(outputDir ? ['--output-dir', outputDir] : [])];
  switch (kind) {
    case 'structure': return [...args, '--structure-only'];
    case 'transform': return [...args, '--transform-only'];
    case 'lint': return [...args, '--lint-only'];
  }
  args.push('--mode', o.mode);
  if (o.realizability) args.push('--realizability');
  if (o.compositional) args.push('--compositional');
  if (!o.unsatCore) args.push('--no-unsat-core');
  if (o.timeout > 0) args.push('--timeout', String(o.timeout));
  if (o.propertyTimeout > 0) args.push('--property-timeout', String(o.propertyTimeout));
  return args;
}

/** One verifier process at a time. */
export class VerifierRunner {
  private proc: ChildProcess | undefined;
  private cancelled = false;
  private readonly onDidChangeEmitter = new vscode.EventEmitter<boolean>();
  readonly onDidChangeRunning = this.onDidChangeEmitter.event;

  constructor(private readonly output: vscode.OutputChannel) {}

  get running(): boolean {
    return this.proc !== undefined;
  }

  cancel(): void {
    if (!this.proc) return;
    this.cancelled = true;
    const p = this.proc;
    p.kill('SIGTERM');
    // A nonlinear Z3 check() may ignore SIGTERM for a while; escalate.
    setTimeout(() => { if (p.exitCode === null && p.signalCode === null) p.kill('SIGKILL'); }, 3000);
  }

  run(file: vscode.Uri, kind: RunKind, options: VerifyOptions): Promise<RunResult> {
    const name = path.basename(file.fsPath, path.extname(file.fsPath));
    const cwd = cwdFor(file);
    const base = { kind, cwd, name, key: modelKey(file.fsPath, cwd) };

    if (this.proc) {
      return Promise.reject(new Error('A TaskSAT verification is already running.'));
    }
    const inv = resolveInvocation(file);
    if (inv.kind === 'script' && !fs.existsSync(inv.prefix[0])) {
      return Promise.reject(new Error(
        `Cannot find the TaskSAT verifier ${inv.prefix[0]}. Check "tasksat.verifierPath".`));
    }
    const python = inv.command;
    const args = buildArgs(inv.prefix, file.fsPath, kind, options, cwd);

    this.output.appendLine('');
    this.output.appendLine(`━━━ ${new Date().toLocaleTimeString()}  ${kind}: ${path.basename(file.fsPath)}`);
    this.output.appendLine(`$ ${[python, ...args].map(a => (/\s/.test(a) ? JSON.stringify(a) : a)).join(' ')}`);
    this.output.appendLine(`  (cwd: ${cwd})`);

    const start = Date.now();
    this.cancelled = false;

    return new Promise(resolve => {
      let stdout = '';
      let stderr = '';
      const proc = spawn(python, args, {
        cwd,
        // NO_COLOR: color_utils already disables ANSI when stdout is not a TTY; belt and braces.
        // PYTHONUNBUFFERED: stream progress into the Output channel as it happens.
        env: { ...process.env, NO_COLOR: '1', PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8' },
      });
      this.proc = proc;
      this.onDidChangeEmitter.fire(true);

      proc.stdout.setEncoding('utf8');
      proc.stderr.setEncoding('utf8');
      proc.stdout.on('data', (d: string) => { stdout += d; this.output.append(d); });
      proc.stderr.on('data', (d: string) => { stderr += d; this.output.append(d); });

      const finish = (outcome: RunResult['outcome'], exitCode: number | null) => {
        if (this.proc !== proc) return;
        this.proc = undefined;
        this.onDidChangeEmitter.fire(false);
        const durationSec = (Date.now() - start) / 1000;
        this.output.appendLine(`━━━ ${outcome === 'cancelled' ? 'cancelled' : `exit ${exitCode}`} after ${durationSec.toFixed(1)} s`);
        resolve({ ...base, outcome, exitCode, stdout, stderr, durationSec });
      };

      proc.on('error', err => {
        stderr += String(err);
        this.output.appendLine(`Failed to start ${python}: ${err.message}`);
        this.output.appendLine(`Install TaskSAT (pip install "${INSTALL_SPEC}") or set "tasksat.pythonPath".`);
        finish('failed-to-start', null);
      });
      proc.on('close', code => finish(this.cancelled ? 'cancelled' : 'completed', code));
    });
  }
}
