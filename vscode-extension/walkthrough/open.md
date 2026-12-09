# Open a TaskNet model

TaskNet models are `.tn` files, in any folder. Every `.tn` file in the workspace is
listed in the **TaskSAT** sidebar (the Gantt-chart icon in the activity bar), grouped
by folder.

**Install the verifier once.** The extension runs the TaskSAT verifier, a Python
program. Install it with pip (Python 3.10 or newer):

```bash
python3 -m pip install "git+https://github.com/nasa-jpl/tasksat"
```

The extension then finds the `tasksat` command. If you installed it into a particular
Python (a virtual environment, say), point `tasksat.pythonPath` at that Python — or
create the environment as `.venv` in the workspace folder, which is found
automatically. If TaskSAT is missing, the first Verify says so and offers the install
command.

**Inside the TaskSAT repository** nothing needs installing beyond its `.venv`: the
extension runs the checkout's `src/smt/tasknet_verifier.py`. A good first model there
is `tests/tasknet_files/examples/rover2.tn` — the rover from the tutorial.
