// Turns a verifier run into Problems-panel diagnostics.
//
// The verifier does not carry source locations except for syntax errors
// ("... on line N"). For the rest (well-formedness errors, lint findings) we anchor
// the diagnostic on the declaration of the first quoted identifier in the message
// (`'T1'`, `timeline 'battery'`) when it can be found, else on line 1. Precise
// locations would need line numbers on AST nodes — a later change in Python.

import * as fs from 'fs';
import * as vscode from 'vscode';
import { readJson, readMetadata, runDir } from './artifacts';
import type { LintFinding, Metadata } from './shared';
import type { RunResult } from './verifier';
import * as path from 'path';

const SOURCE = 'tasksat';

function lineRange(doc: string[], line: number): vscode.Range {
  const l = Math.max(0, Math.min(line, doc.length - 1));
  const text = doc[l] ?? '';
  const first = text.search(/\S/);
  return new vscode.Range(l, first < 0 ? 0 : first, l, text.length);
}

/** Line of the declaration of `id` (task/taskdef/timeline/prop/param), or any mention. */
function findIdentifier(doc: string[], id: string): vscode.Range | undefined {
  const esc = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const decl = new RegExp(
    `^\\s*(?:(?:request|optional)\\s+)?(?:task|taskdef|prop|param)\\s+${esc}\\b|^\\s*${esc}\\s*:`);
  const any = new RegExp(`\\b${esc}\\b`);
  const strip = (s: string) => s.replace(/\/\/.*$|#.*$/, '');
  for (const re of [decl, any]) {
    for (let i = 0; i < doc.length; i++) {
      const m = re.exec(strip(doc[i]));
      if (m) {
        const col = doc[i].search(any);
        return new vscode.Range(i, Math.max(col, 0), i, Math.max(col, 0) + id.length);
      }
    }
  }
  return undefined;
}

function anchor(doc: string[], message: string): vscode.Range {
  for (const m of message.matchAll(/'([A-Za-z_][\w]*)'/g)) {
    const r = findIdentifier(doc, m[1]);
    if (r) return r;
  }
  return lineRange(doc, 0);
}

/** "on line 12" / "at line 12" in a parser/lexer message → 0-based line. */
function syntaxLine(message: string): number | undefined {
  const m = message.match(/\bline (\d+)/);
  return m ? Number(m[1]) - 1 : undefined;
}

/** Numbered items printed by check_wellformedness ("1. [Category] message"). */
function wellformednessErrors(stdout: string): string[] {
  const i = stdout.indexOf('WELL-FORMEDNESS ERRORS DETECTED');
  if (i < 0) return [];
  return stdout.slice(i).split('\n')
    .map(l => l.match(/^\s*\d+\.\s+(\[.*)$/)?.[1])
    .filter((s): s is string => !!s);
}

/** Lint findings printed to stdout (`--lint-only` writes no lint.json). */
function lintFromStdout(stdout: string): LintFinding[] {
  const i = stdout.indexOf('\nLINT\n');
  if (i < 0) return [];
  const out: LintFinding[] = [];
  let severity: LintFinding['severity'] = 'advisory';
  for (const line of stdout.slice(i).split('\n')) {
    if (/proven unschedulable/.test(line)) severity = 'proven';
    else if (/advisory \(may be deliberate\)/.test(line)) severity = 'advisory';
    const m = line.match(/^\s+\d+\.\s+\[([\w-]+)\]\s+(.*)$/);
    if (m) out.push({ severity, rule: m[1], message: m[2] });
    if (/Lint never blocks a run/.test(line)) break;
  }
  return out;
}

export class TaskSatDiagnostics implements vscode.Disposable {
  private readonly collection = vscode.languages.createDiagnosticCollection(SOURCE);

  dispose(): void {
    this.collection.dispose();
  }

  clear(uri: vscode.Uri): void {
    this.collection.delete(uri);
  }

  clearAll(): void {
    this.collection.clear();
  }

  /** Update diagnostics for `uri` from a finished run. */
  update(uri: vscode.Uri, result: RunResult): void {
    if (result.outcome !== 'completed') return;
    let text: string[];
    try {
      text = fs.readFileSync(uri.fsPath, 'utf8').split(/\r?\n/);
    } catch {
      return;
    }
    const diags: vscode.Diagnostic[] = [];
    const add = (range: vscode.Range, message: string, severity: vscode.DiagnosticSeverity, code?: string) => {
      const d = new vscode.Diagnostic(range, message, severity);
      d.source = SOURCE;
      if (code) d.code = code;
      diags.push(d);
    };

    // Runs that write metadata.json (verify, structure) are authoritative; lint and
    // transform runs write nothing, so read their stdout. Only trust metadata written
    // during this run (it could be left over from an earlier one).
    const meta = result.kind === 'verify' || result.kind === 'structure'
      ? freshMetadata(result) : undefined;
    const out = result.stdout;

    // --- syntax error ---
    const syntax = meta?.status === 'syntax_error'
      ? meta.error_message ?? ''
      : out.match(/SYNTAX ERROR:\s*(.*)/)?.[1] ?? (/Parse error|SyntaxError/.test(result.stderr) ? lastLine(result.stderr) : undefined);
    if (syntax !== undefined && syntax !== '') {
      const line = syntaxLine(syntax);
      const msg = syntax.replace(/^Parse error:\s*/, '');
      add(line !== undefined ? lineRange(text, line) : lineRange(text, 0), msg,
        vscode.DiagnosticSeverity.Error, 'syntax');
    }

    // --- well-formedness ---
    for (const e of wellformednessErrors(out)) {
      add(anchor(text, e), e, vscode.DiagnosticSeverity.Error, 'wellformedness');
    }

    // --- other verification errors (transform errors, compositional refusal, ...) ---
    if (meta?.status === 'error') {
      const msg = (meta.error_message ?? 'Verification error').split('\n\nTraceback')[0];
      add(anchor(text, msg), msg, vscode.DiagnosticSeverity.Error, 'error');
    }

    // --- lint ---
    const lint = result.kind === 'verify' && meta
      ? readJson<LintFinding[]>(path.join(runDir(result.cwd, result.key), 'lint.json')) ?? []
      : lintFromStdout(out);
    for (const f of lint) {
      add(anchor(text, f.message), f.message,
        f.severity === 'proven' ? vscode.DiagnosticSeverity.Error : vscode.DiagnosticSeverity.Warning,
        f.rule);
    }

    // --- UNSAT: one summary diagnostic so it shows in Problems too ---
    if (meta?.status === 'unsat') {
      add(lineRange(text, 0), 'UNSAT: no valid schedule exists. See the TaskSAT report for the UNSAT core.',
        vscode.DiagnosticSeverity.Error, 'unsat');
    }

    this.collection.set(uri, diags);
  }
}

function lastLine(s: string): string {
  const lines = s.trim().split('\n');
  return lines[lines.length - 1] ?? '';
}

/** latest/metadata.json, if it was written by `result`'s run (not a stale one). */
export function freshMetadata(result: RunResult): Metadata | undefined {
  const meta = readMetadata(result.cwd, result.key);
  if (!meta?.timestamp) return undefined;
  const written = Date.parse(meta.timestamp);
  const started = Date.now() - result.durationSec * 1000 - 2000;
  return Number.isNaN(written) || written >= started ? meta : undefined;
}
