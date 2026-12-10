// TaskSAT VS Code extension entry point.
//
//   .tn editor ──(command)──▶ VerifierRunner ──spawn──▶ tasknet_verifier.py
//                                   │                         │ writes
//                                   ▼                         ▼
//              diagnostics / status bar / tree  ◀── .tasksat/schedules/<key>/latest/*.json
//                                   │
//                                   ▼
//                             ReportPanel (webview)

import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { readMetadata } from './artifacts';
import { SetupError, bundledPython, ensureBundled, initBundled } from './bundled';
import { TaskNetCodeLensProvider } from './codelens';
import { deleteAllReports, deleteModelRuns, deleteRun } from './deleteRuns';
import { DocsTreeProvider, openDocs } from './docs';
import { TaskSatDiagnostics, freshMetadata } from './diagnostics';
import { ModelItem, ModelsTreeProvider, RunItem, modelKey, modelName, statusLabel } from './modelsTree';
import { ReportPanel, terminalCommand } from './reportPanel';
import { INSTALL_SPEC, RunKind, RunResult, VerifierRunner, VerifyOptions, cwdFor, defaultOptions, notInstalled, resolveInvocation, resolvePython } from './verifier';

let output: vscode.OutputChannel;
let runner: VerifierRunner;
let diagnostics: TaskSatDiagnostics;
let tree: ModelsTreeProvider;
let lenses: TaskNetCodeLensProvider;
let status: vscode.StatusBarItem;

export function activate(ctx: vscode.ExtensionContext): void {
  output = vscode.window.createOutputChannel('TaskSAT');
  initBundled(ctx);
  runner = new VerifierRunner(output);
  diagnostics = new TaskSatDiagnostics();
  tree = new ModelsTreeProvider();
  lenses = new TaskNetCodeLensProvider();
  status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  status.command = 'tasksat.showReport';

  ctx.subscriptions.push(
    output, diagnostics, tree, status,
    vscode.window.registerTreeDataProvider('tasksat.models', tree),
    vscode.window.registerTreeDataProvider('tasksat.docs', new DocsTreeProvider()),
    vscode.commands.registerCommand('tasksat.openDocs', (page?: string) => openDocs(typeof page === 'string' ? page : undefined)),
    vscode.commands.registerCommand('tasksat.walkthrough', () => vscode.commands.executeCommand(
      'workbench.action.openWalkthrough', `${ctx.extension.id}#tasksat.gettingStarted`, false)),
    vscode.languages.registerCodeLensProvider({ language: 'tasknet' }, lenses),

    vscode.commands.registerCommand('tasksat.verify', (a?: unknown) => runCommand(ctx, a, 'verify', defaultOptions())),
    vscode.commands.registerCommand('tasksat.verifySatisfy', (a?: unknown) =>
      runCommand(ctx, a, 'verify', { ...defaultOptions(), mode: 'satisfy' })),
    vscode.commands.registerCommand('tasksat.verifyWithOptions', async (a?: unknown) => {
      const o = await pickOptions();
      if (o) await runCommand(ctx, a, 'verify', o);
    }),
    vscode.commands.registerCommand('tasksat.lint', (a?: unknown) => runCommand(ctx, a, 'lint', defaultOptions())),
    vscode.commands.registerCommand('tasksat.structure', (a?: unknown) => runCommand(ctx, a, 'structure', defaultOptions())),
    vscode.commands.registerCommand('tasksat.transform', (a?: unknown) => runCommand(ctx, a, 'transform', defaultOptions())),
    vscode.commands.registerCommand('tasksat.cancel', () => runner.cancel()),
    vscode.commands.registerCommand('tasksat.refreshModels', () => tree.refresh()),
    vscode.commands.registerCommand('tasksat.deleteRun', async (a?: unknown) => {
      if (a instanceof RunItem && await deleteRun(a.model, a.run)) afterDelete([a.model]);
    }),
    vscode.commands.registerCommand('tasksat.deleteModelRuns', async (a?: unknown) => {
      const uri = targetUri(a);
      if (uri && await deleteModelRuns(uri)) { diagnostics.clear(uri); afterDelete([uri]); }
    }),
    vscode.commands.registerCommand('tasksat.deleteAllReports', async () => {
      if (await deleteAllReports()) afterDelete(ReportPanel.openModels(), true);
    }),
    vscode.commands.registerCommand('tasksat.openModel', async (a?: unknown) => {
      const uri = targetUri(a);
      if (!uri) return;
      await vscode.window.showTextDocument(uri, { viewColumn: vscode.ViewColumn.One, preview: false });
      if (readMetadata(cwdFor(uri), modelKey(uri))) ReportPanel.show(ctx, uri, 'latest', true);
    }),
    vscode.commands.registerCommand('tasksat.showReport', (a?: unknown, run?: string) => {
      const uri = targetUri(a);
      if (!uri) return void vscode.window.showInformationMessage('Open a .tn file first.');
      ReportPanel.show(ctx, uri, a instanceof RunItem ? a.run : run ?? 'latest');
    }),

    runner.onDidChangeRunning(r => {
      void vscode.commands.executeCommand('setContext', 'tasksat.running', r);
      ReportPanel.setRunning(r);
    }),
    vscode.window.onDidChangeActiveTextEditor(() => updateStatus()),
    vscode.workspace.onDidSaveTextDocument(doc => {
      if (doc.languageId === 'tasknet' && !runner.running
          && vscode.workspace.getConfiguration('tasksat').get<boolean>('lintOnSave', false)) {
        void run(ctx, doc.uri, 'lint', defaultOptions(), { quiet: true });
      }
    }),
  );
  updateStatus();
}

