// Report webview. Receives ReportData from the host (src/reportPanel.ts) and renders
// it — originally a port of the retired web UI's report page. The same bundle is the
// standalone report.html the verifier writes for command-line users (see standalone.ts).

import type {
  ErrorTrace, HostToWebview, LintFinding, PropertyResult, ReportData, Schedule, TimelineEvolution, UnsatCore,
  WebviewToHost,
} from '../src/shared';
import { badge, card, fmt, h, icon } from './dom';
import { HostApi, embeddedReport, standaloneHost } from './standalone';
import { TimelineView, destroyCharts, destroyChartsIn, renderAllTimelines, renderScheduleChart, renderSingle, renderStacked, setTaskColors } from './timelineCharts';

declare function acquireVsCodeApi(): HostApi;

/**
 * Two hosts. In VS Code the extension posts ReportData and handles the buttons. As a
 * standalone page (report.html, written by the verifier for command-line users) the
 * data is embedded in the page and the buttons are handled here (standalone.ts).
 */
const STANDALONE = typeof acquireVsCodeApi === 'undefined';
const vscode: HostApi = STANDALONE ? standaloneHost() : acquireVsCodeApi();
interface UiState { timelineView?: TimelineView; singleTimeline?: string; showCommand?: boolean; scheduleTable?: boolean }
const uiState = (): UiState => (vscode.getState() as UiState | undefined) ?? {};
const send = (m: WebviewToHost) => vscode.postMessage(m);

const app = document.getElementById('app')!;
let running = false;


function setRunning(r: boolean): void {
  running = r;
  document.body.classList.toggle('running', r);
  document.querySelectorAll<HTMLButtonElement>('button[data-verify]').forEach(b => { b.disabled = r; });
}

// ---------------------------------------------------------------------------

function renderEmpty(name: string): void {
  destroyCharts();
  app.replaceChildren(
    h('div', { class: 'placeholder' },
      h('p', null, 'No verification results for ', h('strong', null, name), ' yet.'),
      h('p', null, verifyButtons())));
  setRunning(running);
}

function render(d: ReportData): void {
  const scroll = window.scrollY;
  const sameReport = app.dataset.key === `${d.name}/${d.run}/${d.metadata.timestamp}`;
  destroyCharts();
  setTaskColors(d.taskColors);
  app.dataset.key = `${d.name}/${d.run}/${d.metadata.timestamp}`;
  const s = d.metadata.status;

  const sections: (HTMLElement | null)[] = [
    header(d),
    errorAlert(d),
    lintCard(d.lint),
    s === 'unsat' ? unsatCard(d.unsatCore) : null,
    ['success', 'violated', 'unsat'].includes(s) ? checksCard(d) : null,
    s !== 'unsat' && (d.schedule || d.images.gantt) ? scheduleCard(d) : null,
    d.timeline && Object.keys(d.timeline.timelines ?? {}).length ? timelineCard(d) : null,
    d.errors.length ? tracesCard(d.errors, d.schedule) : null,
    diagramsCard(d),
    consoleCard(d.consoleOutput),
  ];
  app.replaceChildren(...sections.filter((x): x is HTMLElement => x !== null));
  setRunning(running);
  if (sameReport) window.scrollTo(0, scroll);
}

// --- header ---------------------------------------------------------------

const STATUS_TEXT: Record<string, [string, string]> = {
  success: ['SAT — all checks pass', 'ok'],
  violated: ['SAT — property violated', 'warn'],
  unsat: ['UNSAT — no valid schedule', 'bad'],
  timeout: ['Timeout', 'warn'],
  syntax_error: ['Syntax error', 'bad'],
  wellformedness_error: ['Well-formedness error', 'bad'],
  error: ['Error', 'bad'],
  structure_only: ['Structure only (no solve)', 'muted'],
};

function verifyButtons(): HTMLElement[] {
  if (STANDALONE) return [];
  return [
    h('button', { class: 'btn primary', 'data-verify': true, onclick: () => send({ type: 'verify' }) }, '▶ Verify'),
    h('button', { class: 'btn', 'data-verify': true, onclick: () => send({ type: 'verifyWithOptions' }) }, '⚙ Options…'),
  ];
}

