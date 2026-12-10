# TaskSAT for VS Code

Edit, verify and inspect TaskNet (`.tn`) scheduling models inside VS Code. The
extension runs the TaskSAT verifier (a Python program, using the Z3 SMT solver) as a
subprocess and renders the artifacts it writes under `.tasksat/schedules/`. It is
TaskSAT's user interface. Documentation: <https://nasa-jpl.github.io/tasksat/>.

## Install

1. In VS Code, open the Extensions view (⇧⌘X / Ctrl+Shift+X), search for **TaskSAT**
   and click **Install** ([Marketplace page](https://marketplace.visualstudio.com/items?itemName=havelund.tasksat)).
2. Open a folder with `.tn` files, open one, and click ▶.

(Without Marketplace access — e.g. VSCodium — download `tasksat-<version>.vsix` from the
[latest GitHub release](https://github.com/nasa-jpl/tasksat/releases/latest) and use Extensions view › `⋯` ›
*Install from VSIX…*.)

That is all. The verifier ships inside the extension; the first ▶ sets it up in a
private environment (one time, about a minute — it downloads the Z3 solver). It needs
Python 3.9 or newer on the computer (macOS and most Linux systems have one); if there
is none, the extension says so and links to python.org. Optional:
[Graphviz](https://graphviz.org/) for the structure diagrams.

**Updating.** VS Code updates the extension automatically. The first ▶ after an
update sets up the verifier again (about a minute).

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

## Which verifier runs

1. `tasksat.verifierPath`, if set — a `tasknet_verifier.py` (run with the Python
   below) or a `tasksat` executable;
2. the TaskSAT repository, when it is the workspace: `<workspace>/src/smt/tasknet_verifier.py`
   with `<workspace>/.venv` (developer mode);
3. `<tasksat.pythonPath> -m tasksat` if that setting is set, else `<workspace>/.venv/bin/tasksat`
   (a TaskSAT you installed yourself with pip);
4. otherwise the verifier shipped in the extension, in its private environment
   (VS Code's global storage for the extension; set up on first use, replaced when
   the extension is updated).

The command line `tasksat` is optional and separate:
`pip install "git+https://github.com/nasa-jpl/tasksat"`.

Artifacts go to `<workspace folder>/.tasksat/` (the verifier's cwd), as with the CLI.

## Settings

| setting | default | |
|---|---|---|
| `tasksat.pythonPath` | `""` | a Python with TaskSAT installed (or, in the repo, its dependencies); empty = the extension's own |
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
npm run package      # -> tasksat-<version>.vsix (bundles the Python wheel into python/)
code --install-extension tasksat-<version>.vsix
```

**Releasing a new version.** Raise `version` in `vscode-extension/package.json` and in
`pyproject.toml` (keep them equal), commit, then tag and push:

```bash
git tag -a v0.1.1 -m "TaskSAT 0.1.1" && git push origin v0.1.1
```

The *Release* workflow (`.github/workflows/release.yml`) builds the `.vsix` (with the
verifier inside) and the Python package, test-installs the package on a clean machine,
and publishes them as a GitHub Release, then publishes the `.vsix` to the VS Code
Marketplace (Trusted Publishing — no token; the policy on the `havelund` publisher page
names this repository and `release.yml`). Users get the update automatically. Add the
changes to `CHANGELOG.md` first. If the Marketplace step fails, upload the release's
`.vsix` by hand: marketplace.visualstudio.com/manage/publishers/havelund › TaskSAT ›
`⋯` › *Update*.

**F5** from the repository root (`.vscode/launch.json`, "Run TaskSAT Extension")
builds and opens an Extension Development Host on the repo.

Layout:

```
src/extension.ts     commands, status bar, lint-on-save, wiring
src/verifier.ts      verifier resolution (checkout / installed / bundled), CLI args, spawn/cancel
src/bundled.ts       the shipped wheel: private environment set up on first use
scripts/bundleWheel.mjs  builds the wheel into python/ (npm run package / npm test)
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
