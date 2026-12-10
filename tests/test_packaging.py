"""TaskSAT installed as a package: `tasksat FILE.tn` / `python -m tasksat FILE.tn`.

pyproject.toml installs src/smt as the package `tasksat` (flat imports kept working by
`__main__.py`). A symlink `tasksat -> src/smt` on PYTHONPATH reproduces that layout
without building, so these tests run offline and fast.
"""
import json
import os
import shlex
import subprocess
import sys
import zipfile
from pathlib import Path

import pytest

PROJECT_ROOT = Path(__file__).resolve().parent.parent
SMT = PROJECT_ROOT / 'src' / 'smt'
EXAMPLE = PROJECT_ROOT / 'tests' / 'tasknet_files' / 'examples' / 'rover2.tn'
UNSAT = PROJECT_ROOT / 'tests' / 'tasknet_files' / 'unsat' / 'tasknet1_overlap.tn'


@pytest.fixture
def installed(tmp_path):
    """(env, workdir): `python -m tasksat` resolves to src/smt, run from outside the repo."""
    site = tmp_path / 'site'
    site.mkdir()
    (site / 'tasksat').symlink_to(SMT, target_is_directory=True)
    work = tmp_path / 'work'
    work.mkdir()
    env = {**os.environ, 'PYTHONPATH': str(site)}
    env.pop('TASKSAT_OUTPUT_DIR', None)
    return env, work


def latest(work, name):
    return work / '.tasksat' / 'schedules' / name / 'latest'


def test_python_m_tasksat_verifies_outside_the_repo(installed):
    env, work = installed
    (work / 'rover2.tn').write_text(EXAMPLE.read_text())
    r = subprocess.run([sys.executable, '-m', 'tasksat', 'rover2.tn', '--mode', 'satisfy'],
                       capture_output=True, text=True, cwd=work, env=env, timeout=300)
    assert r.returncode == 0, r.stderr
    meta = json.loads((latest(work, 'rover2.tn') / 'metadata.json').read_text())
    assert meta['status'] == 'success'
    assert shlex.split(meta['command']) == ['python', '-m', 'tasksat', 'rover2.tn', '--mode', 'satisfy']


def test_console_script_name_is_recorded(installed):
    """argv[0] named `tasksat` (the console script) is recorded as `tasksat ...`."""
    env, work = installed
    (work / 'net.tn').write_text(UNSAT.read_text())
    code = ("import sys; sys.argv = ['/some/bin/tasksat', 'net.tn', '--timeout', '30']; "
            "from tasksat.__main__ import main; main()")
    subprocess.run([sys.executable, '-c', code], capture_output=True, text=True,
                   cwd=work, env=env, timeout=300)
    meta = json.loads((latest(work, 'net.tn') / 'metadata.json').read_text())
    assert meta['command'] == 'tasksat net.tn --timeout 30'


def test_parser_does_not_write_tables_when_read_only(tmp_path):
    """Installed in a read-only site-packages, the parser loads without writing files."""
    pkg = tmp_path / 'ro'
    pkg.mkdir()
    for f in ('tasknet_parser.py', 'tasknet_ast.py', 'parsetab.py'):
        (pkg / f).write_text((SMT / f).read_text())
    pkg.chmod(0o555)
    try:
        r = subprocess.run([sys.executable, '-B', '-c',
                            'import tasknet_parser as p; print(type(p.parse_tasknet("tasknet T { end = 10; task a { duration 1; } }")).__name__)'],
                           capture_output=True, text=True, cwd=pkg, timeout=120)
        assert r.returncode == 0, r.stderr
        assert r.stdout.strip() == 'TaskNet'
        assert 'WARNING' not in r.stderr, r.stderr
        assert sorted(os.listdir(pkg)) == ['parsetab.py', 'tasknet_ast.py', 'tasknet_parser.py']
    finally:
        pkg.chmod(0o755)


def test_wheel_contents(tmp_path):
    """The wheel ships the package (incl. parsetab.py and __main__.py) and the `tasksat` script."""
    r = subprocess.run([sys.executable, '-m', 'pip', 'wheel', str(PROJECT_ROOT), '--no-deps',
                        '-w', str(tmp_path), '-q'], capture_output=True, text=True, timeout=300)
    wheels = list(tmp_path.glob('tasksat-*.whl'))
    if r.returncode != 0 or not wheels:
        pytest.skip(f'cannot build a wheel here (offline?): {r.stderr[-300:]}')
    names = zipfile.ZipFile(wheels[0]).namelist()
    for f in ('tasksat/__main__.py', 'tasksat/parsetab.py', 'tasksat/tasknet_verifier.py',
              'tasksat/tasknet_report_html.py', 'tasksat/report_assets/report.js', 'tasksat/report_assets/report.css'):
        assert f in names
    assert not any(n.startswith(('tests/', 'tasksat/tests')) for n in names)
    ep = next(n for n in names if n.endswith('entry_points.txt'))
    assert 'tasksat = tasksat.__main__:main' in zipfile.ZipFile(wheels[0]).read(ep).decode()
