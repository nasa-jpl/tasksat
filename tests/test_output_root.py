"""Results go to the project root above the .tn file, not to the current directory.

Before, `.tasksat/` was created in whatever folder the command was typed in, so
run histories were scattered (src/smt/.tasksat, tests/tasknet_files/.tasksat, ...)
and command-line runs were invisible to the VS Code extension.
"""
import json
import subprocess
import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJECT_ROOT / 'src' / 'smt'))
VERIFIER = PROJECT_ROOT / 'src' / 'smt' / 'tasknet_verifier.py'
SRC = "tasknet T {\n  end = 100;\n  timelines { n : atomic = 0; }\n  task a { duration_range [1, 2]; }\n}\n"

import tasknet_verifier as v  # noqa: E402


def make_project(tmp_path, marker='tasksat.toml'):
    root = tmp_path / 'proj'
    (root / 'models' / 'deep').mkdir(parents=True)
    (root / marker).mkdir() if marker == '.git' else (root / marker).write_text('')
    tn = root / 'models' / 'deep' / 'm.tn'
    tn.write_text(SRC)
    return root, tn


def run(tn, cwd, *flags, env=None):
    import os
    return subprocess.run([sys.executable, str(VERIFIER), str(tn), *flags],
                          capture_output=True, text=True, cwd=cwd,
                          env={**os.environ, **(env or {})})


class TestFindOutputRoot:
    def test_nearest_marker_wins(self, tmp_path, monkeypatch):
        monkeypatch.delenv('TASKSAT_OUTPUT_DIR', raising=False)
        for marker in ('tasksat.toml', '.git', 'pyproject.toml'):
            root, tn = make_project(tmp_path / marker.strip('.'), marker)
            assert v.find_output_root(tn) == root.resolve()

    def test_no_marker_means_the_tn_folder(self, tmp_path, monkeypatch):
        monkeypatch.delenv('TASKSAT_OUTPUT_DIR', raising=False)
        tn = tmp_path / 'm.tn'
        tn.write_text(SRC)
        assert v.find_output_root(tn) == tmp_path.resolve()

    def test_explicit_and_env_override(self, tmp_path, monkeypatch):
        _, tn = make_project(tmp_path)
        assert v.find_output_root(tn, tmp_path / 'x') == (tmp_path / 'x').resolve()
        monkeypatch.setenv('TASKSAT_OUTPUT_DIR', str(tmp_path / 'env'))
        assert v.find_output_root(tn) == (tmp_path / 'env').resolve()
        assert v.find_output_root(tn, tmp_path / 'x') == (tmp_path / 'x').resolve()

    def test_never_roots_inside_dot_tasksat(self, tmp_path, monkeypatch):
        """The advisor writes copies under .tasksat/advisor/...; a marker there must
        not make that folder a root."""
        monkeypatch.delenv('TASKSAT_OUTPUT_DIR', raising=False)
        root, _ = make_project(tmp_path)
        inner = root / '.tasksat' / 'advisor' / 'x'
        inner.mkdir(parents=True)
        (inner / 'pyproject.toml').write_text('')
        tn = inner / 'copy.tn'
        tn.write_text(SRC)
        assert v.find_output_root(tn) == root.resolve()

    def test_this_repo(self):
        tn = PROJECT_ROOT / 'tests' / 'tasknet_files' / 'examples' / 'rover2.tn'
        assert v.find_output_root(tn, None) == PROJECT_ROOT


class TestCLI:
    def test_cwd_does_not_matter(self, tmp_path):
        root, tn = make_project(tmp_path)
        elsewhere = tmp_path / 'elsewhere'
        elsewhere.mkdir()
        run(tn, elsewhere, '--mode', 'satisfy', env={'TASKSAT_OUTPUT_DIR': ''})
        assert not (elsewhere / '.tasksat').exists()
        meta = root / '.tasksat' / 'schedules' / 'models' / 'deep' / 'm.tn' / 'latest' / 'metadata.json'
        assert json.loads(meta.read_text())['status'] == 'success'

    def test_output_dir_flag(self, tmp_path):
        _, tn = make_project(tmp_path)
        out = tmp_path / 'out'
        run(tn, tmp_path, '--output-dir', str(out), '--mode', 'satisfy')
        assert (out / '.tasksat' / 'schedules' / '_external' / str(tn.resolve()).lstrip('/') / 'latest' / 'metadata.json').exists()

    def test_transformed_goes_to_the_same_root(self, tmp_path):
        root, tn = make_project(tmp_path)
        tn.write_text("tasknet T {\n  end = 100;\n  taskdef P { duration 5; }\n"
                      "  taskdef D { after P; duration 5; }\n  task d : D;\n}\n")
        run(tn, tmp_path, '--transform-only', env={'TASKSAT_OUTPUT_DIR': ''})
        assert (root / '.tasksat' / 'transformed' / 'models' / 'deep' / 'm_transformed.tn').exists()
        assert not (tn.parent / '.tasksat').exists()


class TestModelKey:
    """Results are keyed by the model's path, so same-named models never share a history."""

    def test_same_name_different_folders(self, tmp_path):
        from tasksat_paths import model_dir
        a, b = tmp_path / 'a' / 'm.tn', tmp_path / 'b' / 'm.tn'
        assert model_dir(a, tmp_path) != model_dir(b, tmp_path)
        assert model_dir(a, tmp_path) == tmp_path / '.tasksat' / 'schedules' / 'a' / 'm.tn'

    def test_outside_root_is_external(self, tmp_path):
        from tasksat_paths import model_key
        key = model_key(tmp_path / 'x' / 'm.tn', tmp_path / 'root')
        assert key.startswith('_external/') and key.endswith('/x/m.tn')

    def test_iter_model_dirs_does_not_nest(self, tmp_path):
        from tasksat_paths import iter_model_dirs, schedules_dir
        for k in ('a.tn/latest', 'a/b.tn/2026-01-01_00-00-00'):
            (schedules_dir(tmp_path) / k).mkdir(parents=True)
        assert [k for k, _ in iter_model_dirs(tmp_path)] == ['a.tn', 'a/b.tn']
