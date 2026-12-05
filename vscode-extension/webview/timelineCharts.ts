// Interactive timeline charts — port of src/smt/static/js/timeline_charts.js.
// Same data conversion per timeline type; Bootstrap markup replaced by report.css
// classes, and colors taken from the VS Code theme so charts follow light/dark.

//
// Two views over the same data (the report offers a toggle between them):
//   grid     one card per timeline, each zoomed independently (renderAllTimelines)
//   stacked  an interactive Gantt of the schedule with every timeline underneath on
//            one shared time axis: zoom/pan is synchronised and a hover cursor marks
//            the same instant on every chart (renderStacked)

import {
  BarController, BarElement, CategoryScale, Chart, ChartConfiguration, Filler, LineController,
  LineElement, LinearScale, Plugin, PointElement, Tooltip,
} from 'chart.js';
import zoomPlugin from 'chartjs-plugin-zoom';
import type { Schedule, TimelineData, TimelineEvolution } from '../src/shared';
import { badge, h } from './dom';

Chart.register(LineController, LineElement, PointElement, BarController, BarElement, LinearScale,
  CategoryScale, Filler, Tooltip, zoomPlugin);

export type TimelineView = 'grid' | 'stacked' | 'single';

let charts: Chart[] = [];

/** Destroy charts from a previous render (canvases are about to be replaced). */
export function destroyCharts(): void {
  while (charts.length) charts.pop()!.destroy();
}

/** Destroy only the charts drawn inside `el` (used when a view is toggled). */
export function destroyChartsIn(el: HTMLElement): void {
  charts = charts.filter(c => {
    if (el.contains(c.canvas)) { c.destroy(); return false; }
    return true;
  });
}

/** Stacked view: y-axes get the same width so every plot area starts at the same x pixel. */
const AXIS_WIDTH = 120;

/** Charts sharing one time axis: synchronised zoom/pan and a common hover cursor. */
class SyncGroup {
  readonly charts: Chart[] = [];
  hoverX: number | null = null;
  private syncing = false;

  constructor(readonly min: number, readonly max: number, readonly reset: HTMLButtonElement) {
    reset.addEventListener('click', () => this.resetAll());
  }

  /** Copy the x-range of `src` (just zoomed/panned) onto every other chart. */
  sync(src: Chart): void {
    if (this.syncing) return;
    this.syncing = true;
    const { min, max } = src.scales.x;
    for (const c of this.charts) {
      if (c === src) continue;
      c.options.scales!.x!.min = min;
      c.options.scales!.x!.max = max;
      c.update('none');
    }
    this.syncing = false;
    this.reset.style.display = '';
  }

  resetAll(): void {
    for (const c of this.charts) {
      c.options.scales!.x!.min = this.min;
      c.options.scales!.x!.max = this.max;
      c.update('none');
    }
    this.reset.style.display = 'none';
  }

  setHover(x: number | null): void {
    if (x === this.hoverX) return;
    this.hoverX = x;
    for (const c of this.charts) c.draw();
  }

  /** Per-chart plugin: report the hovered time, and draw the shared cursor line. */
  cursor(): Plugin {
    return {
      id: 'tasksatCursor',
      afterEvent: (chart, args) => {
        const e = args.event;
        const a = chart.chartArea;
        if (e.type === 'mousemove' && e.x !== null && a && e.x >= a.left && e.x <= a.right) {
          this.setHover(chart.scales.x.getValueForPixel(e.x) ?? null);
        } else if (e.type === 'mouseout') {
          this.setHover(null);
        }
      },
      afterDraw: chart => {
        if (this.hoverX === null) return;
        const a = chart.chartArea;
        const x = chart.scales.x.getPixelForValue(this.hoverX);
        if (x < a.left || x > a.right) return;
        const ctx = chart.ctx;
        ctx.save();
        ctx.strokeStyle = cssVar('--vscode-editorCursor-foreground', '#888');
        ctx.globalAlpha = 0.7;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(x, a.top);
        ctx.lineTo(x, a.bottom);
        ctx.stroke();
        ctx.restore();
      },
    };
  }
}

function cssVar(name: string, fallback: string): string {
  return getComputedStyle(document.body).getPropertyValue(name).trim() || fallback;
}

const COLORS: Record<string, string> = {
  state: '75, 192, 192', atomic: '75, 192, 192', rate: '54, 162, 235',
  cumulative: '153, 102, 255', claimable: '255, 159, 64',
};