/** Refresh every view that shows results after a deletion. */
function afterDelete(models: vscode.Uri[], clearAll = false): void {
  if (clearAll) diagnostics.clearAll();
  for (const m of models) ReportPanel.refreshIfOpen(m);
  tree.refresh();
  lenses.refresh();
  updateStatus();
}

export function deactivate(): void {
  runner?.cancel();
}

/** Resolve a command argument (Uri, tree item, nothing) to a .tn file. */
function targetUri(a: unknown): vscode.Uri | undefined {
  if (a instanceof vscode.Uri) return a;
  if (a instanceof ModelItem) return a.uri;
  if (a instanceof RunItem) return a.model;
  const ed = vscode.window.activeTextEditor;
  if (ed && ed.document.languageId === 'tasknet') return ed.document.uri;
  return ReportPanelActiveModel();
}

/** When focus is on a report panel there is no active editor; fall back to visible .tn editors. */
function ReportPanelActiveModel(): vscode.Uri | undefined {
  return vscode.window.visibleTextEditors.find(e => e.document.languageId === 'tasknet')?.document.uri;
}

async function runCommand(ctx: vscode.ExtensionContext, a: unknown, kind: RunKind, o: VerifyOptions): Promise<void> {
  const uri = targetUri(a);
  if (!uri) {
    void vscode.window.showInformationMessage('Open a .tn file (or pick one in the TaskSAT sidebar) first.');
    return;
  }
  await run(ctx, uri, kind, o);
}

const KIND_TITLE: Record<RunKind, string> = {
  verify: 'Verifying', lint: 'Linting', structure: 'Rendering structure of', transform: 'Transforming',
};

