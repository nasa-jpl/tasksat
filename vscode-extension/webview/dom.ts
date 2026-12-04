// Tiny DOM builder: h('div', {class: 'x'}, child, 'text', ...). Text is always
// inserted as text nodes, so artifact content can never inject markup.

type Child = Node | string | number | null | undefined | false | Child[];
type Attrs = Record<string, string | number | boolean | EventListener | undefined | null>;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K, attrs?: Attrs | null, ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v as EventListener);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  append(el, children);
  return el;
}

function append(el: Node, children: Child[]): void {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

/** Codicon-like glyph via a CSS class (see report.css). */
export function icon(name: string, title?: string): HTMLSpanElement {
  return h('span', { class: `ico ico-${name}`, title, 'aria-label': title });
}

export function badge(text: string | number, kind = ''): HTMLSpanElement {
  return h('span', { class: `badge ${kind}` }, text);
}

export function card(title: Child, body: Child, opts: { kind?: string; actions?: Child; id?: string; open?: boolean } = {}): HTMLElement {
  return h('section', { class: `card ${opts.kind ?? ''}`, id: opts.id },
    h('header', null, h('div', { class: 'card-title' }, title), opts.actions ? h('div', { class: 'card-actions' }, opts.actions) : null),
    h('div', { class: 'card-body' }, body));
}

export function fmt(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}
