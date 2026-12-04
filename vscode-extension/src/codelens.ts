// "▶ Verify  ⚙ Options  ⎘ Report" above the `tasknet Name {` line.

import * as vscode from 'vscode';
import { readMetadata } from './artifacts';
import { modelKey, statusLabel } from './modelsTree';
import { cwdFor } from './verifier';

export class TaskNetCodeLensProvider implements vscode.CodeLensProvider {
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChangeCodeLenses = this.emitter.event;

  refresh(): void {
    this.emitter.fire();
  }

  provideCodeLenses(doc: vscode.TextDocument): vscode.CodeLens[] {
    let line = 0;
    for (let i = 0; i < doc.lineCount; i++) {
      if (/^\s*tasknet\b/.test(doc.lineAt(i).text)) { line = i; break; }
    }
    const range = new vscode.Range(line, 0, line, 0);
    const meta = readMetadata(cwdFor(doc.uri), modelKey(doc.uri));
    const lenses = [
      new vscode.CodeLens(range, { title: '$(play) Verify', command: 'tasksat.verify', arguments: [doc.uri] }),
      new vscode.CodeLens(range, { title: '$(settings-gear) Options…', command: 'tasksat.verifyWithOptions', arguments: [doc.uri] }),
      new vscode.CodeLens(range, { title: '$(type-hierarchy) Structure', command: 'tasksat.structure', arguments: [doc.uri] }),
    ];
    if (meta) {
      lenses.push(new vscode.CodeLens(range, {
        title: `$(preview) Report: ${statusLabel(meta.status)}`, command: 'tasksat.showReport', arguments: [doc.uri],
      }));
    }
    return lenses;
  }
}
