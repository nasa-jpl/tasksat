# TaskSAT for VS Code

Edit, verify and inspect TaskNet (`.tn`) scheduling models inside VS Code. The
extension runs the TaskSAT verifier (a Python program, using the Z3 SMT solver) as a
subprocess and renders the artifacts it writes under `.tasksat/schedules/`. It is
TaskSAT's user interface. Documentation: <https://nasa-jpl.github.io/tasksat/>.

## Install

1. **The verifier** (Python 3.10+), once:

   ```bash
   python3 -m pip install "git+https://github.com/nasa-jpl/tasksat"
   ```

   This gives the `tasksat` command. Optional: [Graphviz](https://graphviz.org/)
   (`brew install graphviz`, `apt install graphviz`) for the structure diagrams.
2. **The extension**: install `tasksat-<version>.vsix` (Extensions view › `⋯` ›
   *Install from VSIX…*, or `code --install-extension tasksat-0.1.0.vsix`).
3. Open any folder containing `.tn` files and click ▶ in the editor title bar.

If the verifier is missing, the first Verify says so and offers the install command.
If you installed it into a virtual environment, set `tasksat.pythonPath` to that
environment's Python (a `.venv` in the workspace folder is found automatically).

The older grammar-only extension *TaskNet* (`tasknet.tasknet`, from `vscode-dsl/`)
is superseded by this one: uninstall it, as both define the `tasknet` language.

**Restricted Mode.** In a folder you have not trusted, VS Code runs in Restricted
Mode: `.tn` files are coloured and reports can be viewed, but Verify asks you to
trust the folder first, since it runs a Python program.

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

The extension contains no verifier itself. Which one it runs:

1. `tasksat.verifierPath`, if set — a `tasknet_verifier.py` (run with the Python
   below) or a `tasksat` executable;
2. the TaskSAT repository, when it is the workspace: `<workspace>/src/smt/tasknet_verifier.py`
   with `<workspace>/.venv` (developer mode);
3. otherwise the installed package: `<tasksat.pythonPath> -m tasksat` if that setting is
   set, else `<workspace>/.venv/bin/tasksat`, else `tasksat` on `PATH`, else
   `python3 -m tasksat`.

Artifacts go to `<workspace folder>/.tasksat/` (the verifier's cwd), as with the CLI.

## Settings

| setting | default | |
|---|---|---|
| `tasksat.pythonPath` | `""` | Python that has TaskSAT (or, in the repo, its dependencies); empty = `.venv`, then `tasksat` on PATH, then `python3` |
| `tasksat.verifierPath` | `""` | `tasknet_verifier.py` or `tasksat` executable; empty = see Requirements |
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
src/verifier.ts      verifier resolution (checkout or installed `tasksat`), CLI args, spawn/cancel
src/artifacts.ts     readers for .tasksat/schedules/<key>/<run>/ (key = .tn path rel. to workspace)*
src/diagnostics.ts   run -> Problems panel
src/modelsTree.ts    sidebar tree
src/codelens.ts      ▶ Verify lenses
src/docs.ts          documentation links + sidebar view
walkthrough/*.md     Getting Started walkthrough steps
src/reportPanel.ts   webview host (CSP, message passing)
src/shared.ts        artifact + message types (host and webview)
webview/main.ts      report renderer (vanilla TS, no framework)
webview/timelineCharts.ts  Chart.js schedule + timeline charts
webview/report.css   styles on VS Code theme variables
test/                integration test (@vscode/test-electron)
```

Diagnostics positions: the verifier reports line numbers only for syntax errors.
Other findings are anchored heuristically on the first quoted identifier in the
message. Exact positions need line numbers on AST nodes (future Python change).
