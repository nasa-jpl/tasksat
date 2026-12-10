// "TaskSAT › Models" sidebar: every .tn file in the workspace, with an icon for the
// status of its latest run; children are the timestamped past runs.

import * as path from 'path';
import * as vscode from 'vscode';
import { listRuns, modelKey as keyOf, readMetadata } from './artifacts';
import { cwdFor } from './verifier';

const EXCLUDE = '{**/.tasksat/**,**/node_modules/**,**/.git/**,**/hide/**}';

export function modelName(uri: vscode.Uri): string {
  return path.basename(uri.fsPath, path.extname(uri.fsPath));
}

/** Result-folder key of a model (see artifacts.modelKey). */
export function modelKey(uri: vscode.Uri): string {
  return keyOf(uri.fsPath, cwdFor(uri));
}

export function statusIcon(status: string | undefined): vscode.ThemeIcon {
  switch (status) {
    case 'success': return new vscode.ThemeIcon('pass-filled', new vscode.ThemeColor('testing.iconPassed'));
    case 'violated': return new vscode.ThemeIcon('warning', new vscode.ThemeColor('problemsWarningIcon.foreground'));
    case 'unsat': return new vscode.ThemeIcon('error', new vscode.ThemeColor('testing.iconFailed'));
    case 'timeout': return new vscode.ThemeIcon('watch', new vscode.ThemeColor('problemsWarningIcon.foreground'));
    case 'syntax_error':
    case 'wellformedness_error':
    case 'error': return new vscode.ThemeIcon('bracket-error', new vscode.ThemeColor('testing.iconFailed'));
    case 'structure_only': return new vscode.ThemeIcon('type-hierarchy');
    case undefined: return new vscode.ThemeIcon('circle-outline');
    default: return new vscode.ThemeIcon('question');
  }
}

export function statusLabel(status: string | undefined): string {
  switch (status) {
    case 'success': return 'SAT, all properties hold';
    case 'violated': return 'SAT, property violated';
    case 'unsat': return 'UNSAT';
    case 'timeout': return 'timeout';
    case 'syntax_error': return 'syntax error';
    case 'wellformedness_error': return 'well-formedness error';
    case 'error': return 'error';
    case 'structure_only': return 'structure only';
    case undefined: return 'not verified';
    default: return status;
  }
}

function formatRun(run: string): string {
  // 2026-11-11_22-45-46 -> 2026-11-11 22:45:46
  const m = run.match(/^(\d{4}-\d{2}-\d{2})_(\d{2})-(\d{2})-(\d{2})$/);
  return m ? `${m[1]} ${m[2]}:${m[3]}:${m[4]}` : run;
}

export class ModelItem extends vscode.TreeItem {
  constructor(readonly uri: vscode.Uri) {
    const name = modelName(uri);
    // Results are keyed by the model's path (modelKey), not its file stem.
    const runs = listRuns(cwdFor(uri), modelKey(uri));
    super(name, runs.length ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None);
    const meta = readMetadata(cwdFor(uri), modelKey(uri));
    this.contextValue = 'model';
    this.resourceUri = uri;
    this.iconPath = statusIcon(meta?.status);
    const rel = vscode.workspace.asRelativePath(uri, false);
    this.description = statusLabel(meta?.status);
    this.tooltip = new vscode.MarkdownString(
      `**${name}** — ${statusLabel(meta?.status)}\n\n${rel}` +
      (meta?.timestamp ? `\n\nlast run ${new Date(meta.timestamp).toLocaleString()}` : '') +
      (meta?.duration_sec !== undefined ? ` (${meta.duration_sec} s)` : ''));
    // Click: open the file (and its report beside it, if it has one).
    this.command = { command: 'tasksat.openModel', title: 'Open', arguments: [uri] };
  }
}

export class RunItem extends vscode.TreeItem {
  constructor(readonly model: vscode.Uri, readonly run: string) {
    super(formatRun(run), vscode.TreeItemCollapsibleState.None);
    const meta = readMetadata(cwdFor(model), modelKey(model), run);
    this.contextValue = 'run';
    this.iconPath = statusIcon(meta?.status);
    this.description = [statusLabel(meta?.status), meta?.mode, meta?.duration_sec !== undefined ? `${meta.duration_sec} s` : '']
      .filter(Boolean).join(' · ');
    this.tooltip = meta?.command;
    this.command = { command: 'tasksat.showReport', title: 'Show Report', arguments: [model, run] };
  }
}

export class FolderItem extends vscode.TreeItem {
  constructor(readonly key: string, readonly models: vscode.Uri[], expanded: boolean) {
    super(key, expanded ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed);
    this.contextValue = 'folder';
    this.iconPath = vscode.ThemeIcon.Folder;
    this.description = `${models.length}`;
  }
}

type Node = FolderItem | ModelItem | RunItem;

export class ModelsTreeProvider implements vscode.TreeDataProvider<Node>, vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<Node | undefined>();
  readonly onDidChangeTreeData = this.emitter.event;
  private readonly disposables: vscode.Disposable[] = [];
  private pending: NodeJS.Timeout | undefined;

  constructor() {
    const tn = vscode.workspace.createFileSystemWatcher('**/*.tn', false, true, false);
    const meta = vscode.workspace.createFileSystemWatcher('**/.tasksat/schedules/**/metadata.json');
    for (const w of [tn, meta]) {
      this.disposables.push(w, w.onDidCreate(() => this.refresh()), w.onDidDelete(() => this.refresh()));
    }
    this.disposables.push(meta.onDidChange(() => this.refresh()));
  }

  dispose(): void {
    this.disposables.forEach(d => d.dispose());
  }

  /** Debounced: a run writes several metadata.json files in quick succession. */
  refresh(): void {
    if (this.pending) clearTimeout(this.pending);
    this.pending = setTimeout(() => this.emitter.fire(undefined), 200);
  }

  getTreeItem(n: Node): vscode.TreeItem {
    return n;
  }

  /** Grouped by containing folder (relative to the workspace), sorted by path. */
  async getChildren(n?: Node): Promise<Node[]> {
    if (n instanceof ModelItem) {
      return listRuns(cwdFor(n.uri), modelKey(n.uri)).map(r => new RunItem(n.uri, r));
    }
    if (n instanceof FolderItem) {
      return n.models.map(u => new ModelItem(u));
    }
    if (n) return [];
    const files = await vscode.workspace.findFiles('**/*.tn', EXCLUDE);
    const groups = new Map<string, vscode.Uri[]>();
    for (const u of files) {
      const dir = path.dirname(vscode.workspace.asRelativePath(u, true));
      groups.set(dir, [...(groups.get(dir) ?? []), u]);
    }
    const keys = [...groups.keys()].sort();
    // Few folders: show them open. Many: collapsed, so the tree stays scannable.
    const expanded = keys.length <= 3;
    return keys.map(k => new FolderItem(
      k === '.' ? '(root)' : k,
      groups.get(k)!.sort((a, b) => a.fsPath.localeCompare(b.fsPath)),
      expanded));
  }

  /** Needed for TreeView.reveal(). */
  getParent(): undefined {
    return undefined;
  }
}