export function renderAllTimelines(ev: TimelineEvolution, container: HTMLElement): void {
  for (const [id, data] of Object.entries(ev.timelines)) {
    container.appendChild(renderTimeline(id, data, ev.zones));
  }
}

function renderTimeline(id: string, data: TimelineData, zones: number[], group?: SyncGroup, tall = false): HTMLElement {
  const canvas = h('canvas');
  const reset = h('button', { class: 'btn small', title: 'Reset zoom and pan', style: 'display:none' }, '↺ Reset zoom');
  const wrap = h('div', { class: group ? 'chart-row' : 'chart-card' },
    h('div', { class: 'chart-head' }, h('span', null, h('strong', null, id), ' ', badge(data.type, 'muted')), group ? null : reset),
    h('div', { class: tall ? 'chart-box tall' : group ? 'chart-box short' : 'chart-box' }, canvas));

  const { labels, values, stateNames } = convert(data, zones);
  const rgb = COLORS[data.type] ?? '54, 162, 235';
  const stepped = data.type === 'state' || data.type === 'atomic' || data.type === 'claimable';
  const fg = cssVar('--vscode-foreground', '#888');
  const grid = cssVar('--vscode-panel-border', 'rgba(128,128,128,0.2)');

  const config: ChartConfiguration<'line', { x: number; y: number }[]> = {
    type: 'line',
    data: {
      datasets: [{
        label: data.type === 'claimable' ? 'Available' : 'Value',
        data: labels.map((x, i) => ({ x, y: values[i] })),
        stepped: stepped ? 'before' : false,
        borderColor: `rgb(${rgb})`,
        backgroundColor: `rgba(${rgb}, ${data.type === 'claimable' ? 0.3 : 0.1})`,
        fill: data.type === 'claimable',
        tension: 0,
        pointRadius: 2,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      color: fg,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: stateNames
            ? { label: ctx => `${stateNames[ctx.parsed.y ?? -1] ?? ctx.parsed.y}` }
            : {},
        },
        zoom: zoomOptions(group, reset),
      },
      scales: {
        x: {
          type: 'linear',
          ...(group ? { min: group.min, max: group.max } : {}),
          title: { display: !group, text: 'Time', color: fg },
          ticks: { color: fg },
          grid: { color: grid },
        },
        y: {
          ...(group ? { afterFit: (sc: { width: number }) => { sc.width = AXIS_WIDTH; } } : {}),
          title: { display: !group, text: data.type === 'state' ? 'State' : 'Value', color: fg },
          beginAtZero: data.type === 'atomic' || data.type === 'claimable',
          grid: { color: grid },
          ticks: {
            color: fg,
            ...(stateNames || data.type === 'atomic' ? { stepSize: 1 } : {}),
            ...(stateNames ? { callback: (v: string | number) => stateNames[Number(v)] ?? '' } : {}),
          },
        },
      },
      interaction: { mode: 'nearest', axis: 'x', intersect: false },
    },
    plugins: group ? [group.cursor()] : [],
  };

  // Chart needs the canvas attached to measure it; defer until it is in the DOM.
  requestAnimationFrame(() => {
    const chart = new Chart(canvas, config);
    charts.push(chart);
    if (group) group.charts.push(chart);
    else reset.addEventListener('click', () => { chart.resetZoom(); reset.style.display = 'none'; });
  });
  return wrap;
}

/** Zoom/pan on the time axis; in a group the other charts follow. */
function zoomOptions(group: SyncGroup | undefined, reset: HTMLElement) {
  const moved = group
    ? ({ chart }: { chart: Chart }) => group.sync(chart)
    : () => { reset.style.display = ''; };
  return {
    // Wheel zoom only with Ctrl held, so plain scrolling scrolls the report. A trackpad
    // pinch arrives as Ctrl+wheel, so pinch-to-zoom still works without a key.
    zoom: { wheel: { enabled: true, modifierKey: 'ctrl' as const }, pinch: { enabled: true }, mode: 'x' as const, onZoom: moved },
    pan: { enabled: true, mode: 'x' as const, onPan: moved },
  };
}

