"""report.html: the VS Code report as one self-contained page, for command-line users.

Written by every CLI run beside the other artifacts (tasknet_report_html.py). The page
embeds the extension's renderer (src/smt/report_assets/, built by
vscode-extension/esbuild.mjs), the run's data as JSON and its images as data: URIs.
"""
import json
import re
import subprocess
import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
VERIFIER = PROJECT_ROOT / 'src' / 'smt' / 'tasknet_verifier.py'
ASSETS = PROJECT_ROOT / 'src' / 'smt' / 'report_assets'
FILES = PROJECT_ROOT / 'tests' / 'tasknet_files'


def run(tmp_path, src, *flags):
    p = tmp_path / src.name
    p.write_text(src.read_text())
    r = subprocess.run([sys.executable, str(VERIFIER), str(p), *flags],
                       capture_output=True, text=True, cwd=tmp_path, timeout=300)
    return r, tmp_path / '.tasksat' / 'schedules' / p.name / 'latest'


def embedded(page: str) -> dict:
    m = re.search(r'<script type="application/json" id="report-data">(.*?)</script>', page, re.S)
    assert m, 'no embedded report data'
    return json.loads(m.group(1))


def test_assets_are_built_and_committed():
    """report.js / report.css ship in the package; rebuild with `node esbuild.mjs` in vscode-extension/."""
    assert (ASSETS / 'report.js').stat().st_size > 50_000
    assert '--vscode-editor-background' in (ASSETS / 'report.css').read_text()


def test_sat_run_writes_self_contained_page(tmp_path):
    r, latest = run(tmp_path, FILES / 'examples' / 'rover2.tn', '--mode', 'satisfy')
    assert r.returncode == 0, r.stderr
    page = (latest / 'report.html').read_text()
    assert 'Report (open in a browser): file://' in r.stdout
    d = embedded(page)
    assert d['metadata']['status'] == 'success'
    assert set(d['schedule']) == set(json.loads((latest / 'schedule.json').read_text()))
    assert d['images']['gantt'].startswith('data:image/png;base64,')
    # Self-contained: no external scripts or stylesheets.
    assert not re.search(r'<script[^>]+src=|<link[^>]+stylesheet', page)
    # The timestamped run folder has its own copy.
    runs = [p for p in latest.parent.iterdir() if p.name != 'latest']
    assert (runs[0] / 'report.html').exists()


def test_unsat_and_violation_pages(tmp_path):
    _, latest = run(tmp_path, FILES / 'unsat' / 'tasknet1_overlap.tn')
    d = embedded((latest / 'report.html').read_text())
    assert d['metadata']['status'] == 'unsat' and d['unsatCore']
    _, latest = run(tmp_path, FILES / 'valid' / 'tasknet34_property_violation.tn')
    d = embedded((latest / 'report.html').read_text())
    assert d['metadata']['status'] == 'violated'
    assert d['errors'] and d['errors'][0]['schedule']


def test_syntax_error_still_gets_a_page(tmp_path):
    bad = tmp_path / 'src' / 'bad.tn'
    bad.parent.mkdir()
    bad.write_text('tasknet S {\n  end = 10;\n  task a { duration 5 ;; }\n}\n')
    _, latest = run(tmp_path, bad)
    assert embedded((latest / 'report.html').read_text())['metadata']['status'] == 'syntax_error'


def test_no_html_flag(tmp_path):
    _, latest = run(tmp_path, FILES / 'unsat' / 'tasknet1_overlap.tn', '--no-html')
    assert (latest / 'metadata.json').exists()
    assert not (latest / 'report.html').exists()


def test_data_cannot_break_out_of_the_script_element():
    sys.path.insert(0, str(PROJECT_ROOT / 'src' / 'smt'))
    from tasknet_report_html import _script_json
    s = _script_json({'x': '</script><script>alert(1)</script> <!-- &  '})
    assert '</script' not in s and '<!--' not in s
    assert json.loads(s)['x'].startswith('</script>')
