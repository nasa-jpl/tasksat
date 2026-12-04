"""Where TaskSAT writes its results, and how a model maps to its result folder.

Shared by the verifier and the advisor; the VS Code extension mirrors
:func:`model_key` in ``vscode-extension/src/artifacts.ts`` — keep the two in sync.

Layout, under the output root ``<root>`` (see :func:`find_output_root`)::

    <root>/.tasksat/schedules/<key>/<YYYY-MM-DD_HH-MM-SS>/   one folder per run
    <root>/.tasksat/schedules/<key>/latest/                  copy of the newest run
    <root>/.tasksat/transformed/<key>                        transformed tasknet

The **model key** is the ``.tn`` file's path relative to the root, with ``/``
separators and the ``.tn`` kept, e.g. ``tests/tasknet_files/examples/rover2.tn``.
Keyed by path, two models with the same file name in different folders cannot share
(and mix) a history — the old layout keyed by file stem alone. Keeping ``.tn`` in the
key means a model folder never contains another model's folder (``a.tn`` vs
``a/b.tn``), so a model's runs are exactly the subfolders of its key folder.

A ``.tn`` outside the root is keyed ``_external/<absolute path without the leading
/>`` so it still cannot collide.
"""

import os
from pathlib import Path

#: Files whose presence marks a project root (searched upward from the .tn file).
PROJECT_MARKERS = ('tasksat.toml', '.git', 'pyproject.toml')

#: Prefix for models that live outside the output root.
EXTERNAL = '_external'


def find_output_root(tn_path, explicit=None) -> Path:
    """The folder whose ``.tasksat/`` receives the results for `tn_path`.

    1. `explicit` (``--output-dir``), else ``$TASKSAT_OUTPUT_DIR``;
    2. else the nearest ancestor of the ``.tn`` file holding a project marker
       (``tasksat.toml``, ``.git``, ``pyproject.toml``) — for this repo, its root;
    3. else the ``.tn`` file's own folder.

    Independent of the current directory on purpose: results used to land in
    ``./.tasksat/`` of wherever the command was typed, scattering run histories
    across the tree and hiding command-line runs from the VS Code extension.
    """
    chosen = explicit or os.environ.get('TASKSAT_OUTPUT_DIR')
    if chosen:
        return Path(chosen).expanduser().resolve()
    start = Path(tn_path).resolve().parent
    for d in (start, *start.parents):
        # Never treat a .tasksat/ folder (or anything inside one) as a project root.
        if '.tasksat' in d.parts:
            continue
        if any((d / m).exists() for m in PROJECT_MARKERS):
            return d
    return start


def model_key(tn_path, root) -> str:
    """The result-folder key of `tn_path` under `root` (see the module docstring)."""
    p = Path(tn_path).resolve()
    r = Path(root).resolve()
    try:
        return p.relative_to(r).as_posix()
    except ValueError:
        return f"{EXTERNAL}/{p.as_posix().lstrip('/')}"


def schedules_dir(root) -> Path:
    """``<root>/.tasksat/schedules``."""
    return Path(root) / '.tasksat' / 'schedules'


def model_dir(tn_path, root) -> Path:
    """``<root>/.tasksat/schedules/<key>`` — all runs of one model."""
    return schedules_dir(root) / model_key(tn_path, root)


def transformed_path(tn_path, root) -> Path:
    """``<root>/.tasksat/transformed/<dir of key>/<stem>_transformed.tn``."""
    key = Path(model_key(tn_path, root))
    return Path(root) / '.tasksat' / 'transformed' / key.parent / f"{key.stem}_transformed.tn"


def is_model_dir(d: Path) -> bool:
    """A model folder is a ``*.tn`` folder (its subfolders are runs)."""
    return d.is_dir() and d.name.endswith('.tn')


def iter_model_dirs(root):
    """Every model folder under ``<root>/.tasksat/schedules``, as (key, Path), sorted."""
    base = schedules_dir(root)
    if not base.exists():
        return []
    out = []
    for dirpath, dirnames, _ in os.walk(base):
        d = Path(dirpath)
        if is_model_dir(d):
            out.append((d.relative_to(base).as_posix(), d))
            dirnames[:] = []          # runs live below; no models nested in a model
    return sorted(out)
