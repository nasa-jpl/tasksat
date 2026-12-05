# TaskSAT for VS Code

Edit, verify and inspect TaskNet (`.tn`) scheduling models inside VS Code. The
extension drives the Python verifier (`src/smt/tasknet_verifier.py`) as a
subprocess and renders the artifacts it writes under `.tasksat/schedules/`.
The TaskSAT user interface (the earlier Flask web UI was retired on 2026-12-04; it is in git history).

## Features

- **Language**: syntax highlighting, brackets, `//` comments for `.tn`.
- **Verify** from the editor title bar (▶), the CodeLens above `tasknet …`, the
  right-click menu, the sidebar, or the command palette (`TaskSAT: …`):
  Verify · Verify (satisfy) · Verify with Options… (realizability, compositional,
  timeouts, no UNSAT core) · Lint Only · Show Structure · Show Transformed TaskNet ·
  Cancel. The file is saved first.
- **Problems panel**: syntax errors on their line; well-formedness errors and lint
  findings anchored on the identifier they name; UNSAT as a summary error.
- **Report panel** (beside the editor, refreshed on every run): status, lint,
  UNSAT core analysis, verification checks (∃∃ validity, ∀∀ properties, ∀∃
  realizability, compositional), interactive Gantt chart (+ collapsible task table), interactive
  zoomable timeline charts, counterexample traces side by side with the valid
  schedule, structure/temporal diagrams, console output, and a run picker for
  earlier runs. Follows the VS Code color theme.
- **Sidebar** (TaskSAT icon in the activity bar): every `.tn` in the workspace
  grouped by folder, with the latest verdict; expand a model for its run history.
- **Terminal parity**: **Show command** / **Copy command** in the report header give
  the exact command of the run; the shown command has **Run in terminal** (typed into
  a terminal; press Enter to run).
- **Help**: Getting Started walkthrough (Help › Get Started, or *TaskSAT: Getting
  Started Walkthrough*), a **?** panel in the report, and a **Documentation** view in
  the sidebar linking the published docs site (or the local Markdown sources).
- **Delete results** (right-click in the sidebar): a single run, all runs of a model,
  or *Delete All Reports* (sidebar `⋯`). Results go to the Trash after a
  confirmation; `.tn` sources are never touched.
- **Status bar**: verdict of the active `.tn` file; click for the report.
- **Output › TaskSAT**: live verifier output and the exact command line.

## Requirements

A Python with the verifier's dependencies (`z3-solver`, `ply`, `matplotlib`).
Resolution order: setting `tasksat.pythonPath` → `<workspace>/.venv` → `python3`.
The verifier is found at `<workspace>/src/smt/tasknet_verifier.py` unless
`tasksat.verifierPath` is set — so open the TaskSAT repository (or set the path).

Artifacts go to `<workspace folder>/.tasksat/` (the verifier's cwd), as with the CLI.

## Settings

| setting | default | |
|---|---|---|
| `tasksat.pythonPath` | `""` | interpreter; empty = `.venv` then `python3` |
| `tasksat.verifierPath` | `""` | `tasknet_verifier.py`; empty = `<workspace>/src/smt/…` |
| `tasksat.timeout` | `0` | `--timeout` (Phase-1 solve, s); 0 = none |
| `tasksat.propertyTimeout` | `0` | `--property-timeout` (s); 0 = verifier default 10 s |
| `tasksat.realizability` | `false` | add `--realizability` to every Verify |
| `tasksat.compositional` | `false` | add `--compositional` to every Verify |
| `tasksat.unsatCore` | `true` | `false` = `--no-unsat-core` |
| `tasksat.lintOnSave` | `false` | parse + well-formedness + lint on save (no solve) |
| `tasksat.showReportAfterVerify` | `true` | open the report when a run finishes |

## Development

```bash
cd vscode-extension
npm install
npm run build        # esbuild: dist/extension.js (host) + dist/webview.js (report)
npm run watch        # rebuild on change
npm run typecheck    # tsc for both host and webview
npm test             # integration test in a real VS Code (downloads it once into .vscode-test/)
npm run package      # -> tasksat-<version>.vsix
code --install-extension tasksat-0.1.0.vsix
```

**F5** from the repository root (`.vscode/launch.json`, "Run TaskSAT Extension")
builds and opens an Extension Development Host on the repo.

Layout:

```
src/extension.ts     commands, status bar, lint-on-save, wiring
src/verifier.ts      interpreter/verifier resolution, CLI args, spawn/cancel
src/artifacts.ts     readers for .tasksat/schedules/<key>/<run>/ (key = .tn path rel. to workspace)*
src/diagnostics.ts   run -> Problems panel
src/modelsTree.ts    sidebar tree
src/codelens.ts      ▶ Verify lenses
src/docs.ts          documentation links + sidebar view
walkthrough/*.md     Getting Started walkthrough steps
src/reportPanel.ts   webview host (CSP, message passing)
src/shared.ts        artifact + message types (host and webview)
webview/main.ts      report renderer (vanilla TS, no framework)
webview/timelineCharts.ts  Chart.js timelines (port of src/smt/static/js/timeline_charts.js)
webview/report.css   styles on VS Code theme variables
test/                integration test (@vscode/test-electron)
```

Diagnostics positions: the verifier reports line numbers only for syntax errors.
Other findings are anchored heuristically on the first quoted identifier in the
message. Exact positions need line numbers on AST nodes (future Python change).