function header(d: ReportData): HTMLElement {
  const m = d.metadata;
  const [text, kind] = STATUS_TEXT[m.status] ?? [m.status, 'muted'];
  const runSel = STANDALONE ? runLabel(d.run) : h('select', {
    title: 'Show an earlier run',
    onchange: (e: Event) => send({ type: 'selectRun', run: (e.target as HTMLSelectElement).value }),
  },
  h('option', { value: 'latest', selected: d.run === 'latest' }, 'latest'),
  d.runs.map(r => h('option', { value: r, selected: d.run === r }, runLabel(r))));

  return h('div', { class: 'report-header' },
    h('div', { class: 'title-row' },
      h('h1', null, d.name),
      badge(text, kind),
      h('span', { class: 'spinner', title: 'Verification running' }),
      h('div', { class: 'spacer' }),
      h('button', {
        class: 'btn', title: 'What this report shows',
        onclick: () => { const p = document.getElementById('help'); if (p) p.hidden = !p.hidden; },
      }, '?'),
      STANDALONE ? null : h('button', { class: 'btn', onclick: () => send({ type: 'openSource' }) }, 'Open source'),
      ...verifyButtons()),
    h('div', { class: 'meta-row' },
      kv('Run', runSel),
      kv('Mode', m.mode),
      kv('Verified', m.timestamp ? new Date(m.timestamp).toLocaleString() : ''),
      kv('Total', m.duration_sec !== undefined ? `${m.duration_sec} s` : ''),
      m.validity_check_sec !== undefined ? kv('Validity', `${m.validity_check_sec} s`) : null,
      m.property_check_sec !== undefined ? kv('Properties', `${m.property_check_sec} s`) : null,
      d.terminalCommand ? commandButtons() : null),
    d.terminalCommand ? commandBox(d.terminalCommand, d.cwd) : null,
    helpPanel());
}

/**
 * Show / Copy the exact command of this run. The command is long (absolute paths),
 * so it is hidden behind "Show command"; whether the box is open is remembered
 * across runs and refreshes (webview state).
 */
function commandButtons(): HTMLElement {
  const label = () => (uiState().showCommand ? 'Hide command' : 'Show command');
  const toggle = h('button', {
    class: 'btn small', id: 'toggle-command', title: 'Show the exact terminal command of this run',
    onclick: () => {
      const show = !uiState().showCommand;
      vscode.setState({ ...uiState(), showCommand: show });
      const box = document.getElementById('command-box');
      if (box) box.hidden = !show;
      toggle.textContent = label();
    },
  }, label());
  const copy = h('button', {
    class: 'btn small', title: 'Copy the command (with cd to the workspace folder)',
    onclick: () => {
      send({ type: 'copyCommand' });
      copy.textContent = 'Copied';
      setTimeout(() => { copy.textContent = 'Copy command'; }, 1200);
    },
  }, 'Copy command');
  return h('span', { class: 'command-buttons' }, toggle, copy);
}

function commandBox(cmd: string, cwd: string): HTMLElement {
  return h('div', { class: 'command-box', id: 'command-box', hidden: !uiState().showCommand },
    h('div', { class: 'command-box-head' },
      h('span', { class: 'muted small' }, `Runs in ${cwd}`),
      STANDALONE ? null : h('button', {
        class: 'btn small', title: 'Type the command into a terminal — press Enter there to run it',
        onclick: () => send({ type: 'runInTerminal' }),
      }, 'Run in terminal')),
    h('pre', { class: 'command' }, cmd));
}