async function run(ctx: vscode.ExtensionContext, uri: vscode.Uri, kind: RunKind, o: VerifyOptions,
  { quiet = false } = {}): Promise<void> {
  if (runner.running) {
    if (!quiet) void vscode.window.showWarningMessage('A TaskSAT run is already in progress.', 'Cancel it')
      .then(c => c && runner.cancel());
    return;
  }
  if (!vscode.workspace.isTrusted) {
    // Restricted Mode: running the verifier executes a Python program, possibly the
    // workspace's own .venv — exactly what Restricted Mode exists to prevent.
    if (!quiet) {
      void vscode.window.showWarningMessage(
        'TaskSAT cannot verify in Restricted Mode: it would run a Python program. ' +
        'Trust this folder to verify.', 'Manage Workspace Trust')
        .then(c => c && vscode.commands.executeCommand('workbench.trust.manage'));
    }
    return;
  }
  const doc = vscode.workspace.textDocuments.find(d => d.uri.toString() === uri.toString());
  if (doc?.isDirty) await doc.save();

  if (resolveInvocation(uri).kind === 'bundled') {
    try {
      await ensureBundled(output);
    } catch (e) {
      const msg = String(e instanceof Error ? e.message : e);
      const items = e instanceof SetupError && e.noPython ? ['Get Python', 'Show Output'] : ['Show Output'];
      void vscode.window.showErrorMessage(msg, ...items).then(c => {
        if (c === 'Get Python') void vscode.env.openExternal(vscode.Uri.parse('https://www.python.org/downloads/'));
        else if (c === 'Show Output') output.show();
      });
      return;
    }
  }

  const name = modelName(uri);
  status.text = `$(sync~spin) TaskSAT: ${name}`;
  status.tooltip = 'Running — click to show report';
  status.show();

  let result: RunResult;
  try {
    const task = runner.run(uri, kind, o);
    result = quiet ? await task : await vscode.window.withProgress({
      location: vscode.ProgressLocation.Notification,
      title: `TaskSAT: ${KIND_TITLE[kind]} ${name}`,
      cancellable: true,
    }, (_p, token) => {
      token.onCancellationRequested(() => runner.cancel());
      return task;
    });
  } catch (e) {
    updateStatus();
    void vscode.window.showErrorMessage(String(e instanceof Error ? e.message : e));
    return;
  }

  diagnostics.update(uri, result);
  tree.refresh();
  lenses.refresh();
  updateStatus();

  if (notInstalled(result) && resolveInvocation(uri).kind === 'installed') {
    const pip = `${resolvePython(uri)} -m pip install "${INSTALL_SPEC}"`;
    void vscode.window.showErrorMessage(
      'TaskSAT is not installed for this Python. Install it once with pip (see Copy install ' +
      'command), or set "tasksat.pythonPath" to a Python that has it.',
      'Copy install command', 'Open Settings', 'Show Output')
      .then(async c => {
        if (c === 'Copy install command') {
          await vscode.env.clipboard.writeText(pip);
          void vscode.window.setStatusBarMessage('$(check) Install command copied — paste it in a terminal', 5000);
        } else if (c === 'Open Settings') {
          void vscode.commands.executeCommand('workbench.action.openSettings', 'tasksat.pythonPath');
        } else if (c === 'Show Output') output.show();
      });
    return;
  }
  if (result.outcome === 'failed-to-start') {
    void vscode.window.showErrorMessage('Could not start the TaskSAT verifier. See the TaskSAT output.', 'Show Output')
      .then(c => c && output.show());
    return;
  }
  if (result.outcome === 'cancelled') {
    void vscode.window.showInformationMessage(`TaskSAT: ${name} cancelled.`);
    return;
  }

  switch (kind) {
    case 'transform': return openTransformed(uri, result);
    case 'lint': {
      if (quiet) return;
      const n = vscode.languages.getDiagnostics(uri).filter(d => d.source === 'tasksat').length;
      void vscode.window.showInformationMessage(
        n ? `TaskSAT lint: ${n} finding${n === 1 ? '' : 's'} (see Problems).` : 'TaskSAT lint: no findings.');
      return;
    }
    default: {
      const meta = freshMetadata(result);
      if (!meta) {
        void vscode.window.showErrorMessage(
          `TaskSAT: the verifier wrote no results for ${name} (exit ${result.exitCode}).`, 'Show Output')
          .then(c => c && output.show());
        return;
      }
      if (vscode.workspace.getConfiguration('tasksat').get<boolean>('showReportAfterVerify', true) || kind === 'structure') {
        ReportPanel.show(ctx, uri, 'latest', true);
      } else {
        ReportPanel.refreshIfOpen(uri);
      }
      notifyVerdict(name, meta.status, meta.error_message);
    }
  }
}

function notifyVerdict(name: string, s: string, err?: string): void {
  const msg = `TaskSAT: ${name} — ${statusLabel(s)}`;
  switch (s) {
    case 'success':
    case 'structure_only':
      void vscode.window.setStatusBarMessage(`$(pass) ${msg}`, 5000);
      return;
    case 'violated':
    case 'timeout':
      void vscode.window.showWarningMessage(msg);
      return;
    default:
      void vscode.window.showErrorMessage(err ? `${msg}: ${err.split('\n')[0]}` : msg);
  }
}