// Task colours come from the verifier (task_colors.json: by taskdef / session, the
// same colours as the Gantt and structure images). Runs from before that file
// existed fall back to the same palette (matplotlib Set3) by row.
const SET3 = [
  '#8dd3c7', '#ffffb3', '#bebada', '#fb8072', '#80b1d3', '#fdb462',
  '#b3de69', '#fccde5', '#d9d9d9', '#bc80bd', '#ccebc5', '#ffed6f',
];
let taskColors: Record<string, string> = {};

/** Set the task -> colour map for the current report (call before rendering). */
export function setTaskColors(c: Record<string, string> | undefined): void {
  taskColors = c ?? {};
}

/**
 * Stacked view: interactive Gantt of `schedule` on top, then every timeline, all
 * on one time axis [zones[0], zones[last]].
 */
export function renderStacked(ev: TimelineEvolution, schedule: Schedule | undefined, container: HTMLElement): void {
  const group = stackHeader(ev, container);
  if (schedule && Object.keys(schedule).length) container.appendChild(renderGantt(schedule, group));
  for (const [id, data] of Object.entries(ev.timelines)) {
    container.appendChild(renderTimeline(id, data, ev.zones, group));
  }
}

/**
 * Single view: the task Gantt plus ONE timeline (picked from a dropdown, drawn
 * taller), on the shared time axis. `selected` falls back to the first timeline.
 */
export function renderSingle(
  ev: TimelineEvolution, schedule: Schedule | undefined, container: HTMLElement,
  selected: string | undefined, onSelect: (id: string) => void,
): void {
  const ids = Object.keys(ev.timelines);
  const id = selected && ids.includes(selected) ? selected : ids[0];
  const pick = h('select', {
    title: 'Timeline to show against the schedule',
    onchange: (e: Event) => onSelect((e.target as HTMLSelectElement).value),
  }, ids.map(t => h('option', { value: t, selected: t === id }, `${t} (${ev.timelines[t].type})`)));
  const group = stackHeader(ev, container, h('label', { class: 'small' }, 'Timeline ', pick));
  if (schedule && Object.keys(schedule).length) container.appendChild(renderGantt(schedule, group));
  if (id) container.appendChild(renderTimeline(id, ev.timelines[id], ev.zones, group, true));
}

/**
 * The interactive Gantt on its own (the Schedule card): hover for start/end/duration,
 * Ctrl+scroll or pinch to zoom, drag to pan. Spans [min, max] (the caller fits it to
 * the tasks, like the Gantt image; Reset zoom returns there).
 */
export function renderScheduleChart(schedule: Schedule, min: number, max: number, container: HTMLElement): void {
  const reset = h('button', { class: 'btn small', title: 'Reset zoom and pan', style: 'display:none' }, '↺ Reset zoom');
  const group = new SyncGroup(min, max, reset);
  container.appendChild(h('div', { class: 'stack-tools' },
    h('span', { class: 'muted small' }, 'Hover a bar for its times. Ctrl+scroll or pinch to zoom, drag to pan.'),
    h('div', { class: 'spacer' }), reset));
  container.appendChild(renderGantt(schedule, group, 34));
}

/** Hint line + shared reset button for the synchronised views. */
function stackHeader(ev: TimelineEvolution, container: HTMLElement, extra?: HTMLElement): SyncGroup {
  const zones = ev.zones;
  const reset = h('button', { class: 'btn small', title: 'Reset zoom and pan on all charts', style: 'display:none' }, '↺ Reset zoom');
  const group = new SyncGroup(zones[0] ?? 0, zones[zones.length - 1] ?? 1, reset);
  container.appendChild(h('div', { class: 'stack-tools' },
    extra ?? null,
    h('span', { class: 'muted small' }, 'Ctrl+scroll or pinch to zoom, drag to pan — charts move together. Hover to line up an instant.'),
    h('div', { class: 'spacer' }), reset));
  return group;
}

