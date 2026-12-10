// The TaskSAT verifier shipped inside the extension.
//
// `npm run package` puts the TaskSAT wheel in python/. On first use the extension
// creates a private virtual environment in its global storage and pip-installs that
// wheel (which pulls z3-solver, ply and matplotlib from PyPI), so a user needs only a
// Python 3.9+ on the machine — no git, no pip commands, no settings. One environment
// per wheel: a new extension version brings a new wheel and sets up afresh.

import { execFile, spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

let storage: string | undefined;   // context.globalStorageUri.fsPath
let wheel: string | undefined;     // absolute path of the shipped wheel, if any
let pending: Promise<string> | undefined;

const MIN = [3, 9];
const WIN = process.platform === 'win32';

export function initBundled(ctx: vscode.ExtensionContext): void {
  storage = ctx.globalStorageUri.fsPath;
  const dir = path.join(ctx.extensionPath, 'python');
  const whl = fs.existsSync(dir) ? fs.readdirSync(dir).find(f => f.endsWith('.whl')) : undefined;
  wheel = whl ? path.join(dir, whl) : undefined;
}

/** Folder of the private environment for the shipped wheel (exists or not). */
function envDir(): string | undefined {
  if (!storage || !wheel) return undefined;
  return path.join(storage, 'env-' + path.basename(wheel, '.whl'));
}

/** The private environment's Python, or undefined when no wheel is shipped (dev builds). */
export function bundledPython(): string | undefined {
  const d = envDir();
  return d && path.join(d, WIN ? 'Scripts/python.exe' : 'bin/python3');
}

function ready(): boolean {
  const d = envDir();
  return !!d && fs.existsSync(path.join(d, '.ready'));
}

export class SetupError extends Error {
  constructor(message: string, readonly noPython = false) { super(message); }
}

/** Make sure the private environment exists; set it up (once) with a progress notification. */
export function ensureBundled(output: vscode.OutputChannel): Promise<string> {
  const py = bundledPython();
  if (!py) return Promise.reject(new SetupError('This build of the extension contains no TaskSAT verifier.'));
  if (ready()) return Promise.resolve(py);
  pending ??= Promise.resolve(vscode.window.withProgress({
    location: vscode.ProgressLocation.Notification,
    title: 'Setting up TaskSAT (one time, about a minute)',
    cancellable: false,
  }, p => setup(output, p))).finally(() => { pending = undefined; });
  return pending;
}

async function setup(output: vscode.OutputChannel, progress: vscode.Progress<{ message?: string }>): Promise<string> {
  const dir = envDir()!;
  output.appendLine('');
  output.appendLine(`━━━ Setting up TaskSAT in ${dir}`);
  progress.report({ message: 'finding Python…' });
  const base = await findPython(output);
  if (!base) {
    throw new SetupError(
      `TaskSAT needs Python ${MIN.join('.')} or newer, and none was found. Install Python ` +
      '(python.org), or set "tasksat.pythonPath" to one.', true);
  }
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  progress.report({ message: 'creating an environment…' });
  await runLogged(output, base, ['-m', 'venv', dir]);
  const py = bundledPython()!;
  progress.report({ message: 'installing TaskSAT, Z3 and matplotlib…' });
  await runLogged(output, py, ['-m', 'pip', 'install', '--disable-pip-version-check', '--no-input', wheel!]);
  fs.writeFileSync(path.join(dir, '.ready'), path.basename(wheel!) + '\n');
  // Environments of earlier versions are no longer used.
  for (const d of fs.readdirSync(storage!)) {
    if (d.startsWith('env-') && path.join(storage!, d) !== dir) {
      fs.rmSync(path.join(storage!, d), { recursive: true, force: true });
    }
  }
  output.appendLine('━━━ TaskSAT is set up.');
  return py;
}

/** First Python >= 3.9 among the usual places. */
async function findPython(output: vscode.OutputChannel): Promise<string | undefined> {
  const configured = vscode.workspace.getConfiguration('tasksat').get<string>('pythonPath', '').trim();
  const candidates = WIN
    ? [configured, 'py', 'python', 'python3']
    : [configured, 'python3', '/opt/homebrew/bin/python3', '/usr/local/bin/python3', 'python', '/usr/bin/python3'];
  for (const c of candidates.filter(Boolean)) {
    const args = c === 'py' ? ['-3', '-c'] : ['-c'];
    const v = await new Promise<string | undefined>(res =>
      execFile(c, [...args, 'import sys; print(sys.version_info[0], sys.version_info[1], sys.executable)'],
        { timeout: 20000 }, (err, out) => res(err ? undefined : out.trim())));
    if (!v) continue;
    const [maj, min, ...exe] = v.split(' ');
    const ok = +maj > MIN[0] || (+maj === MIN[0] && +min >= MIN[1]);
    output.appendLine(`  ${c}: Python ${maj}.${min}${ok ? '' : ' (too old)'}`);
    if (ok) return exe.join(' ') || c;
  }
  return undefined;
}

function runLogged(output: vscode.OutputChannel, cmd: string, args: string[]): Promise<void> {
  output.appendLine(`$ ${[cmd, ...args].join(' ')}`);
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { env: { ...process.env, PIP_DISABLE_PIP_VERSION_CHECK: '1' } });
    p.stdout.on('data', d => output.append(String(d)));
    p.stderr.on('data', d => output.append(String(d)));
    p.on('error', e => reject(new SetupError(`Could not run ${cmd}: ${e.message}`)));
    p.on('close', code => code === 0 ? resolve()
      : reject(new SetupError(`Setting up TaskSAT failed (${path.basename(cmd)} exited with ${code}). ` +
        'See Output › TaskSAT. Installing needs an internet connection the first time.')));
  });
}