function openTransformed(uri: vscode.Uri, result: RunResult): void {
  // write_transformed_tasknet() writes <output root>/.tasksat/transformed/<dir of key>/<stem>_transformed.tn
  // (the same root as the schedules — --output-dir = result.cwd).
  const m = result.stdout.match(/Transformed tasknet written to: (.+?\.tn)/);
  const candidates = [
    m?.[1] && (path.isAbsolute(m[1]) ? m[1] : path.join(result.cwd, m[1])),
    path.join(result.cwd, '.tasksat', 'transformed', path.posix.dirname(result.key), `${modelName(uri)}_transformed.tn`),
  ].filter((x): x is string => !!x);
  const f = candidates.find(c => fs.existsSync(c));
  if (f && m) {
    void vscode.window.showTextDocument(vscode.Uri.file(f), { viewColumn: vscode.ViewColumn.Beside, preview: true });
  } else if (/SYNTAX ERROR|TRANSFORM ERROR/.test(result.stdout)) {
    void vscode.window.showErrorMessage('TaskSAT: transformation failed (see Problems / Output).');
  } else {
    void vscode.window.showInformationMessage(
      'TaskSAT: no structural rewrite (auto-instantiation or session flattening) occurred — the transformed net equals the source.');
  }
}

function updateStatus(): void {
  const ed = vscode.window.activeTextEditor;
  if (runner.running) return;
  if (!ed || ed.document.languageId !== 'tasknet') { status.hide(); return; }
  const uri = ed.document.uri;
  const meta = readMetadata(cwdFor(uri), modelKey(uri));
  const icon: Record<string, string> = {
    success: '$(pass-filled)', violated: '$(warning)', unsat: '$(error)', timeout: '$(watch)',
    syntax_error: '$(bracket-error)', wellformedness_error: '$(bracket-error)', error: '$(bracket-error)',
  };
  status.text = `${meta ? icon[meta.status] ?? '$(circle-outline)' : '$(circle-outline)'} TaskSAT: ${statusLabel(meta?.status)}`;
  status.tooltip = meta ? `Last run ${new Date(meta.timestamp).toLocaleString()} — click to show report` : 'Not verified yet';
  status.show();
}

async function pickOptions(): Promise<VerifyOptions | undefined> {
  const d = defaultOptions();
  type Item = vscode.QuickPickItem & { key: string };
  const items: Item[] = [
    { key: 'satisfy', label: 'Satisfy mode', description: '--mode satisfy (any valid schedule; default is optimize)' },
    { key: 'realizability', label: 'Realizability', description: '--realizability  ∀ initial ∃ schedule', picked: d.realizability },
    { key: 'compositional', label: 'Compositional', description: '--compositional  {P}S{P} ⇒ ∀N', picked: d.compositional },
    { key: 'noUnsatCore', label: 'No UNSAT core', description: '--no-unsat-core (single tracked solve, no race)', picked: !d.unsatCore },
    { key: 'timeout', label: 'Validity solve timeout…', description: d.timeout ? `--timeout ${d.timeout}` : 'none', picked: d.timeout > 0 },
    { key: 'propertyTimeout', label: 'Property timeout…', description: d.propertyTimeout ? `--property-timeout ${d.propertyTimeout}` : 'default 10 s', picked: d.propertyTimeout > 0 },
  ];
  const sel = await vscode.window.showQuickPick(items, {
    canPickMany: true, title: 'TaskSAT: verification options', placeHolder: 'Select options, then press Enter',
  });
  if (!sel) return undefined;
  const has = (k: string) => sel.some(s => s.key === k);
  const o: VerifyOptions = {
    mode: has('satisfy') ? 'satisfy' : 'optimize',
    realizability: has('realizability'),
    compositional: has('compositional'),
    unsatCore: !has('noUnsatCore'),
    timeout: 0,
    propertyTimeout: 0,
  };
  const askSeconds = async (title: string, def: number) => {
    const v = await vscode.window.showInputBox({
      title, value: def ? String(def) : '', prompt: 'Seconds (blank or 0 = no limit)',
      validateInput: s => (s.trim() === '' || (Number.isFinite(Number(s)) && Number(s) >= 0) ? undefined : 'Enter a number ≥ 0'),
    });
    return v === undefined ? undefined : Number(v || 0);
  };
  if (has('timeout')) {
    const t = await askSeconds('Phase-1 validity solve timeout', d.timeout || 10);
    if (t === undefined) return undefined;
    o.timeout = t;
  }
  if (has('propertyTimeout')) {
    const t = await askSeconds('Per-property timeout', d.propertyTimeout || 60);
    if (t === undefined) return undefined;
    o.propertyTimeout = t;
  }
  return o;
}

/** For the integration test: tree item classes (commands take them as arguments). */
export const _test = { RunItem, ModelItem, terminalCommand, resolveInvocation, ensureBundled, bundledPython };
