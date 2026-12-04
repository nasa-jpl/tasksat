"""Tests for the parse-only structure render (--structure-only).

`--structure-only` renders the static structure diagram straight from the
pre-transform AST and exits — no transforms, no well-formedness, no solve. It
writes structure.png into `.tasksat/schedules/<key>/latest/` with a
`structure_only` metadata status, so the VS Code extension can list and display it
without paying for a full verification (its Show Structure command).
"""

import json
import subprocess
import sys
from pathlib import Path

import pytest

from .conftest import PROJECT_ROOT

sys.path.insert(0, str(PROJECT_ROOT / 'src' / 'smt'))

FIXTURE = 'tasknet61_session_containedin.tn'
SRC_TN = PROJECT_ROOT / 'tests' / 'tasknet_files' / 'valid' / FIXTURE

# dot is needed to actually emit structure.png; the metadata/status is written
# regardless, so gate only the PNG-existence assertions on Graphviz.
from tasknet_structure_viz import check_dot_available  # noqa: E402
from tasksat_paths import model_dir  # noqa: E402
HAVE_DOT = check_dot_available()


class TestStructureOnlyCLI:
    """End-to-end via the verifier subprocess."""

    def _run(self, tmp_path, fixture=FIXTURE, extra=None):
        src = PROJECT_ROOT / 'tests' / 'tasknet_files' / 'valid' / fixture
        cmd = [sys.executable, str(PROJECT_ROOT / 'src' / 'smt' / 'tasknet_verifier.py'),
               str(src), '--structure-only', '--output-dir', str(tmp_path)]
        if extra:
            cmd.extend(extra)
        return subprocess.run(cmd, cwd=tmp_path, capture_output=True, text=True)

    def test_cli_exposes_flag(self):
        out = subprocess.run(
            [sys.executable, str(PROJECT_ROOT / 'src' / 'smt' / 'tasknet_verifier.py'),
             '--help'], capture_output=True, text=True).stdout
        assert '--structure-only' in out

    def test_does_not_solve(self, tmp_path):
        # Parse-only: it must NOT run the validity solve.
        res = self._run(tmp_path)
        assert res.returncode == 0
        assert 'Valid schedule found' not in res.stdout
        # No schedule artifact is produced (that is a solve output).
        assert not (model_dir(SRC_TN, tmp_path)
                    / 'latest' / 'schedule.json').exists()

    def test_metadata_status(self, tmp_path):
        self._run(tmp_path)
        meta = (model_dir(SRC_TN, tmp_path)
                / 'latest' / 'metadata.json')
        assert meta.exists()
        assert json.loads(meta.read_text())['status'] == 'structure_only'

    @pytest.mark.skipif(not HAVE_DOT, reason="Graphviz 'dot' not installed")
    def test_writes_structure_png(self, tmp_path):
        self._run(tmp_path)
        png = (model_dir(SRC_TN, tmp_path)
               / 'latest' / 'structure.png')
        assert png.exists() and png.stat().st_size > 0

    def test_main_accepts_structure_only(self):
        import inspect
        import tasknet_verifier as v
        assert 'structure_only' in inspect.signature(v.main).parameters
