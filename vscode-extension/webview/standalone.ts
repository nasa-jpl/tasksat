// The report as a standalone web page (report.html), for command-line users.
//
// The verifier (src/smt/tasknet_report_html.py) writes report.html beside a run's
// artifacts: this bundle, report.css, and the run's data as JSON in
// <script id="report-data">, images embedded as data: URIs — so the one file works
// anywhere, also e-mailed. This module stands in for the VS Code host: the buttons the
// extension would handle are handled here, in the browser.

import type { ReportData, WebviewToHost } from '../src/shared';

export interface HostApi { postMessage(m: WebviewToHost): void; getState(): unknown; setState(s: unknown): void }

const DOCS_BASE = 'https://nasa-jpl.github.io/tasksat/docs';
const STATE_KEY = 'tasksat-report-ui';

let report: ReportData | undefined;

export function embeddedReport(): ReportData | undefined {
  const el = document.getElementById('report-data');
  if (!el?.textContent) return undefined;
  try {
    report = JSON.parse(el.textContent) as ReportData;
  } catch {
    return undefined;
  }
  return report;
}

export function standaloneHost(): HostApi {
  let mem: unknown = {};
  return {
    getState: () => {
      try { return JSON.parse(localStorage.getItem(STATE_KEY) ?? '{}'); } catch { return mem; }
    },
    setState: (s: unknown) => {
      mem = s;
      try { localStorage.setItem(STATE_KEY, JSON.stringify(s)); } catch { /* file:// without storage */ }
    },
    postMessage: (m: WebviewToHost) => handle(m),
  };
}

function handle(m: WebviewToHost): void {
  switch (m.type) {
    case 'copyCommand': {
      const cmd = report?.terminalCommand;
      if (cmd) copyText(report?.cwd ? `cd ${shellQuote(report.cwd)} && ${cmd}` : cmd);
      break;
    }
    case 'openJson':
      // The artifacts sit beside report.html; works while the page is in its run folder.
      window.open(m.file, '_blank');
      break;
    case 'openImage': {
      const name = String(m.image);
      window.open(name.endsWith('.png') ? name : `${name}.png`, '_blank');
      break;
    }
    case 'openDocs':
      window.open(m.page ? `${DOCS_BASE}/${m.page}` : DOCS_BASE, '_blank');
      break;
    default:
      // verify / openSource / selectRun / runInTerminal: VS Code only; their buttons are not shown.
      break;
  }
}

function copyText(text: string): void {
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
  } else {
    fallbackCopy(text);
  }
}

function fallbackCopy(text: string): void {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand('copy'); } finally { ta.remove(); }
}

function shellQuote(s: string): string {
  return /^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`;
}