/** "?" in the header toggles this: what each part of the report means. */
function helpPanel(): HTMLElement {
  const li = (k: string, v: string) => h('li', null, h('strong', null, k), ' — ', v);
  return h('div', { class: 'help', id: 'help', hidden: true },
    h('div', { class: 'help-cols' },
      h('div', null,
        h('h3', null, 'Verification checks'),
        h('ul', null,
          li('Validity ∃∃', 'some initial state admits some valid schedule. UNSAT means none exists.'),
          li('Properties ∀∀', 'each property holds in every valid schedule from every initial state. A violation comes with a counterexample schedule.'),
          li('Realizability ∀∃', 'every allowed initial state admits at least one schedule (opt-in). Catches properties that hold only vacuously.'),
          li('Compositional', 'one session preserves invariant P, so any-length sequence of it does (opt-in).'),
          li('unknown', STANDALONE ? 'the solver hit its time limit — raise it with --property-timeout SECONDS.' : 'the solver hit its time limit — raise it under Options… (property timeout).'))),
      h('div', null,
        h('h3', null, 'Lint and errors'),
        h('ul', null,
          li('Advisory', 'something the spec cannot do or does not say; may be deliberate. Never blocks a run.'),
          li('Proven', 'no schedule can exist (no rule emits this today).'),
          STANDALONE ? null : li('Problems panel', 'syntax, well-formedness and lint findings also appear as squiggles in the editor.')),
        h('h3', null, 'Timeline views'),
        h('ul', null,
          li('Grid', 'one chart per timeline.'),
          li('Stacked with tasks', 'schedule on top, every timeline below, on one time axis.'),
          li('One timeline', 'schedule plus a timeline you pick, drawn larger.'),
          li('Interaction', 'Ctrl+scroll or pinch to zoom, drag to pan, hover to line up an instant.')))),
    h('p', { class: 'small' },
      h('a', { href: '#', onclick: (e: Event) => { e.preventDefault(); send({ type: 'openDocs', page: 'manual' }); } }, 'Manual'), ' · ',
      h('a', { href: '#', onclick: (e: Event) => { e.preventDefault(); send({ type: 'openDocs', page: 'tutorial' }); } }, 'Tutorial'), ' · ',
      h('a', { href: '#', onclick: (e: Event) => { e.preventDefault(); send({ type: 'openDocs' }); } }, 'All documentation…')));
}

/** `2026-12-10_14-05-09` -> `2026-12-10 14:05:09` */
function runLabel(r: string): string {
  return r.replace('_', ' ').replace(/-(\d\d)-(\d\d)$/, ':$1:$2');
}

function kv(k: string, v: Node | string | undefined): HTMLElement | null {
  if (v === undefined || v === '') return null;
  return h('span', { class: 'kv' }, h('span', { class: 'k' }, k), v);
}

// --- errors ---------------------------------------------------------------

function errorAlert(d: ReportData): HTMLElement | null {
  const s = d.metadata.status;
  const msg = d.metadata.error_message;
  const blocks: Record<string, [string, string, string[]]> = {
    syntax_error: ['Syntax error', 'The tasknet file could not be parsed. The location is marked in the editor (Problems panel).', [
      'State timeline values are unquoted identifiers: state(idle, active)', 'Missing semicolons or braces', 'Invalid keywords or identifiers']],
    wellformedness_error: ['Well-formedness error', 'The tasknet parsed but has semantic errors; they are listed in the Problems panel.', [
      'Duplicate property or constraint names', 'Invalid timeline references', 'Invalid task dependencies']],
    error: ['Verification error', 'The verification failed due to an error in the specification.', []],
    timeout: ['Timeout', 'The Phase-1 validity solve hit its time limit. This is not UNSAT: no verdict was reached.', [
      STANDALONE ? 'Raise the limit (--timeout SECONDS)' : 'Raise the limit (Verify with Options… → Validity solve timeout)', 'Try --no-unsat-core (single solve, no portfolio race)']],
  };
  const b = blocks[s];
  if (!b) return null;
  const details = s === 'wellformedness_error' ? wellformednessFromConsole(d.consoleOutput) : [];
  return h('div', { class: `alert ${s === 'timeout' ? 'warn' : 'bad'}` },
    h('h2', null, b[0]),
    h('p', null, b[1]),
    details.length ? h('ol', null, details.map(x => h('li', null, x))) : msg ? h('pre', null, msg) : null,
    b[2].length ? h('details', null, h('summary', null, 'Common causes'), h('ul', null, b[2].map(x => h('li', null, x)))) : null);
}

