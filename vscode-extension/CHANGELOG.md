# Changelog

## 0.1.4 — 2026-12-10

- Boolean timelines: `state(true, false)` works as the manual describes, and
  `x = true` / `x = false` in conditions and impacts mean those states. Before, the
  declaration was a syntax error, and `x = true;` in a condition made the model
  unschedulable without explanation.
- Sessions: a task can depend on a whole session (`after s;`), also on a session
  nested inside another session. Before, this was reported as a dependency on a
  non-existent task.

## 0.1.3 — 2026-12-10

- Sidebar: each model shows its latest verdict and run history again (results were
  looked up by file name instead of path).
- Sidebar: clicking a model opens the `.tn` file, and its latest report beside it.

## 0.1.2 — 2026-12-10

- Command line: every run also writes `report.html`, the same report with its
  interactive schedule and timeline charts, as one web page that opens in any browser
  (`tasksat model.tn --open` opens it; `--no-html` skips it).
- Documentation commands use the installed `tasksat` command.

## 0.1.1 — 2026-12-10

- Install from the VS Code Marketplace (search *TaskSAT* in the Extensions view);
  new versions arrive automatically.
- Getting started and README describe the Marketplace install.

## 0.1.0 — 2026-12

First release.

- Verify, Verify (satisfy), Verify with Options… (realizability, compositional,
  timeouts, no UNSAT core), Lint Only, Show Structure, Show Transformed TaskNet, Cancel.
- Problems-panel diagnostics for syntax, well-formedness and lint findings.
- Report panel: verification checks, lint, UNSAT core analysis, an interactive
  schedule chart, zoomable timeline charts (grid / stacked / single), counterexample
  traces, structure and temporal diagrams, console output, earlier runs.
- Sidebar with every `.tn` file, its latest verdict and run history; deleting results.
- Show command / Copy command / Run in terminal for every run.
- Works with an installed TaskSAT (`pip install`, the `tasksat` command) in any
  folder, or with a TaskSAT checkout (developer mode).
- Getting Started walkthrough and links to the documentation site.
