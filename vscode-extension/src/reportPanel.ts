// The report webview: one panel per model, reused and refreshed on every run.
// The host reads the artifacts (artifacts.ts) and posts a typed ReportData; the
// webview (webview/main.ts) renders it. All scripts/styles are local (strict CSP).

import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { loadReport, runDir } from './artifacts';
import { modelKey, modelName } from './modelsTree';
import type { HostToWebview, WebviewToHost } from './shared';
import { Invocation, cwdFor, resolveInvocation } from './verifier';
import { openDocs } from './docs';

export class ReportPanel {
  private static readonly panels = new Map<string, ReportPanel>();
  private run = 'latest';
  private ready = false;
  private running = false;

  static show(ctx: vscode.ExtensionContext, model: vscode.Uri, run = 'latest', preserveFocus = false): ReportPanel {
    const key = model.toString();
    let p = ReportPanel.panels.get(key);
    if (p) {
      p.panel.reveal(undefined, preserveFocus);
    } else {
      p = new ReportPanel(ctx, model, preserveFocus);
      ReportPanel.panels.set(key, p);
    }
    p.run = run;
    p.refresh();
    return p;
  }

  /** Refresh an open panel after a run (no-op when the model has no panel). */
  static refreshIfOpen(model: vscode.Uri): void {
    const p = ReportPanel.panels.get(model.toString());
    if (p) { p.run = 'latest'; p.refresh(); }
  }

  static openModels(): vscode.Uri[] {
    return [...ReportPanel.panels.values()].map(p => p.model);
  }

  static setRunning(running: boolean): void {
    for (const p of ReportPanel.panels.values()) {
      p.running = running;
      p.post({ type: 'running', running });
    }
  }

  private readonly panel: vscode.WebviewPanel;

  private constructor(private readonly ctx: vscode.ExtensionContext, private readonly model: vscode.Uri, preserveFocus: boolean) {
    const cwd = cwdFor(model);
    this.panel = vscode.window.createWebviewPanel(
      'tasksat.report',
      `TaskSAT: ${modelName(model)}`,
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus },
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [
          vscode.Uri.joinPath(ctx.extensionUri, 'dist'),
          vscode.Uri.joinPath(ctx.extensionUri, 'webview'),
          vscode.Uri.file(path.join(cwd, '.tasksat')),
        ],
      });
    this.panel.iconPath = vscode.Uri.joinPath(ctx.extensionUri, 'media', 'tasksat.svg');
    this.panel.webview.html = this.html();
    this.panel.onDidDispose(() => ReportPanel.panels.delete(model.toString()));
    this.panel.webview.onDidReceiveMessage((m: WebviewToHost) => this.onMessage(m));
  }

  private post(m: HostToWebview): void {
    if (this.ready) void this.panel.webview.postMessage(m);
  }

  private refresh(): void {
    if (!this.ready) return; // 'ready' from the webview triggers the first load
    const cwd = cwdFor(this.model);
    const data = loadReport(cwd, modelKey(this.model), this.run,
      f => this.panel.webview.asWebviewUri(vscode.Uri.file(f)).toString());
    if (!data) {
      this.post({ type: 'empty', name: modelName(this.model) });
      this.post({ type: 'running', running: this.running });
      return;
    }
    data.terminalCommand = terminalCommand(data.metadata.command, resolveInvocation(this.model));
    this.panel.title = `TaskSAT: ${data.name}${this.run === 'latest' ? '' : ` @ ${this.run}`}`;
    this.post({ type: 'report', data });
    this.post({ type: 'running', running: this.running });
  }

  private async onMessage(m: WebviewToHost): Promise<void> {
    const dir = runDir(cwdFor(this.model), modelKey(this.model), this.run);
    switch (m.type) {
      case 'ready':
        this.ready = true;
        this.refresh();
        break;
      case 'verify':
        await vscode.commands.executeCommand('tasksat.verify', this.model);
        break;
      case 'verifyWithOptions':
        await vscode.commands.executeCommand('tasksat.verifyWithOptions', this.model);
        break;
      case 'openSource':
        await vscode.window.showTextDocument(this.model, { viewColumn: vscode.ViewColumn.One });
        break;
      case 'openJson': {
        const f = path.join(dir, path.normalize(m.file).replace(/^(\.\.[/\\])+/, ''));
        if (fs.existsSync(f)) {
          await vscode.window.showTextDocument(vscode.Uri.file(f), { viewColumn: vscode.ViewColumn.Beside, preview: true });
        }
        break;
      }
      case 'openImage': {
        const name = m.image.endsWith('.png') ? m.image : `${m.image}.png`;
        const f = path.join(dir, path.normalize(name).replace(/^(\.\.[/\\])+/, ''));
        if (fs.existsSync(f)) await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(f), vscode.ViewColumn.Beside);
        break;
      }
      case 'selectRun':
        this.run = m.run;
        this.refresh();
        break;
      case 'copyCommand':
      case 'runInTerminal': {
        const cwd = cwdFor(this.model);
        const meta = loadReport(cwd, modelKey(this.model), this.run, f => f)?.metadata;
        const cmd = terminalCommand(meta?.command, resolveInvocation(this.model));
        if (!cmd) break;
        if (m.type === 'copyCommand') {
          await vscode.env.clipboard.writeText(`cd ${shellQuote(cwd)} && ${cmd}`);
          void vscode.window.setStatusBarMessage('$(check) TaskSAT command copied', 3000);
        } else {
          // Typed but not executed: the user presses Enter (and can edit flags first).
          const t = vscode.window.terminals.find(x => x.name === 'TaskSAT')
            ?? vscode.window.createTerminal({ name: 'TaskSAT', cwd });
          t.show();
          t.sendText(`cd ${shellQuote(cwd)} && ${cmd}`, false);
        }
        break;
      }
      case 'openDocs':
        await openDocs(m.page);
        break;
    }
  }

  private html(): string {
    const w = this.panel.webview;
    const nonce = crypto.randomBytes(16).toString('base64');
    const css = w.asWebviewUri(vscode.Uri.joinPath(this.ctx.extensionUri, 'webview', 'report.css'));
    const js = w.asWebviewUri(vscode.Uri.joinPath(this.ctx.extensionUri, 'dist', 'webview.js'));
    const csp = [
      `default-src 'none'`,
      `img-src ${w.cspSource} data:`,
      `style-src ${w.cspSource} 'unsafe-inline'`,
      `script-src 'nonce-${nonce}'`,
      `font-src ${w.cspSource}`,
    ].join('; ');
    const body = `<div id="app"><div class="placeholder">Loading…</div></div>
<script nonce="${nonce}" src="${js}"></script>`;
    return `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${css}">
</head><body>${body}</body></html>`;
  }
}

/**
 * The verifier records its command as `python <argv...>` (shell-quoted). Swap in the
 * interpreter the extension actually uses, so the command runs as-is in a terminal.
 */
/**
 * The recorded command (metadata.json), made runnable here: `python` becomes the
 * resolved interpreter, and an installed-package run (`tasksat ...` or
 * `python -m tasksat ...`) uses the verifier this window would run.
 */
export function terminalCommand(recorded: string | undefined, inv: Invocation): string | undefined {
  if (!recorded) return undefined;
  const installed = /^(?:tasksat|python3? -m tasksat)(?=\s|$)/;
  if (installed.test(recorded)) {
    return recorded.replace(installed, [inv.command, ...inv.prefix].map(shellQuote).join(' '));
  }
  return recorded.replace(/^python3?(?=\s)/, shellQuote(inv.python));
}

function shellQuote(s: string): string {
  return /^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`;
}
