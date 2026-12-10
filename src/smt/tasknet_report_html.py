"""The verification report as one self-contained web page, for command-line users.

``write_report_html(run_dir)`` writes ``report.html`` into a run folder
(``.tasksat/schedules/<key>/<run>/`` and its ``latest/`` copy). It is the same report
the VS Code extension shows, with the same interactive charts: the page embeds the
extension's report renderer (``report_assets/report.js``, built from
``vscode-extension/webview/`` by its ``esbuild.mjs``), its stylesheet, the run's data
as JSON and its images as ``data:`` URIs. So the single file opens in any browser,
offline, and can be mailed or archived on its own.

The data mirrors ``loadReport()`` in ``vscode-extension/src/artifacts.ts``, which
builds the same ``ReportData`` for the extension: keep the two in sync.
"""

from __future__ import annotations

import base64
import html
import json
import os
import re
from pathlib import Path
from typing import Any, Dict, List, Optional

ASSETS = Path(__file__).resolve().parent / 'report_assets'

#: Images larger than this are linked (relative to the page) instead of embedded.
MAX_EMBED_BYTES = 8 * 1024 * 1024


def _read_json(path: Path) -> Any:
    try:
        with open(path, encoding='utf-8') as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def _image(path: Path, rel: str) -> Optional[str]:
    """A data: URI for ``path``, or ``rel`` (a link beside the page) if it is very large."""
    try:
        size = path.stat().st_size
    except OSError:
        return None
    if size > MAX_EMBED_BYTES:
        return rel
    return 'data:image/png;base64,' + base64.b64encode(path.read_bytes()).decode('ascii')


def _runs(model_dir: Path) -> List[str]:
    try:
        return sorted((d.name for d in model_dir.iterdir() if d.is_dir() and d.name != 'latest'), reverse=True)
    except OSError:
        return []


def report_data(run_dir: Path, name: str, key: str, cwd: str) -> Optional[Dict[str, Any]]:
    """The ReportData for one run folder (see ``vscode-extension/src/shared.ts``)."""
    metadata = _read_json(run_dir / 'metadata.json')
    if not metadata:
        return None

    errors = []
    err_dir = run_dir / 'errors'
    if err_dir.is_dir():
        props = sorted({m.group(1) for f in os.listdir(err_dir)
                        if (m := re.match(r'^(.*)_(schedule|timeline)\.(json|png)$', f))})
        for p in props:
            errors.append({
                'property': p,
                'image': _image(err_dir / f'{p}_timeline.png', f'errors/{p}_timeline.png'),
                'schedule': _read_json(err_dir / f'{p}_schedule.json'),
                'timeline': _read_json(err_dir / f'{p}_timeline.json'),
            })

    try:
        console = (run_dir / 'console_output.txt').read_text(encoding='utf-8')
    except OSError:
        console = None

    images = {}
    for img in ('gantt', 'timeline', 'temporal', 'structure'):
        uri = _image(run_dir / f'{img}.png', f'{img}.png')
        if uri:
            images[img] = uri

    data = {
        'name': name,
        'key': key,
        'run': run_dir.name,
        'runs': _runs(run_dir.parent),
        'metadata': metadata,
        'properties': _read_json(run_dir / 'properties.json'),
        'lint': _read_json(run_dir / 'lint.json'),
        'unsatCore': _read_json(run_dir / 'unsat_core.json'),
        'schedule': _read_json(run_dir / 'schedule.json'),
        'taskColors': _read_json(run_dir / 'task_colors.json'),
        'timeline': _read_json(run_dir / 'timeline.json'),
        'images': images,
        'errors': errors,
        'consoleOutput': console,
        'jsonFiles': sorted(f for f in os.listdir(run_dir) if f.endswith('.json')),
        'terminalCommand': metadata.get('command'),
        'cwd': cwd,
    }
    return {k: v for k, v in data.items() if v is not None}


def _script_json(obj: Any) -> str:
    """JSON safe inside <script>: no `</script>` or `<!--` can end the element early."""
    return (json.dumps(obj, ensure_ascii=False)
            .replace('<', '\\u003c').replace('>', '\\u003e').replace('&', '\\u0026')
            .replace('\u2028', '\\u2028').replace('\u2029', '\\u2029'))


def render_html(data: Dict[str, Any]) -> str:
    # A literal "</script" inside the bundle would end the element early.
    js = (ASSETS / 'report.js').read_text(encoding='utf-8').replace('</script', '<\\/script')
    css = (ASSETS / 'report.css').read_text(encoding='utf-8')
    title = f"TaskSAT: {data.get('name', 'report')}"
    return (
        '<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n'
        '<meta name="viewport" content="width=device-width, initial-scale=1">\n'
        f'<title>{html.escape(title)}</title>\n'
        f'<style>\n{css}\n</style>\n</head>\n<body>\n'
        '<div id="app"></div>\n'
        f'<script type="application/json" id="report-data">{_script_json(data)}</script>\n'
        f'<script>\n{js}\n</script>\n'
        '<p class="standalone-footer">Written by TaskSAT · '
        '<a href="https://nasa-jpl.github.io/tasksat/">documentation</a></p>\n'
        '</body>\n</html>\n'
    )


def write_report_html(run_dir: Path, latest_dir: Optional[Path], name: str, key: str, cwd: str) -> Optional[Path]:
    """Write ``report.html`` into ``run_dir`` and (a copy) into ``latest_dir``.

    Returns the path in ``latest_dir`` (the stable one), or ``None`` if the run has no
    metadata yet or the renderer assets are missing (a checkout that never built them).
    """
    if not (ASSETS / 'report.js').exists():
        return None
    data = report_data(Path(run_dir), name, key, cwd)
    if data is None:
        return None
    page = render_html(data)
    out = None
    for d in (run_dir, latest_dir):
        if d is None:
            continue
        p = Path(d) / 'report.html'
        p.write_text(page, encoding='utf-8')
        out = p
    return out