function wellformednessFromConsole(out?: string): string[] {
  if (!out) return [];
  const i = out.indexOf('WELL-FORMEDNESS ERRORS DETECTED');
  if (i < 0) return [];
  return out.slice(i).split('\n').map(l => l.match(/^\s*\d+\.\s+(\[.*)$/)?.[1]).filter((x): x is string => !!x);
}

// --- lint -----------------------------------------------------------------

function lintCard(lint?: LintFinding[]): HTMLElement | null {
  if (!lint?.length) return null;
  const proven = lint.filter(f => f.severity === 'proven');
  const advisory = lint.filter(f => f.severity === 'advisory');
  const item = (f: LintFinding) => h('li', null, h('code', null, f.rule), ' — ', f.message);
  return card(
    ['Lint ', proven.length ? badge(`${proven.length} proven`, 'bad') : null, ' ',
      advisory.length ? badge(`${advisory.length} advisory`, 'warn') : null],
    [
      proven.length ? h('div', { class: 'alert bad' },
        h('h3', null, 'Proven unschedulable'),
        h('p', { class: 'muted small' }, 'Established from the spec alone, without the solver, and sound.'),
        h('ul', null, proven.map(item))) : null,
      advisory.length ? h('details', { open: !proven.length },
        h('summary', null, `${advisory.length} advisory — may be deliberate`),
        h('p', { class: 'muted small' }, 'These can be wrong: another task, or something outside the plan, may supply what is needed.'),
        h('ul', null, advisory.map(item))) : null,
      h('p', { class: 'muted small' }, 'Lint never blocks a run; the solver remains the authority. Findings also appear in the Problems panel.'),
    ]);
}

// --- unsat ----------------------------------------------------------------

const CATEGORY_TITLES: Record<string, string> = {
  atomic_capacity: 'Atomic resource conflict',
  timeline_range: 'Timeline range violation',
  precondition: 'Precondition violation',
};

function unsatCard(core?: UnsatCore): HTMLElement {
  const body: (HTMLElement | null)[] = [
    h('p', null, 'The SMT solver could not find a schedule that satisfies all constraints.'),
  ];
  if (core && !core.empty) {
    const cats = core.analysis?.categories ?? {};
    for (const [key, c] of Object.entries(cats)) {
      const tasks = c.impacting_tasks ?? [];
      const fields = Object.entries(c).filter(([k]) => !['impacting_tasks', 'explanation'].includes(k));
      body.push(h('div', { class: 'subcard' },
        h('h3', null, CATEGORY_TITLES[key] ?? key.replace(/_/g, ' ')),
        h('dl', null, fields.map(([k, v]) => [h('dt', null, k.replace(/_/g, ' ')), h('dd', null, fmt(v))])),
        c.explanation ? h('p', { class: 'muted small' }, fmt(c.explanation)) : null,
        tasks.length ? h('details', null, h('summary', null, `Impacting tasks (${tasks.length})`),
          h('ul', { class: 'small' }, tasks.map(t => h('li', null,
            h('strong', null, t.id), `: ${t.type} impact ${fmt(t.delta)}, start ${fmt(t.start_range)}, duration ${fmt(t.duration_range)}`)))) : null));
    }
    const sugg = core.analysis?.suggestions ?? [];
    if (sugg.length) body.push(h('div', null, h('h3', null, 'Suggestions'), h('ul', null, sugg.map(s => h('li', null, s)))));
    if (core.raw_core?.length) {
      body.push(h('details', null, h('summary', null, `Constraint labels in the UNSAT core (${core.core_size ?? core.raw_core.length})`),
        h('pre', { class: 'scroll' }, core.raw_core.map((c, i) => `${i + 1}. ${c}`).join('\n'))));
    }
    if (core.raw_smt_formulas?.length) {
      body.push(h('details', null, h('summary', null, `Raw Z3 SMT formulas (${core.raw_smt_formulas.length})`),
        h('pre', { class: 'scroll' }, core.raw_smt_formulas.map((c, i) => `${i + 1}. ${c}`).join('\n'))));
    }
  } else {
    body.push(h('p', null, 'No UNSAT core was computed', core?.empty ? ' (empty core).' : ' (run without --no-unsat-core to get one).'));
    body.push(h('ul', null,
      h('li', null, 'Conflicting temporal constraints (A after B and B after A)'),
      h('li', null, 'Resource constraints that cannot be satisfied simultaneously'),
      h('li', null, 'Timeline bounds or time windows that are too restrictive')));
  }
  return card(['UNSAT: no valid schedule', core?.core_size ? [' ', badge(`${core.core_size} conflicting constraints`, 'bad')] : null],
    body, { kind: 'bad', actions: jsonButton('unsat_core.json') });
}

// --- verification checks --------------------------------------------------

function statusIcon(s: string): HTMLElement {
  if (s === 'holds') return icon('pass', 'Holds');
  if (s === 'violated') return icon('fail', 'Violated');
  if (s === 'none') return icon('none', 'Not run');
  return icon('unknown', 'Unknown');
}

function checksCard(d: ReportData): HTMLElement {
  const props = d.properties ?? [];
  const aa = props.filter(p => p.name !== 'realizability' && p.name !== 'compositional');
  const real = props.find(p => p.name === 'realizability');
  const comp = props.find(p => p.name === 'compositional');
  const isComp = d.metadata.compositional !== undefined && d.metadata.compositional !== null;
  const validityOk = d.metadata.status !== 'unsat';

  let passed = 0, failed = 0, unknown = 0;
  const tally = (s: string) => { if (s === 'holds') passed++; else if (s === 'violated') failed++; else unknown++; };
  tally(validityOk ? 'holds' : 'violated');
  aa.forEach(p => tally(p.status));
  if (real) tally(real.status);
  if (comp) tally(comp.status);
  const total = passed + failed + unknown;

  const aaAgg = aa.some(p => p.status === 'violated') ? 'violated' : aa.some(p => p.status !== 'holds') ? 'unknown' : 'holds';
  const errorProps = new Set(d.errors.map(e => e.property));

  const row = (cls: string, st: HTMLElement, name: Node | string, form: string, detail: Node[], time: string, action?: Node | null) =>
    h('tr', { class: cls }, h('td', { class: 'center' }, st), h('td', null, name), h('td', { class: 'muted' }, form),
      h('td', null, detail), h('td', { class: 'nowrap' }, time), h('td', null, action ?? null));

  const sec = (v?: number) => (v !== undefined && v !== null ? `${v} s` : '');
  const cex = (p: PropertyResult, label: string) => p.counterexample_initial_state
    ? h('div', { class: 'bad-text small' }, `${label}: `,
      Object.entries(p.counterexample_initial_state).map(([k, v]) => `${k} = ${fmt(v)}`).join(', '))
    : null;

  const rows: HTMLElement[] = [
    row('', statusIcon(validityOk ? 'holds' : 'violated'), h('strong', null, 'Validity'), '∃∃',
      [h('code', null, 'exists initial i . exists schedule s . valid(i, s)'),
        h('div', { class: `small ${validityOk ? 'muted' : 'bad-text'}` },
          validityOk ? `A valid schedule exists${isComp ? ' for the projected single session' : ''}.` : 'UNSAT — no valid schedule exists.')],
      sec(d.metadata.validity_check_sec)),
    row('group', aa.length ? statusIcon(aaAgg) : statusIcon('none'), h('strong', null, 'Properties'), '∀∀',
      [h('code', null, 'forall initial i . forall schedule s . valid(i, s) -> property'),
        h('div', { class: 'small muted' }, aa.length
          ? `${aa.length} temporal propert${aa.length === 1 ? 'y' : 'ies'} checked.` : 'No temporal properties — nothing to check.')],
      sec(d.metadata.property_check_sec)),
    ...aa.map(p => row('', statusIcon(p.status),
      h('span', { class: 'indent' }, '└ ', h('code', null, p.name), p.per_session ? [' ', badge('per session', 'info')] : null), '',
      [h('code', null, p.formula ?? ''), p.per_session && p.note ? h('div', { class: 'small muted' }, p.note) : null].filter(Boolean) as Node[],
      sec(p.duration_sec),
      p.status === 'violated' && errorProps.has(p.name)
        ? h('button', { class: 'btn small danger', onclick: () => document.getElementById(`trace-${p.name}`)?.scrollIntoView({ behavior: 'smooth' }) }, 'Error trace')
        : null)),
  ];
  if (!isComp) {
    rows.push(real
      ? row('', statusIcon(real.status), h('strong', null, 'Realizability'), '∀∃',
        [h('code', null, real.formula ?? ''), real.note ? h('div', { class: 'small muted' }, real.note) : null,
          cex(real, 'counterexample initial state')].filter(Boolean) as Node[],
        sec(real.duration_sec), real.status === 'violated' ? jsonButton('realizability_unsat_core.json', 'Unsat core') : null)
      : row('muted', statusIcon('none'), 'Realizability', '∀∃', [h('span', { class: 'small' }, STANDALONE ? 'Not run — enable with --realizability.' : 'Not run — enable with --realizability (Options…).')], ''));
  }
  if (comp) {
    rows.push(row('', statusIcon(comp.status), h('strong', null, 'Compositional proof'), '∀∀·∀∃',
      [h('code', null, comp.formula ?? ''),
        h('div', { class: 'small muted' }, `safety = ${comp.aa ?? '?'}, realizability = ${comp.ae ?? '?'}`, comp.session ? ` (session ${comp.session})` : ''),
        comp.note ? h('div', { class: 'small muted' }, comp.note) : null,
        cex(comp, 'P-state with no P-preserving schedule')].filter(Boolean) as Node[],
      sec(comp.duration_sec), comp.status === 'violated' ? jsonButton('compositional_unsat_core.json', 'Unsat core') : null));
  } else if (!isComp) {
    rows.push(row('muted', statusIcon('none'), 'Compositional proof', '∀∀·∀∃',
      [h('span', { class: 'small' }, 'Not run — enable with --compositional or an invariant compositional { … } block.')], ''));
  }

  const kind = failed ? 'bad' : unknown ? 'warn' : 'ok';
  return card(
    ['Verification checks ', badge(`${passed}/${total} passed`, kind),
      failed ? [' ', badge(`${failed} failed`, 'bad')] : null, unknown ? [' ', badge(`${unknown} unknown`, 'warn')] : null],
    h('table', { class: 'checks' },
      h('thead', null, h('tr', null, ['', 'Check', 'Form', 'Formula / detail', 'Time', ''].map(c => h('th', null, c)))),
      h('tbody', null, rows),
      d.metadata.duration_sec !== undefined
        ? h('tfoot', null, h('tr', null, h('td'), h('td', { colspan: 3, class: 'right' }, 'Total verification time'),
          h('td', { class: 'nowrap' }, h('strong', null, `${d.metadata.duration_sec} s`)), h('td')))
        : null),
    { kind, actions: d.properties ? jsonButton('properties.json') : null });
}

// --- schedule -------------------------------------------------------------

function scheduleTable(s: Schedule): HTMLElement {
  const ids = Object.keys(s).sort((a, b) => (s[a][0] - s[b][0]) || a.localeCompare(b));
  return h('table', { class: 'schedule' },
    h('thead', null, h('tr', null, ['Task', 'Start', 'End', 'Duration'].map(c => h('th', null, c)))),
    h('tbody', null, ids.map(id => {
      const [st, en] = s[id];
      return h('tr', null, h('td', null, h('code', null, id)), h('td', { class: 'num' }, st), h('td', { class: 'num' }, en),
        h('td', { class: 'num' }, typeof st === 'number' && typeof en === 'number' ? +(en - st).toFixed(6) : ''));
    })));
}

function zoomableImage(src: string, alt: string, image: string): HTMLElement {
  const img = h('img', { src, alt, title: STANDALONE ? 'Click to open full size' : 'Click to open in an editor tab', onclick: () => send({ type: 'openImage', image }) });
  const val = h('span', { class: 'muted small zoomval' }, '100%');
  const slider = h('input', {
    type: 'range', min: 25, max: 200, value: 100, step: 5, title: 'Resize',
    oninput: (e: Event) => {
      const v = (e.target as HTMLInputElement).value;
      img.style.width = `${v}%`;
      val.textContent = `${v}%`;
    },
  });
  return h('div', { class: 'figure' },
    h('div', { class: 'figure-tools' }, h('span', { class: 'muted small' }, alt), h('div', { class: 'spacer' }), slider, val),
    h('div', { class: 'figure-box' }, img));
}

/**
 * The schedule as ONE interactive Gantt at full width (the same chart as in the
 * stacked timeline view, same task colours as the images), the task table below it
 * collapsed (state remembered), and the matplotlib image one click away for papers.
 * Old runs without schedule.json fall back to the image.
 */
function scheduleCard(d: ReportData): HTMLElement {
  const n = d.schedule ? Object.keys(d.schedule).length : 0;
  let chart: HTMLElement | null = null;
  if (d.schedule && n) {
    // Fit to the tasks (as the image did): the horizon can be much longer than the plan.
    const times = Object.values(d.schedule).flat().filter((v): v is number => typeof v === 'number');
    const lo = Math.min(...times), hi = Math.max(...times);
    // Round the edges outward to a tidy step so the axis ends on round numbers.
    const span = Math.max(hi - lo, 1);
    const step = 10 ** Math.floor(Math.log10(span)) / 2;
    const min = Math.max(0, Math.floor((lo - span * 0.02) / step) * step);
    const max = Math.ceil((hi + span * 0.02) / step) * step;
    chart = h('div', { class: 'stacked' });
    renderScheduleChart(d.schedule, min, max, chart);
  } else if (d.images.gantt) {
    chart = zoomableImage(d.images.gantt, 'Gantt chart', 'gantt');
  }
  const table = d.schedule ? h('details', {
    class: 'schedule-table', open: !!uiState().scheduleTable,
    ontoggle: (e: Event) => vscode.setState({ ...uiState(), scheduleTable: (e.target as HTMLDetailsElement).open }),
  },
  h('summary', null, `Schedule table (${n} task${n === 1 ? '' : 's'})`),
  h('div', { class: 'table-scroll' }, scheduleTable(d.schedule))) : null;
  const imageButton = d.images.gantt && d.schedule
    ? h('button', { class: 'btn small', title: STANDALONE ? 'Open the Gantt chart image (PNG)' : 'Open the Gantt chart image (PNG) in an editor tab', onclick: () => send({ type: 'openImage', image: 'gantt' }) }, 'Open image')
    : null;
  return card('Schedule', [chart, table], {
    actions: [imageButton, d.schedule ? jsonButton('schedule.json') : null],
  });
}

/**
 * Timeline charts with a Grid / Stacked toggle. The choice is remembered (webview
 * state) and shared by the main card and the counterexample traces.
 */
function timelineViews(ev: TimelineEvolution, schedule: Schedule | undefined): { toggle: HTMLElement; body: HTMLElement } {
  const body = h('div');
  const buttons = {} as Record<TimelineView, HTMLButtonElement>;
  const show = (v: TimelineView) => {
    destroyChartsIn(body);
    body.replaceChildren();
    if (v === 'stacked') {
      const c = h('div', { class: 'stacked' });
      renderStacked(ev, schedule, c);
      body.appendChild(c);
    } else if (v === 'single') {
      const c = h('div', { class: 'stacked' });
      renderSingle(ev, schedule, c, uiState().singleTimeline, id => {
        vscode.setState({ ...uiState(), singleTimeline: id });
        show('single');
      });
      body.appendChild(c);
    } else {
      const c = h('div', { class: 'charts' });
      renderAllTimelines(ev, c);
      body.append(h('p', { class: 'muted small' }, 'Ctrl+scroll or pinch to zoom, drag to pan (time axis).'), c);
    }
    for (const [k, b] of Object.entries(buttons)) b.classList.toggle('active', k === v);
  };
  const choose = (v: TimelineView) => {
    vscode.setState({ ...uiState(), timelineView: v });
    show(v);
  };
  buttons.grid = h('button', { title: 'One chart per timeline', onclick: () => choose('grid') }, 'Grid');
  buttons.stacked = h('button', {
    title: 'Task Gantt with all timelines underneath on one shared, synchronised time axis',
    onclick: () => choose('stacked'),
  }, 'Stacked with tasks');
  buttons.single = h('button', {
    title: 'Task Gantt with one selected timeline (larger), on a shared time axis',
    onclick: () => choose('single'),
  }, 'One timeline');
  show(uiState().timelineView ?? 'grid');
  return { toggle: h('div', { class: 'seg' }, buttons.grid, buttons.stacked, buttons.single), body };
}

function timelineCard(d: ReportData): HTMLElement {
  const v = timelineViews(d.timeline!, d.schedule);
  return card('Timeline evolution', [
    v.body,
    d.images.timeline ? h('details', null, h('summary', null, 'Static timeline plot (matplotlib, with rate slopes)'),
      zoomableImage(d.images.timeline, 'Timeline evolution', 'timeline')) : null,
  ], { actions: [v.toggle, jsonButton('timeline.json')] });
}

function tracesCard(errors: ErrorTrace[], valid?: Schedule): HTMLElement {
  return card(['Property violations ', badge(errors.length, 'bad')],
    errors.map(e => h('div', { class: 'subcard bad', id: `trace-${e.property}` },
      h('div', { class: 'subcard-head' },
        h('strong', null, 'Property: ', h('code', null, e.property)),
        h('div', { class: 'spacer' }),
        jsonButton(`errors/${e.property}_schedule.json`, 'schedule json'),
        jsonButton(`errors/${e.property}_timeline.json`, 'timeline json')),
      e.image ? zoomableImage(e.image, 'Counterexample timeline (red zones = violation)', `errors/${e.property}_timeline`) : null,
      e.schedule ? h('div', { class: 'two-col' },
        h('div', null, h('h3', null, 'Counterexample schedule'), h('div', { class: 'table-scroll' }, scheduleTable(e.schedule))),
        valid ? h('div', null, h('h3', null, 'Valid (optimal) schedule'), h('div', { class: 'table-scroll' }, scheduleTable(valid))) : null)
        : null,
      e.timeline && Object.keys(e.timeline.timelines ?? {}).length
        ? (() => {
          const v = timelineViews(e.timeline!, e.schedule);
          return h('details', null,
            h('summary', null, 'Counterexample timeline charts ', v.toggle),
            v.body);
        })()
        : null)),
    { kind: 'bad' });
}

function diagramsCard(d: ReportData): HTMLElement | null {
  const { structure, temporal } = d.images;
  if (!structure && !temporal) return null;
  const onlyStructure = d.metadata.status === 'structure_only';
  return h('details', { class: 'card', open: onlyStructure },
    h('summary', { class: 'card-summary' }, 'Diagrams'),
    h('div', { class: 'card-body' },
      structure ? [h('h3', null, 'Structure'),
        h('p', { class: 'muted small' }, 'Left: task/taskdef relations (after, containedin, instance→taskdef, mutex, sequence). Right: task↔timeline interactions.'),
        zoomableImage(structure, 'Structure', 'structure')] : null,
      temporal ? [h('h3', null, 'Temporal range specification'),
        h('p', { class: 'muted small' }, 'Tasks laid out by their start/end/duration ranges. Light boxes: possible windows; dark: core windows.'),
        zoomableImage(temporal, 'Temporal ranges', 'temporal')] : null));
}

function consoleCard(out?: string): HTMLElement | null {
  if (!out) return null;
  return h('details', { class: 'card' },
    h('summary', { class: 'card-summary' }, 'Console output'),
    h('div', { class: 'card-body' }, h('pre', { class: 'scroll console' }, out)));
}

function jsonButton(file: string, label = 'json'): HTMLElement {
  return h('button', { class: 'btn small', title: `Open ${file}`, onclick: () => send({ type: 'openJson', file }) }, `{ } ${label}`);
}

// --- start (last: render() needs every const above, e.g. STATUS_TEXT) -------

if (STANDALONE) {
  document.body.classList.add('standalone');
  const d = embeddedReport();
  if (d) render(d); else renderEmpty('this model');
} else {
  window.addEventListener('message', (e: MessageEvent<HostToWebview>) => {
    const m = e.data;
    if (m.type === 'report') render(m.data);
    else if (m.type === 'empty') renderEmpty(m.name);
    else if (m.type === 'running') setRunning(m.running);
  });
  send({ type: 'ready' });
}
