"""metadata.json `command` is the real invocation, so it can be re-run in a terminal.

It used to be rebuilt from a few arguments and dropped --timeout, --no-unsat-core,
--property-timeout, --lint flags, and quoting of paths with spaces.
"""
import json
import shlex
import subprocess
import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
VERIFIER = PROJECT_ROOT / 'src' / 'smt' / 'tasknet_verifier.py'
UNSAT = PROJECT_ROOT / 'tests' / 'tasknet_files' / 'unsat' / 'tasknet1_overlap.tn'
SYNTAX = "tasknet S {\n  end = 100;\n  task a { duration 5 ;; }\n}\n"


def run(tmp_path, name, *flags, src=None):
    p = tmp_path / name
    p.write_text(src if src is not None else UNSAT.read_text())
    subprocess.run([sys.executable, str(VERIFIER), str(p), *flags],
                   capture_output=True, text=True, cwd=tmp_path)
    # tmp_path has no project marker, so results land beside the .tn file.
    meta = json.loads((tmp_path / '.tasksat' / 'schedules' / p.name / 'latest' / 'metadata.json').read_text())
    return p, meta['command']


def test_unsat_run_records_every_flag(tmp_path):
    p, cmd = run(tmp_path, 'net.tn', '--timeout', '30', '--no-unsat-core', '--property-timeout', '5')
    assert shlex.split(cmd) == ['python', str(VERIFIER), str(p),
                                '--timeout', '30', '--no-unsat-core', '--property-timeout', '5']


def test_path_with_spaces_is_quoted(tmp_path):
    p, cmd = run(tmp_path, 'my net.tn', '--mode', 'satisfy')
    assert shlex.split(cmd)[2] == str(p)
    assert shlex.split(cmd)[3:] == ['--mode', 'satisfy']


def test_failed_run_records_command(tmp_path):
    p, cmd = run(tmp_path, 'bad.tn', '--mode', 'satisfy', src=SYNTAX)
    assert shlex.split(cmd)[1:] == [str(VERIFIER), str(p), '--mode', 'satisfy']


def test_library_call_falls_back_to_reconstruction(monkeypatch):
    sys.path.insert(0, str(VERIFIER.parent))
    import tasknet_verifier
    monkeypatch.setattr(sys, 'argv', ['pytest'])
    assert tasknet_verifier.recorded_command('a b.tn', 'satisfy', ['--realizability']) == \
        "python src/smt/tasknet_verifier.py 'a b.tn' --mode satisfy --realizability"
