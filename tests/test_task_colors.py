"""task_colors.json: the Gantt image's per-task colours, for the VS Code report's
interactive charts, so a task has the same colour in every chart."""

import json
import subprocess
import sys

from .conftest import PROJECT_ROOT

sys.path.insert(0, str(PROJECT_ROOT / 'src' / 'smt'))

from tasknet_gantt import SET3, task_color_map  # noqa: E402
from tasknet_parser import parse_tasknet_file  # noqa: E402
from tasksat_paths import model_dir  # noqa: E402

ROVER2 = PROJECT_ROOT / 'tests' / 'tasknet_files' / 'examples' / 'rover2.tn'


def test_set3_matches_matplotlib():
    import matplotlib.pyplot as plt
    as_hex = ['#%02x%02x%02x' % tuple(round(c * 255) for c in rgb) for rgb in plt.cm.Set3.colors]
    assert as_hex == SET3


def test_instances_of_a_taskdef_share_a_colour():
    tn = parse_tasknet_file(str(PROJECT_ROOT / 'tests' / 'tasknet_files' / 'valid' / 'tasknet9_instances.tn'))
    by_def = {}
    for t in tn.tasks:
        if t.definition:
            by_def.setdefault(t.definition, []).append(t.id)
    colors = task_color_map({tid: (0, 1) for ids in by_def.values() for tid in ids}, tn)
    for ids in by_def.values():
        assert len({colors[i] for i in ids}) == 1


def test_session_subtasks_share_their_instance_colour():
    c = task_color_map({'drive1__preheat': (0, 1), 'drive1__drive': (1, 2), 'drive2__preheat': (2, 3)})
    assert c['drive1__preheat'] == c['drive1__drive'] != c['drive2__preheat']


def test_written_beside_the_schedule(tmp_path):
    subprocess.run([sys.executable, str(PROJECT_ROOT / 'src' / 'smt' / 'tasknet_verifier.py'),
                    str(ROVER2), '--mode', 'satisfy', '--output-dir', str(tmp_path)],
                   capture_output=True, text=True, cwd=tmp_path)
    latest = model_dir(ROVER2, tmp_path) / 'latest'
    colors = json.loads((latest / 'task_colors.json').read_text())
    schedule = json.loads((latest / 'schedule.json').read_text())
    assert set(colors) == set(schedule)
    assert set(colors.values()) <= set(SET3)