function renderGantt(schedule: Schedule, group: SyncGroup, rowPx = 24): HTMLElement {
  const tasks = Object.keys(schedule).sort((a, b) => (schedule[a][0] - schedule[b][0]) || a.localeCompare(b));
  const canvas = h('canvas');
  const height = Math.max(90, tasks.length * rowPx + 30);
  const wrap = h('div', { class: 'chart-row gantt' },
    h('div', { class: 'chart-head' }, h('span', null, h('strong', null, 'Tasks'), ' ', badge(`${tasks.length}`, 'muted'))),
    h('div', { class: 'chart-box', style: `height:${height}px` }, canvas));
  const fg = cssVar('--vscode-foreground', '#888');
  const grid = cssVar('--vscode-panel-border', 'rgba(128,128,128,0.2)');

  const config: ChartConfiguration<'bar', [number, number][], string> = {
    type: 'bar',
    data: {
      labels: tasks,
      datasets: [{
        data: tasks.map(t => [schedule[t][0], schedule[t][1]] as [number, number]),
        backgroundColor: tasks.map((t, i) => taskColors[t] ?? SET3[i % SET3.length]),
        borderColor: 'rgba(0, 0, 0, 0.55)',
        borderWidth: 1,
        borderRadius: 2,
        borderSkipped: false,
        barPercentage: 0.75,
        categoryPercentage: 0.9,
      }],
    },
    options: {
      indexAxis: 'y',
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: ctx => {
              const [st, en] = ctx.raw as [number, number];
              return `${st} – ${en}  (duration ${+(en - st).toFixed(6)})`;
            },
          },
        },
        zoom: zoomOptions(group, h('span')),
      },
      scales: {
        x: { type: 'linear', min: group.min, max: group.max, position: 'top', ticks: { color: fg }, grid: { color: grid } },
        y: {
          type: 'category',
          afterFit: (sc: { width: number }) => { sc.width = AXIS_WIDTH; },
          ticks: { color: fg, autoSkip: false },
          grid: { display: false },
        },
      },
    },
    plugins: [group.cursor()],
  };

  requestAnimationFrame(() => {
    const chart = new Chart(canvas, config);
    charts.push(chart);
    group.charts.push(chart);
  });
  return wrap;
}

interface Series { labels: number[]; values: number[]; stateNames?: string[] }

function convert(data: TimelineData, zones: number[]): Series {
  switch (data.type) {
    case 'state':
    case 'atomic': return convertStep(data.values, zones, data.type);
    case 'rate': return convertRate(data.values, zones);
    case 'cumulative': return convertCumulative(data.values as number[], zones);
    case 'claimable': return convertClaimable(data.values as number[], zones);
    default: return convertCumulative(data.values as number[], zones);
  }
}

function convertStep(values: unknown[], zones: number[], type: string): Series {
  const labels: number[] = [];
  const out: number[] = [];
  const stateMap = new Map<string, number>();
  for (let i = 0; i < values.length; i++) {
    const start = zones[i];
    const end = zones[i + 1] ?? zones[i];
    let v: number;
    if (type === 'state') {
      const s = String(values[i]);
      if (!stateMap.has(s)) stateMap.set(s, stateMap.size);
      v = stateMap.get(s)!;
    } else {
      v = typeof values[i] === 'number' ? (values[i] as number) : values[i] ? 1 : 0;
    }
    labels.push(start); out.push(v);
    if (end !== start) { labels.push(end); out.push(v); }
  }
  return { labels, values: out, stateNames: type === 'state' ? [...stateMap.keys()] : undefined };
}

/**
 * Rate timelines: each zone carries {start_value, end_value, rate}, so the exact
 * piecewise-linear curve is the zone endpoints. (The legacy web JS read a `value`
 * field the verifier does not write, and drew nothing.)
 */
function convertRate(values: unknown[], zones: number[]): Series {
  const labels: number[] = [];
  const out: number[] = [];
  values.forEach((raw, i) => {
    const v = raw as { start_value?: number; end_value?: number; value?: number; rate?: number };
    const start = v.start_value ?? v.value ?? 0;
    const t0 = zones[i];
    const t1 = zones[i + 1] ?? t0;
    const end = v.end_value ?? start + (v.rate ?? 0) * (t1 - t0);
    labels.push(t0); out.push(start);
    labels.push(t1); out.push(end);
  });
  return { labels, values: out };
}

function convertCumulative(values: number[], zones: number[]): Series {
  const labels = values.map((_, i) => zones[i]);
  const out = [...values];
  if (zones.length > values.length && values.length) {
    labels.push(zones[zones.length - 1]);
    out.push(values[values.length - 1]);
  }
  return { labels, values: out };
}

function convertClaimable(values: number[], zones: number[]): Series {
  const labels: number[] = [];
  const out: number[] = [];
  for (let i = 0; i < values.length; i++) {
    const start = zones[i];
    const end = zones[i + 1] ?? zones[i];
    labels.push(start); out.push(values[i]);
    if (end !== start) { labels.push(end); out.push(values[i]); }
  }
  return { labels, values: out };
}
