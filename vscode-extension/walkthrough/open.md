# Open a TaskNet model

TaskNet models are `.tn` files. Every `.tn` file in the workspace is listed in the
**TaskSAT** sidebar (the Gantt-chart icon in the activity bar), grouped by folder.

If you have the TaskSAT repository open, a good first model is
`tests/tasknet_files/examples/rover2.tn` — the rover from the tutorial.

The extension needs a Python with `z3-solver`, `ply` and `matplotlib`. It uses
`tasksat.pythonPath` if set, else the workspace's `.venv`, else `python3`.
