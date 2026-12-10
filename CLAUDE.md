# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

TaskSAT is a domain-specific language and tool for modeling and verifying task scheduling problems with rich temporal and resource constraints. It combines a declarative specification language with SMT-based automated reasoning using Z3.

**Key concepts:**
- **TaskNet (.tn files)**: DSL for specifying tasks, timelines, constraints, and temporal properties
- **SMT-based verification**: Encodes scheduling problems as quantifier-free SMT formulas solved by Z3
- **VS Code extension**: the user interface — verify, Problems-panel diagnostics, report with interactive charts
- **MEXEC semantics**: Based on JPL's MEXEC scheduling system

## Running TaskSAT

### Basic Commands

**Run SMT-based scheduler:**
```bash
# Default (optimize mode) - automatically generates Gantt chart and JSON
python src/smt/tasknet_verifier.py tasknet.tn

# Satisfy mode (find any valid schedule)
python src/smt/tasknet_verifier.py tasknet.tn --mode satisfy

# Generate transformed tasknet without verification (useful for inspecting auto-instantiation)
python src/smt/tasknet_verifier.py tasknet.tn --transform-only

# Render ONLY the static structure diagram (parse-only, no transforms/solve) — fast way to
# eyeball task/taskdef/timeline structure; writes .tasksat/schedules/<key>/latest/structure.png
python src/smt/tasknet_verifier.py tasknet.tn --structure-only

# Bound the Phase-1 validity solve (seconds); stops with status "timeout" if exceeded
python src/smt/tasknet_verifier.py tasknet.tn --timeout 10
```

**Where results go.** Everything is written under `<root>/.tasksat/` — `schedules/<key>/<timestamp>/`
(+ `latest/`) and `transformed/<dir of key>/<stem>_transformed.tn`. The **model key** is the
`.tn` path relative to `<root>`, posix, `.tn` kept (`tests/tasknet_files/examples/rover2.tn`);
outside the root it is `_external/<absolute path>`. Keyed by path (since 2026-12-04; before:
by file stem), two same-named models in different folders never share a history; keeping
`.tn` means a model folder never contains another model's. All of this lives in
[tasksat_paths.py](src/smt/tasksat_paths.py) (`model_key`, `model_dir`, `iter_model_dirs`);
the extension mirrors `model_key` in `vscode-extension/src/artifacts.ts`. `<root>` is NOT the current directory: it is
`--output-dir DIR` if given, else `$TASKSAT_OUTPUT_DIR`, else the nearest ancestor of the
`.tn` file containing `tasksat.toml`, `.git` or `pyproject.toml` (for this repo: the repo
root), else the `.tn` file's folder (`find_output_root()` in `tasknet_verifier.py`;
tests: `tests/test_output_root.py`). So a run from any terminal folder lands where the
VS Code extension looks. Before 2026-12-04 it was `./.tasksat/` of the cwd,
which scattered histories (src/smt/.tasksat, tests/tasknet_files/.tasksat, …). The
extension and the advisor both pass `--output-dir` explicitly.

**Note:** When auto-instantiation occurs, the transformed tasknet is automatically written to `.tasksat/transformed/<dir of key>/<filename>_transformed.tn` for inspection. Use `--transform-only` to generate this file without running verification.

**Visualize schedules:**
```bash
# SMT verifier: Gantt chart generated automatically during verification
python src/smt/tasknet_verifier.py tasknet.tn
# Output: .tasksat/schedules/<tasknet>_gantt.png
#         .tasksat/schedules/<tasknet>_schedule.json

# Standalone: Create Gantt chart from schedule JSON
python src/smt/tasknet_gantt.py schedule.json output.png
```

**VS Code extension (primary UI):** [vscode-extension/](vscode-extension/) — see
[VS Code Extension](#vs-code-extension) below. F5 from the repo root launches it.

**Web UI (retired 2026-12-04):** the Flask app (`src/smt/tasknet_web.py`, its
`templates/` and `static/`, `start_web.sh`) was removed in favour of the extension.
It is in git history (last commit containing it: the one before its removal). Do not
re-add a second UI; new UI work goes into the extension.

### Testing

```bash
# Run all tests
pytest

# Run specific test file
pytest tests/test_verifier1.py

# Run with verbose output
pytest -v
```

### Documentation Website

The public docs site (Docusaurus 3) lives in `website/` and deploys to GitHub
Pages at https://nasa-jpl.github.io/tasksat/ via `.github/workflows/deploy-docs.yml`
on push to `main`.

```bash
cd website
npm install        # first time only (needs Node >= 20: brew install node)
npm run start      # local preview at http://localhost:3000/tasksat/ (hot reload)
npm run build      # production build into website/build
npm run serve      # serve the production build locally
npm run gen:api    # regenerate the Sphinx API reference (see below)
```

- **Base path matters**: the site is served under `/tasksat/` (`baseUrl` in
  `docusaurus.config.js`), so `http://localhost:3000/` is empty — use
  `http://localhost:3000/tasksat/`.
- **Pages**: `website/docs/` — `intro.md` (landing, `slug: /`), `getting-started/`,
  `reference/`, `theory/`. Sidebar is autogenerated from the directory tree
  (`sidebars.js`); order via `sidebar_position` front matter and `_category_.json`.
- **Generated pages**: `reference/grammar-formal.md` is generated from the parser
  by `src/smt/gen_grammar_doc.py`, run automatically by the `prestart`/`prebuild`
  hooks (so `python3` must be on PATH), or by hand with `npm run gen:grammar`.
  Do not hand-edit it.
- **Images**: `website/static/img/` (referenced as `/img/foo.png`).
- Full reference: [website/README.md](website/README.md).

### API Reference (Sphinx)

Code documentation for `src/smt/` is a Sphinx `autodoc` site generated from the
module docstrings, published inside the Docusaurus site at
https://nasa-jpl.github.io/tasksat/api/.

```bash
pip install -r requirements.txt -r requirements-docs.txt   # autodoc IMPORTS the modules
cd website && npm run gen:api                              # -> website/static/api/ (gitignored)
```

- **Sources**: `doc/api/` — `conf.py` plus `index.rst` and three grouped pages
  (`pipeline.rst`, `visualization.rst`, `tooling.rst`). Modules are listed
  explicitly with `.. automodule::`; nothing is auto-discovered. A new module in
  `src/smt/` must be added to one of those pages to appear.
- **Publishing**: the HTML goes into `website/static/api/`, which Docusaurus
  copies verbatim into its build — same Pages deployment, no second workflow.
  Run by `prebuild` (so CI always regenerates it), NOT by `prestart`.
- **Docstrings are reStructuredText**, not Markdown: blank line before a list,
  `::` before an indented literal block, backticks around anything containing
  `*` or `|`. `default_role = 'literal'` makes single backticks render as code.
  **Keep the build at 0 warnings.**
- **PLY rules hidden**: an `autodoc-skip-member` hook in `conf.py` drops the 221
  `p_*` / `t_*` functions of `tasknet_parser` (BNF docstrings — already published
  on the Formal Grammar page).

## VS Code Extension

[vscode-extension/](vscode-extension/) (TypeScript, esbuild; webview in vanilla TS +
Chart.js, no framework). The only UI (the Flask web UI is retired); the LLM advisor is
deliberately not ported (Claude Code in VS Code does that job; the advisor remains a CLI).

**Design.** The extension contains no verification logic: it spawns
`tasknet_verifier.py` (cwd = workspace folder) exactly like the CLI and reads the
artifacts from `.tasksat/schedules/<key>/latest/` (`<key>` = the `.tn` path relative to the root). So **any new verifier output must
land in an artifact (JSON) to reach the UI** — stdout is only parsed for the two cases
that write nothing (`--lint-only` findings, well-formedness error list). Nothing is
bundled: no Python, no Z3. Which verifier runs (`resolveInvocation` in `src/verifier.ts`):
`tasksat.verifierPath` (a `.py`, or a `tasksat` executable) → a TaskSAT checkout in the
workspace (`src/smt/tasknet_verifier.py` + `.venv`, developer mode) → a user-installed
package (`<tasksat.pythonPath> -m tasksat`, else `<ws>/.venv/bin/tasksat`) → **the
bundled verifier** (normal users): `npm run package` builds the TaskSAT wheel into
`vscode-extension/python/` (`scripts/bundleWheel.mjs`, gitignored) and ships it in the
`.vsix`; on the first Verify `src/bundled.ts` finds a Python >= 3.9, creates a venv in
the extension's global storage (`env-<wheel name>`, `.ready` marker; older envs deleted)
and pip-installs the wheel (Z3/PLY/matplotlib from PyPI — needs internet once). No
settings, no pip, no git for the user. Builds without the wheel fall back to `tasksat`
on PATH / `python3 -m tasksat`, with the "not installed" pip message.
Publisher: `havelund` (the extension ID is `havelund.tasksat`) — a VS Code Marketplace name, unrelated to GitHub; set in `package.json` `"publisher"`.
**On the Marketplace since 2026-12-10** (v0.1.0, uploaded by hand on the publisher page):
https://marketplace.visualstudio.com/items?itemName=havelund.tasksat
**Restricted Mode** (untrusted folder): `capabilities.untrustedWorkspaces = limited` —
colouring and reports work, Verify refuses with a *Manage Workspace Trust* button
(running the verifier executes a Python, possibly the workspace's `.venv`), and
`tasksat.pythonPath`/`verifierPath` are restricted settings. Without the declaration
VS Code disabled the whole extension in a new folder (no colours, no ▶).

- Commands: Verify / Verify (satisfy) / Verify with Options… / Lint Only / Show
  Structure / Show Transformed TaskNet / Cancel — editor title bar, CodeLens, sidebar.
- Diagnostics: syntax errors at the parser's `line N`; well-formedness and lint
  findings anchored on the first quoted identifier in the message (heuristic — the AST
  has no source positions).
- Report webview: originally a port of the retired web UI's report page and its
  timeline charts (rate zones are `{start_value, end_value, rate}`).
- Sidebar: all `.tn` grouped by folder, latest verdict icon, run history; a
  Documentation view linking the published site (`src/docs.ts` — slugs from the
  `website/docs/**` front matter; keep in sync when pages are added/renamed).
- Help: a Getting Started walkthrough (`walkthrough/*.md`, `contributes.walkthroughs`)
  and a `?` panel in the report header.
- Terminal parity: the report shows each run's exact command with Copy / Run in
  terminal. It comes from `metadata.json` `command`, which the verifier records via
  `recorded_command()` = the real `sys.argv` (all flags, shell-quoted; previously
  rebuilt from a few args, dropping `--timeout` etc.). Installed runs are recorded as
  `tasksat …` / `python -m tasksat …`; `terminalCommand()` in `src/reportPanel.ts`
  maps them (and a leading `python`) onto this window's verifier.
  Tests: `tests/test_recorded_command.py`, `tests/test_packaging.py`.

```bash
cd vscode-extension && npm install
npm run build | watch | typecheck
npm test          # @vscode/test-electron integration test, real verifier runs (needs repo .venv;
                  # also runs "installed mode" via PYTHONPATH -> a tasksat symlink to src/smt)
npm run package   # -> tasksat-<ver>.vsix ; code --install-extension tasksat-<ver>.vsix
```
`vscode-dsl/` is the older grammar-only extension (`tasknet.tasknet`; users should
uninstall it, both define the `tasknet` language); its grammar was copied into
`vscode-extension/syntaxes/` — edit it there now. Details: [vscode-extension/README.md](vscode-extension/README.md).

## Packaging (`pip install`, the `tasksat` command)

Since 2026-12-09 TaskSAT is installable: `pip install "git+https://github.com/nasa-jpl/tasksat"`
(PyPI not yet published) gives `tasksat FILE.tn` ≡ `python -m tasksat FILE.tn` ≡
`python src/smt/tasknet_verifier.py FILE.tn`, usable in any folder.

- **`src/smt` is installed as the package `tasksat`** (`[tool.setuptools] package-dir` in
  `pyproject.toml`). The modules keep their **flat imports** (`from tasknet_parser import …`):
  `src/smt/__main__.py` (the console-script target) puts the package folder on `sys.path`
  and calls `tasknet_verifier.cli()`. Chosen over rewriting every import to
  `from tasksat.…` (all modules + ~25 tests). Cost: the modules are importable top-level
  names once `tasksat` has run; don't add a module whose name could clash with a
  common package.
- **`tasknet_verifier.cli(argv=None)`** holds the argparse block (the `__main__` block
  just calls it). Add new flags there.
- **PLY tables**: `yacc.yacc(..., write_tables=W, debug=W)`, `W` = the module folder is
  writable — in a checkout `parsetab.py`/`parser.out` are rewritten as before; installed
  (read-only site-packages) nothing is written. `parsetab.py` ships in the wheel; regenerate
  and commit it after grammar changes (any run in the checkout does).
- **Dependencies**: runtime = ply, z3-solver (pinned exactly), matplotlib; extras `dev`
  (pytest) and `advisor` (anthropic). `requires-python >= 3.9` (vermin; tested with Apple's /usr/bin/python3 3.9.6 — the Python every Mac has).
  Graphviz stays optional. The advisor is repo-only (`tasksat_root()` = the checkout).
- **Release** (user-facing procedure: [RELEASING.md](RELEASING.md)): `.github/workflows/release.yml` — on a `v*` tag, builds wheel + sdist +
  `.vsix`, smoke-tests the wheel outside the repo, attaches all to a GitHub Release.
  **v0.1.0 published 2026-12-10**: https://github.com/nasa-jpl/tasksat/releases/tag/v0.1.0 .
  Users install from https://github.com/nasa-jpl/tasksat/releases/latest (the docs link
  there). New version: bump both versions, update `vscode-extension/CHANGELOG.md`, push a
  tag `vX.Y.Z`. A tag is a public release — only when the user asks.
  Marketplace: v0.1.0 uploaded by hand; from v0.1.1 the workflow's last step publishes the
  `.vsix` with `vsce publish --oidc` (Trusted Publishing: a policy on the `havelund` publisher
  trusting nasa-jpl/tasksat + `release.yml`, no environment — renaming the workflow breaks it;
  `id-token: write` permission). Global Azure DevOps PATs were retired 2026-12-01, so no PAT
  route. Fallback: upload the release's `.vsix` at marketplace.visualstudio.com/manage/publishers/havelund.
  The Marketplace rejects a version it already has: bump before tagging.
  On "release X.Y.Z": follow RELEASING.md (bump both versions + lock file, CHANGELOG
  entry, commit, push, tag, push tag), then watch the run and the Marketplace listing.
  NOT done: `twine upload` to PyPI, `ovsx publish` (Open VSX).
  Bump `version` in both `pyproject.toml` and `vscode-extension/package.json`.
- Tests: [tests/test_packaging.py](tests/test_packaging.py) (installed layout via a
  `tasksat → src/smt` symlink on PYTHONPATH; read-only parser; wheel contents).

## report.html (the report for command-line users)

Every CLI run writes `report.html` into its run folder and `latest/` (and prints a
`file://` link; `--open` opens a browser, `--no-html` skips it). It is the **extension's
report itself**, standalone: `vscode-extension/esbuild.mjs` builds `webview/main.ts` a
second time into `src/smt/report_assets/report.js` (+ `report.css` = `webview/report.css`
+ `webview/standalone.css`, which defines the `--vscode-*` theme variables for a browser,
light/dark). These assets are **committed** (so pip install from git works without Node)
— rebuild with `node esbuild.mjs` in `vscode-extension/` after webview changes;
`tests/test_report_html.py` checks they exist. `src/smt/tasknet_report_html.py` builds the
same `ReportData` as `loadReport()` in `src/artifacts.ts` (keep in sync), embeds it as
JSON and the PNGs as data: URIs → one self-contained file (~250–800 KB, ~6 ms).
In the page, `typeof acquireVsCodeApi === 'undefined'` → STANDALONE: `webview/standalone.ts`
stands in for the host (copy command, open json/png beside the page, docs links); the
Verify/Options/Open source/run picker/Run in terminal controls are not shown. The
startup code must stay at the END of `main.ts` (render() needs the module's consts).
The extension's own runs write the page too (cheap; shareable).

## Architecture

TaskSAT uses SMT-based scheduling:
```
.tn file → Parser → AST → Transformations → Wellformedness → SMT Encoding → Z3 Solver → Schedule/UNSAT
```

### Key Files and Pipeline

**SMT-based pipeline** (`src/smt/`):
- `tasknet_verifier.py` - Entry point
- `tasknet_parser.py` - PLY-based parser (.tn → AST)
- `tasknet_ast.py` - AST node definitions
- `tasknet_transforms.py` - **Critical**: AST transformation pipeline
- `tasknet_wellformedness.py` - Semantic validation
- `tasknet_lint.py` - Static lint pass (`--lint` / `--lint-only`), see below
- `tasknet_smt.py` - SMT encoding (zone-based discretization)

### Lint (on by default; `--no-lint` / `--lint-only`)

Static checks that go **beyond** well-formedness, in `tasknet_lint.py`. Well-formedness
is a type checker (names resolve, impacts suit their timelines) and aborts on failure.
Lint is semantic, runs after it on **every verification**, and **never blocks a run** —
the solver stays the authority. It is silent when there is nothing to report, so a clean
network's output is unchanged; `--lint-only` forces the section and skips the solve.

Findings carry one of two severities, and keeping them apart is the point:

- **`Severity.PROVEN`** — no schedule exists, and no reading of the spec makes that
  acceptable. Sound under TaskSAT's semantics.
- **`Severity.ADVISORY`** — something the spec cannot do, or does not say. May be
  deliberate.

**No rule currently emits PROVEN.** `unsatisfiable-initial` did, and was downgraded
after the MEXEC review: a timeline nothing writes may be managed outside the plan (set
by ground command), so the missing writer can be correct and deliberate. The analysis
is still exact — nothing in the spec can schedule the task — but whether that is a
*defect* depends on information the spec does not carry, and severity should not assert
it on the user's behalf. The enum keeps PROVEN for a rule that can earn it; if TaskSAT
grows a way to DECLARE a timeline externally managed, an undeclared one becomes a
genuine error and this rule is promoted back.

Rules (all advisory today):

| rule | |
|---|---|
| `unsatisfiable-initial` | no impact **anywhere** writes timeline `T`, so `T` holds its initial value for the whole plan, and that value fails some `pre`/`inv`/`post` on `T`. The only whole-network rule; the rest are per-taskdef |
| `unsupported-transition` | one taskdef's `pre` and `inv` on `T` admit disjoint values, with no impact of its own on `T` |
| `unused-timeline` | declared, never read or written |
| `no-op-impact` | an impact of `0` — changes nothing |

### Phase 1 portfolio (restructured 2026-10-11)

- The **main solver is the tracked one** (built directly with `assert_and_track` in the
  main context); the **untracked racer is a translated clone** (`_build_untracked_twin`
  strips the `Implies(tracker, c)` wrappers). Reason: `translate` into a fresh context
  costs ~2x on these nonlinear problems (seq_10: 115 s in main ctx vs 240 s translated),
  and the tracked side is the fast one on the `seq`/`seqforce` benchmarks. Before, the
  tracked side was the clone and a tracked SAT was discarded: seq_5 30 s, now 1 s;
  seq_10 3022 s / 256 s, now ~100 s.
- `_check_portfolio` returns on the **first usable answer** and abandons the loser
  (daemon thread): Z3 polls the interrupt flag only at some points and a losing
  nonlinear `check()` can run for minutes. Exception: if the untracked clone wins, its
  model must be translated into the main context, which requires the tracked solver to
  have stopped, so that path interrupts and waits.
- Schedules may differ between runs when the race is close. UNSAT cores come from the
  main (tracked) solver. `--no-unsat-core` = tracked single solve, no race.
- Remaining known cost: labelling every constraint (Apr 2026) makes the tracked solve
  ~4x slower than March's (seq_10: 22 s → 84 s). Coarser tracking would recover most.

**Why a separate pass rather than a wellformedness error.** A finding still describes a
network the user may legitimately want to run, so refusing to proceed would stop a
modeller inspecting what else breaks. And the solver already returns UNSAT with the same
cause — lint adds **speed and explanation**, not a new guarantee. That matters because
it is O(AST): the 50-downlink MEXEC network lints in 0.17 s and does not solve in 240 s.

Found the `opsci_enabled` finding in the MEXEC wp0-20 networks
(`jpl/mexec/debug/WP0_20_FINDINGS.md` observation D — judged not a defect, which is why
the rule is advisory). The `unsupported-transition` rule reproduces
`jpl/mexec/debug/debug1/find_missing_impacts.py` exactly — same 6 rows on the 09-25
network, same 5 on 09-21.

**Artifacts and UI.** Findings are written to `lint.json` beside the run's other
artifacts — including on the UNSAT path, which returns early from `main()` and is where
lint matters most (a finding is often the reason for the UNSAT). The file is absent when
there are no findings, so the UI treats missing as clean. The VS Code report
renders a **Lint** card above the UNSAT alert, PROVEN and ADVISORY grouped separately.

Tests: [tests/test_lint.py](tests/test_lint.py).

### Repository Structure

```
tasksat/
├── src/
│   ├── smt/          # Python SMT-based verifier
│   └── lean/         # Lean validator
├── tests/            # Pytest tests
│   └── tasknet_files/  # Test .tn files
├── doc/              # Internal notes, figures, benchmarks
│   └── api/            # Sphinx sources for the API reference (/tasksat/api/)
└── website/          # Docusaurus docs site (published to GitHub Pages)
    └── docs/           # The published pages (intro, getting-started, reference, theory)
```

### Task Instance Ranges

TaskSAT supports compact syntax for creating multiple task instances:
- `task T[min..max]` expands to `min` required tasks + `(max-min)` optional tasks
- `request task T[min..max]` expands to `min` required tasks + `(max-min)` request tasks
- `task T[count]` is shorthand for `task T[0..count]` (all optional)
- Expansion happens in `tasknet_transforms.py:expand_task_ranges()`
- Creates `TaskRange` AST nodes in parser, expands in transform pass (before other transforms)
- Use `--transform-only` to inspect expanded tasks

**Example:**
```tasknet
task science[2..4] : science_def { id 100; }
```
Expands to: `science_0`, `science_1` (required), `science_2`, `science_3` (optional)

### Auto-Instantiation

TaskSAT automatically creates task instances when taskdefs are referenced in type-level dependencies (`after` or `containedin` constraints).

**Key behavior:**
- **One instance per dependent task** (MEXEC semantics): Each task depending on a taskdef gets its own instance
- **Naming**: Auto-created instances are `{taskdef}_auto_0`, `{taskdef}_auto_1`, etc.
- **Skipped if manual instances exist**: If you create ANY instance of a taskdef manually, auto-instantiation is skipped
- **Transform pass**: Happens in `tasknet_transforms.py:instantiate_from_definitions()`
- **View with**: `--transform-only` flag writes `.tasksat/transformed/<filename>_transformed.tn`

**Example:**
```tasknet
taskdef predrive { duration 300; }
taskdef drive { after predrive; }  // Type-level dependency

task drive1 : drive {}
task drive2 : drive {}
```
Creates: `predrive_auto_0` (for drive1), `predrive_auto_1` (for drive2)

**Why one-per-dependent?** Allows independent scheduling - each drive can have its predrive at different times, potentially overlapping.

### Sessions (Nested Subtasks)

A `taskdef` whose body contains nested `task` declarations is a **session** (a
**super task** in planning/MEXEC terms; the manual mentions both names). It is
**pure sugar**: each session instance is flattened into ordinary qualified
instances before any solver work — **zero solver changes, no new semantics**.

**Key behavior:**
- **Qualified naming**: each child becomes `{instance}__{child}` (SEP = `__`,
  parse-safe). There is NO dotted-name (`drive1.preheat`) surface syntax.
- **Sibling refs qualified**: a child's bare sibling reference (`after preheat`,
  `containedin maintainheat`) is rewritten to the qualified sibling
  (`after drive1__preheat`), scoping it to its own instance.
- **Conservative fan-out**: a session-level `after <otherSession>` applies to
  EVERY child of the referrer and references ALL children of the target
  ("after the whole predecessor session"). An ordinary task's `after <session>`
  (top level, or a child whose sibling is a nested session) also expands to all
  the session's children (fixed 2026-12-10; before: "non-existent task").
- **Transform pass**: `tasknet_transforms.py:flatten_sessions()`, Pass 0.5 —
  after `expand_task_ranges`, before `desugar_sequence` and (crucially) before
  `instantiate_from_definitions`.
- **View with**: `--transform-only` (writes `.tasksat/transformed/<file>_transformed.tn`).

**Example:**
```tasknet
taskdef PreHeat { duration_range [30, 40]; }
taskdef Drive   { duration_range [60, 80]; }

taskdef DriveSession {
  task preheat : PreHeat;
  task drive   : Drive { after preheat; }
}

task drive1 : DriveSession;
task drive2 : DriveSession { after drive1; }
```
Flattens to `drive1__preheat`, `drive1__drive` (after `drive1__preheat`),
`drive2__preheat` (after all drive1 children), `drive2__drive` (after its sibling
+ all drive1 children).

**Implementation:**
- AST: `children: List[Task]` field on `Task` and `TaskRange` in [tasknet_ast.py](src/smt/tasknet_ast.py)
- Parser: `task_def` admitted as a `task_body_item`, collected into `children` in [tasknet_parser.py](src/smt/tasknet_parser.py)
- Transform: `flatten_sessions()` (Pass 0.5) in [tasknet_transforms.py](src/smt/tasknet_transforms.py)
- Printer: emits `children` for round-trip fidelity in [tasknet_printer.py](src/smt/tasknet_printer.py)
- Tests: unit ([tests/test_sessions.py](tests/test_sessions.py)) + end-to-end (`tasknet59`–`61` in [tests/test_verifier1.py](tests/test_verifier1.py))
- This is **Phase 1** of the compositional-scaling design ([jpl/mexec/doc/compositional-scaling.tex](jpl/mexec/doc/compositional-scaling.tex)); the inductive-invariant special case (`--compositional`) is shipped — see [Compositional Inductive-Invariant Sequencing](#compositional-inductive-invariant-sequencing---compositional).

### Compositional Inductive-Invariant Sequencing (`--compositional`)

Opt-in scaling check: verify that ONE session preserves a predicate `P` (`{P}S{P}`)
and conclude that ANY-length sequence of that session preserves `P` — verify once,
sequence for free, N-independent. This is the `pre = post = P` special case of a
session interface (Phase 2 of the compositional-scaling design).

**Invariant block sugar.** `invariant { P }` desugars to `initial { P }` +
`final within initial;` (so `effective_final_constraints() == P` and `P@0` seeds
the realizability init region). Add `compositional` — `invariant compositional { P }`
— to opt into the check from the spec (equivalent to passing `--compositional`).

```tasknet
invariant compositional { mode = idle; }   // check {P}S{P} => forall N . {P}S^N{P}
```

**Two checks (both required for HOLDS).** `{P}S{P}` needs BOTH, over the same P:
- **AA safety** — `∀i.∀s. valid(i,s) → P(final)`. Exactly the existing
  `final within initial` property check.
- **AE realizability-under-P** — `∀state⊨P. ∃s. valid(state,s) ∧ P(final)`. The
  `--realizability` CEGIS confined to P and requiring the schedule to land back in P
  (`check_realizability(..., require_final=True)`).

Safety ALONE is **vacuously true** for P-states that admit no schedule (the "vacuity
trap") and does not license sequencing; AE closes that gap. Verdict is **HOLDS iff
BOTH hold**, VIOLATED if either is violated, else UNKNOWN.

**Single-session projection.** `project_single_session()` reduces an N-instance
session network to a 1-instance network (reading session structure from the
pre-transform AST), so both checks run in Θ(1) task time regardless of N; the result
discharges all N.

**Preconditions (enforced/assumed):**
- **Uniformity (enforced).** The verify-once-hold-for-all-N argument is sound only
  for a uniform chain `S^N`. `project_single_session()` rejects (hard error, no
  verdict) any network whose session instances are not all interchangeable — same
  taskdef, params, and body, modulo identity and cross-session deps. Without this a
  P-preserving session followed by a P-breaking one would yield a false HOLDS.
  Guard: `_assert_uniform()` in [tasknet_compositional.py](src/smt/tasknet_compositional.py);
  fixture `tasknet68` (heterogeneous → refused).
- **γ = 0 (assumed).** No inter-session gap drift. Cross-session dependencies are
  dropped by the projection; the γ-closure check (`∀v⊨P. P(v+γ)`) is a deferred
  follow-up.

**No full-network solve.** When compositional is active the verifier projects to the
single session BEFORE encoding, so it never builds/solves the O(N) network. It shows
the FIRST session instance's schedule (labeled representative), not a materialized
N-instance schedule. AA/user-properties are checked ONCE (Phase 2) and reused by the
proof (Phase 3.5) via `check_compositional(..., aa_result=...)` — no duplicate solve
or double-listed properties.

**Usage:**
```bash
python src/smt/tasknet_verifier.py net.tn --compositional
# or opt in from the spec with `invariant compositional { ... }` (no flag needed)
# Tuning: --compositional-max-iters (default 50), --compositional-budget (default 60s)
```
Results ship in `properties.json` under the name `compositional` (with `aa`/`ae`
sub-statuses and `session`) and in `metadata.json`; an AE counterexample's unsat core
is written to `compositional_unsat_core.json`.

**Implementation:**
- AST: `TaskNet.invariant_constraints` / `compositional` fields in [tasknet_ast.py](src/smt/tasknet_ast.py)
- Parser: `invariant_block` productions + `invariant`/`compositional` keywords in [tasknet_parser.py](src/smt/tasknet_parser.py)
- Transform: `desugar_invariant()` (Pass -2, runs first) in [tasknet_transforms.py](src/smt/tasknet_transforms.py)
- Projection + orchestration: [tasknet_compositional.py](src/smt/tasknet_compositional.py)
- AE-under-P: `check_realizability(..., require_final=True)` in [tasknet_realizability.py](src/smt/tasknet_realizability.py)
- CLI + Phase 3.5 reporting: [tasknet_verifier.py](src/smt/tasknet_verifier.py)
- Tests: [tests/test_compositional.py](tests/test_compositional.py) + fixtures `tasknet62` (HOLDS) / `tasknet63` (AE-violated)

### Parameters

TaskSAT supports parameters at three scopes: tasknet-level, taskdef-level, and task-level. Parameters allow you to define reusable values and avoid magic numbers in your specifications.

**Syntax:**
```tasknet
// TaskNet-level parameters (global scope)
tasknet Example {
  param GLOBAL_DURATION = 10;
  param GLOBAL_RATE = 0.5;
  
  // TaskDef-level parameters (inherited by instances)
  taskdef work {
    param {
      DURATION = GLOBAL_DURATION;  // Can reference global params
    }
    duration DURATION;
  }
  
  // Task-level parameters (highest priority)
  task t1 : work {}  // Uses DURATION=10 from taskdef
  
  task t2 : work {
    param {
      DURATION = 20;  // Override to 20
    }
  }
  
  task t3 {
    duration GLOBAL_DURATION;  // Direct reference to global param
  }
}
```

**Resolution order (highest to lowest priority):**
1. Task-level params
2. TaskDef-level params (for tasks instantiated from taskdefs)
3. TaskNet-level params

**Where a parameter reference is accepted (parser):**
- `duration PARAM;`, `start PARAM;`, `priority PARAM;`
- `duration_range R;` / `start_range R;` / `end_range R;` where `R` is a range-valued
  parameter (`param R = [a, b];`)
- the right-hand side of a `param { X = PARAM; }` entry

Not accepted (syntax error): a parameter name inside range brackets, in timeline
declarations, impact values, `pre`/`inv`/`post` conditions, temporal formulas, or `id`.
The `range` production and those value positions take `NUMBER` only.

**Semantics (fixed 2026-10-11, see `tests/test_params.py`):**
- A taskdef's parameterised fields (`dur`, `start`, `priority`, the three ranges) are
  resolved with the taskdef's own environment AND re-resolved per explicit instance /
  instance range in the instance's environment (`resolve_parameters` copies the raw
  `ParamRef` onto instances that do not set the field), so `param { X = 45; }` on an
  instance changes the inherited `duration X;`. Auto-instantiated instances get the
  taskdef's own resolution.
- `TaskRange` declarations are resolved like tasks (previously skipped).
- A tasknet with no tasks resolves its timelines against the global environment
  (previously `UnboundLocalError`).
- `duration`/`start`/`priority` are preferences handled by Z3 `Optimize`, which is
  constructed in optimize mode whenever there is something to optimize: optional /
  request tasks, a priority, or a preferred start/duration (`has_objectives` in
  `TaskNetSMT.__init__`). Previously only optional/request tasks triggered it.
- Pre-transform consumers (`tasknet_printer.py`, `tasknet_structure_viz.py`) render a
  `ParamRef` by name; the temporal visualiser receives the transformed AST.

**Implementation:**
- Parsed as `ParamDecl` and `ParamRef` AST nodes (tasknet_parser.py)
- Resolved in `resolve_parameters()` transform (tasknet_transforms.py)
- Resolution happens FIRST, before all other transforms

## Working with Branches

- **main** - Public repository (github.com/nasa-jpl/tasksat)

**Remote setup:**
```bash
git remote -v
# origin: github.com/nasa-jpl/tasksat (public)
```

## Timeline Semantics

### Atomic Timelines

Atomic timelines enforce mutual exclusion using integer [0,1] values (0 = unclaimed, 1 = claimed).

**Syntax:**
```tasknet
resource : atomic = 0;  // Initialize to 0 (unclaimed), default is 0 if omitted
```

**Impacts:**
- **Only cumulative impacts allowed**: `+= 1` (claim), `-= 1` (release)
- **Assignment impacts rejected**: `= 0`, `= 1` are not allowed - they don't enforce mutual exclusion
- **All timings allowed**: `pre`, `maint`, `post`
- **Most common pattern**: `maint { resource += 1; }` for automatic claim/release

**Constraints:**
- **Use numeric syntax**: `resource = 0`, `resource = 1`, `resource >= 1`, etc.
- **Boolean syntax rejected**: `resource = true/false` is not allowed

**Why cumulative-only?**
Assignment allows conflicts: if Task A does `resource = 1` at time 10 and Task B does `resource = 1` at time 15, both succeed without detecting the conflict (the timeline just stays at 1). Cumulative impacts with [0,1] bounds enforce mutual exclusion via overflow detection: if both tasks try `+= 1`, the value goes to 2, violating the [0,1] constraint.

**Auto-generated task state timelines:**
When you use `active(T)` syntax or reference `__T_active` timelines, the system automatically generates atomic timelines with `maint { __T_active += 1; }` impacts.

### Rate Timeline Value vs Rate Impacts

Rate timelines track both a VALUE (resource level) and a RATE (how fast it changes). Impacts can modify either:

**Value impacts** (write to zone s+1):
```tasknet
impacts {
  pre { battery += 30.0; }    // Adds to value at zone s+1
  maint { battery += 10.0; }  // Adds to value at start (s+1), subtracts at end
}
```

**Rate impacts** (write to zone s):
```tasknet
impacts {
  maint { battery +~ 2.0; }   // Adds to rate at zone s (affects entire execution)
  pre { battery =~ 1.0; }     // Sets rate at zone s
}
```

**Why the difference?**
Rate impacts must write to zone s to affect the entire task execution interval [s, e]. Value impacts write to zone s+1 to maintain the separation between "input state" (zone s) and "execution state" (zone s+1), consistent with all other timeline types.

## Language Features

### Mutex Syntax

TaskSAT supports concise mutex syntax for expressing mutual exclusion between tasks:

```tasknet
constraints {
  mutex [science1, science2];  // Within-group: no two tasks can overlap
  mutex [drive1, drive2] with [science1, science2];  // Between-group: cross-product exclusion
}
```

**Taskdef operands.** Mutex operands may be **task instances** OR **taskdefs**. A taskdef
operand expands to *all* of its instances — manual and auto-instantiated (`*_auto_N`) alike.
This lets you say "no two of these ever overlap" at the type level without enumerating
instances. Instance and taskdef names may be mixed in one group (e.g. `mutex [A, drive1]`).

Given taskdefs `A → {a0, a1}` and `B → {b0, b1}`:

```tasknet
constraints {
  mutex [A, B];        // Default: flatten all operands, exclude EVERY pair,
                       //   including same-taskdef pairs a0-a1 and b0-b1.
                       //   (mutex [A] alone means "no two A instances overlap")
  mutex cross [A, B];  // cross-only: exclude only cross-operand pairs
                       //   (a0-b0, a0-b1, a1-b0, a1-b1); a0-a1 and b0-b1 may overlap
  mutex [A] with [B];  // Between-group: cross-product of {a0,a1} x {b0,b1}
}
```

- Only the plain within-group form (`group_b is None`) is affected by `cross`; the `with`
  form is always a cross-product of the two flattened groups and does not accept `cross`.
- For plain instance operands (no taskdefs), `mutex cross [t1, t2]` is identical to
  `mutex [t1, t2]` (each operand is a singleton group).
- A taskdef operand with **zero instances** is an error (raised during transform).

**Implementation:**
- Parsed as `TLMutex` AST node with a `cross_only` flag (tasknet_parser.py); `mutex cross [...]`
  sets `cross_only=True`
- Desugared to task boundary comparisons in `desugar_mutex()` transform (tasknet_transforms.py)
- Desugars AFTER `instantiate_from_definitions()` (Pass 7) so taskdef operands can expand to
  auto-instances; taskdef→instance expansion uses `inst.definition == name`
- More efficient than `always (active(A) -> not active(B))` syntax

### Unnamed Constraints

Both named and unnamed constraints are supported:

```tasknet
constraints {
  prop my_constraint: mutex [A, B];  // Named
  mutex [C, D];  // Unnamed (auto-named as "mutex_C_D")
  always (battery >= 20.0);  // Unnamed (auto-named as "constraint_1")
}
```

**Auto-naming:**
- `mutex [A, B]` → `"mutex_A_B"`
- `sequence [A, B]` → `"sequence_A_B"`
- Generic formulas → `"constraint_N"` (counter-based)

### Time-Constrained Dependencies

TaskSAT supports optional time range parameters on `after` and `containedin` dependencies to express temporal gaps and offsets.

**After dependencies** (with optional gap):
- `after A` - No gap: `B.start >= A.end` (immediate succession allowed)
- `after A [min, max]` - Full range: `B.start ∈ [A.end + min, A.end + max]`
- `after A num` - Shorthand for `[0, num]`: `B.start ∈ [A.end, A.end + num]`

**Containedin dependencies** (with optional offsets):
- `containedin A` - No offsets: `A.start <= child.start AND child.end <= A.end` (exact containment)
- `containedin A [s_min, s_max] [e_min, e_max]` - Full ranges:
  - Start offset: `child.start ∈ [A.start + s_min, A.start + s_max]`
  - End offset: `child.end ∈ [A.end - e_max, A.end - e_min]`
- `containedin A num1 num2` - Shorthand for `[0, num1] [0, num2]`
- `containedin A num` - Shorthand for `[0, num] [0, num]`
- **Mixed per-offset**: Can mix range/shorthand for individual offsets:
  - `containedin A 10 [20,30]` → `containedin A [0,10] [20,30]`
  - `containedin A [10,20] 30` → `containedin A [10,20] [0,30]`

**Example:**
```tasknet
taskdef predrive { duration_range [10, 10]; }
taskdef drive { 
  after predrive [50, 100];  // Start 50-100 time units after predrive ends
  duration_range [30, 30]; 
}

taskdef warmup { duration_range [50, 50]; }
taskdef science {
  containedin warmup [5, 10] [5, 10];  // Start 5-10 after warmup starts, end 5-10 before warmup ends
  duration_range [30, 30];
}

task drive1 : drive {}
task warmup1 : warmup {}
task science1 : science {}
```

**Behavior:**
- Auto-instantiates `predrive_auto_0` for `drive1`
- `drive1.start ∈ [predrive_auto_0.end + 50, predrive_auto_0.end + 100]`
- `science1.start ∈ [warmup1.start + 5, warmup1.start + 10]`
- `science1.end ∈ [warmup1.end - 10, warmup1.end - 5]`

**Implementation:**
- AST: `AfterDependency` and `ContainedinDependency` dataclasses in [tasknet_ast.py](src/smt/tasknet_ast.py)
- Parser: Extended grammar in [tasknet_parser.py](src/smt/tasknet_parser.py) supports all syntax variants
- SMT: Gap and offset constraints in [tasknet_smt.py](src/smt/tasknet_smt.py)
- Transforms: Dependency object handling in [tasknet_transforms.py](src/smt/tasknet_transforms.py)
- Printer: Smart formatting in [tasknet_printer.py](src/smt/tasknet_printer.py)

### Initial and Final Blocks

TaskSAT has two symmetric blocks describing timeline state at the boundaries of a
schedule. They share the same body grammar (`tlcon` statements: `timeline = value;`
or `timeline in v1, [lo,hi], ...;`) but differ fundamentally in meaning.

**`initial {...}` — a hard constraint.** Sets/constrains timeline state at time 0
(zone 0). Added to the SMT solver; it restricts which schedules are valid.

```tasknet
initial {
  battery = 50.0;
  mode = idle;
}
```

**`final {...}` — a checked property.** Asserts that *for every valid schedule*,
the terminal state satisfies the constraints. It is **not** a constraint (it never
restricts scheduling); it is verified like a `properties {...}` entry. If some
schedule ends in a violating state, that schedule is reported as a counterexample.
It appears in the property results (console, `properties.json`, VS Code report) under the
name `final`.

```tasknet
final {
  battery in [55.0, 100.0];   // must hold at the end of every schedule
  mode = idle;
}
```

**Checkpoint = makespan, not horizon.** The final state is evaluated *right after
the last scheduled task ends* (the makespan `M = max(end)`), which may be earlier
than the horizon `end`. This is the right-limit of each timeline at `M`:
- **Rate timelines**: read the VALUE at time `M` (continuous), i.e. before any
  drift over the remaining `[M, end]` tail.
- **State / atomic / cumulative / claimable timelines**: read the post-task value
  (post-impacts of the last task applied), which is constant through to the horizon.
- Caveat: a value-`+=` post-impact on a *rate* timeline by the last task is not
  reflected in the final read (rate finals read the pre-post-impact value at `M`).

**`final within initial {...}` — extension sugar.** The final constraints are the
initial block's constraints plus the ones listed. Convenient for "end where we
started, and also ...". The block is optional: `final within initial;` means
exactly the initial constraints. Note this includes initial's constraints
literally, so `initial { battery = 50; }` + `final within initial { battery in
[55,100]; }` is contradictory (can never hold).

```tasknet
initial { mode = idle; }
final within initial { battery in [55.0, 100.0]; }  // mode = idle AND battery in [55,100]
```

```tasknet
initial { mode = idle; battery = 50.0; }
final within initial;   // every schedule must end exactly as it started
```

**Implementation:**
- AST: `TaskNet.final_constraints` / `final_extends_initial` + `effective_final_constraints()` in [tasknet_ast.py](src/smt/tasknet_ast.py)
- Parser: `final_block` productions (`final {...}`, `final within initial {...}`, `final within initial;`) in [tasknet_parser.py](src/smt/tasknet_parser.py)
- SMT: `_encode_final_holds()` / `_final_makespan()` / `_final_zone_index()`, checked (negated) in `check_temporal_properties()` in [tasknet_smt.py](src/smt/tasknet_smt.py)
- Wellformedness / Transforms / Printer: mirror the `initial` handling for `final`

### Realizability Check (`--realizability`)

Opt-in third verification phase: `python src/smt/tasknet_verifier.py net.tn --realizability`

**Semantics:** `forall initial state i . exists schedule s . valid(i, s)` — every
initial state admitted by the spec must admit some valid schedule. Complements the
two standard checks: validity (`∃ i, s`) only proves SOME initial state works, and
property checking (`∀ i, s . valid → sat`) is **vacuously true** for initial states
with no schedules. Example: with `initial { battery in [0, 59]; }` and a task
requiring `battery >= 30`, validity passes (picks ≥ 30) but realizability reports
the counterexample `battery < 30` (an initial state with NO valid schedule), with
an unsat core explaining why (`realizability_unsat_core.json`).

**Implementation:** CEGIS loop in [tasknet_realizability.py](src/smt/tasknet_realizability.py)
(direct ∀∃ quantification would choke on the nonlinear rate×duration terms):
repeatedly pick an uncovered initial state, solve the planning problem pinned to it
(UNSAT ⇒ counterexample), else block the whole region covered by the found
schedule skeleton via a quantified *linear* clause (times pinned ⇒ linear).
The region is exact, not sampled: it is the solution set of the residual
inequality system in the initial-state variables (the sample only serves to
discover the skeleton; soundness is by construction).
Supporting hooks in [tasknet_smt.py](src/smt/tasknet_smt.py): `track=False`
encoder mode (exact `solver.assertions()`) and `init_region_constraints`
(zone-0 constraint recording — keep in sync when adding zone-0 constraints).
Results: HOLDS / VIOLATED / UNKNOWN (iteration/time budget), shipped in
`properties.json` under the name `realizability` and in `metadata.json`.
Tuning: `--realizability-max-iters` (default 50), `--realizability-budget` (default 60s).

### Solve Timeout (`--timeout`)

Optional wall-clock bound on the **Phase-1 validity solve** (the scaling
bottleneck), in seconds: `python src/smt/tasknet_verifier.py net.tn --timeout 10`.
Omitted or `0` means no limit.

**Mechanism.** Applied as a Z3 per-solver `timeout` on the Phase-1 solver *and* its
tracked twin (the portfolio race), so it interrupts the actual solve in-process — a
wall-clock `timeout(1)` shell wrapper can't, and macOS ships no such command anyway.
When the deadline fires, `check()` returns `unknown`, which `TaskNetTL.solve()`
surfaces as a `SolverTimeout` exception (only when a deadline was set — otherwise
`unknown` keeps its historical fall-through). The verifier catches it and records
`status: "timeout"` in `metadata.json` (via `save_failed_verification(...,
error_type="timeout")`) rather than misreading it as UNSAT. Scoped to Phase 1; the
property checks keep their own 10 s cap and the opt-in checks their `--*-budget`.

**VS Code.** The `tasksat.timeout` setting, or *Verify with Options… › Validity solve
timeout* for one run, passes `--timeout`.

**Implementation:**
- SMT: `TaskNetSMT.__init__(..., timeout_ms=...)` sets the solver/twin timeout;
  `solve()` raises `SolverTimeout` on `unknown` in [tasknet_smt.py](src/smt/tasknet_smt.py)
- CLI: `--timeout` flag + `SolverTimeout` handling in [tasknet_verifier.py](src/smt/tasknet_verifier.py)
- Tests: [tests/test_timeout.py](tests/test_timeout.py)

### Property-Check Timeout (`--property-timeout`)

Optional per-property Z3 cap for the **Phase-2 property-verification solve** (the
`∀∀` checks: user `properties {...}`, the `final` block, and the AA half of
`--compositional`), in seconds. Distinct from `--timeout`, which bounds only the
Phase-1 validity solve. Omitted means the historical default of **10 s per property**
(so the flag is a no-op unless set — no behavior change).

**Why it exists.** Each property is negated and handed to Z3 under a hardcoded 10 s
cap; on **nonlinear** queries (rate × zone-width products across many
battery-touching tasks) Z3 can exceed 10 s and return `unknown`, which surfaces as
property status `unknown` even though the property in fact HOLDS given more time. A
faithful `--compositional` re-model of a battery-heavy mission is the motivating case:
its AA ∀-schedule query needs ~34 s, so it reports UNKNOWN by default but **HOLDS**
with `--property-timeout 180`. The flag raises the cap for exactly these cases; AE
realizability and Phase-1 keep their own budgets.

```bash
python src/smt/tasknet_verifier.py net.tn --property-timeout 180
python src/smt/tasknet_verifier.py net.tn --compositional --property-timeout 180
```

**Implementation:**
- SMT: `check_temporal_properties(..., property_timeout_ms=10000)` — both
  `enc.solver.set("timeout", ...)` sites use the parameter in [tasknet_smt.py](src/smt/tasknet_smt.py)
- Compositional: `check_compositional(..., property_timeout_ms=10000)` threads it to
  the AA check in [tasknet_compositional.py](src/smt/tasknet_compositional.py)
- CLI: `--property-timeout` flag; `main()` computes `property_timeout_ms` and passes
  it to the Phase-2 property check and to `check_compositional` in [tasknet_verifier.py](src/smt/tasknet_verifier.py)

### LLM Advisor (`tasknet_advisor.py`)

An LLM-assisted advisor that reads a `.tn`, runs the verifier for diagnostics, asks
Claude to propose a rewrite (e.g. restructure a flat network into a uniform session
with `invariant compositional { P }` so it checks N-independently), applies the
proposal **to a copy**, re-verifies, and reports before/after. **The original file is
never modified** — "accept" only copies the chosen rewrite to a path you name.

**Two conversation modes** (both built on the single-iteration primitive
`advise_once`):
- **`--mode step` (default)** — human-in-the-loop: run ONE iteration, then stop so you
  can evaluate the proposal + diff + verdict, exactly like normal prompting. Resume
  with `--continue <session.json>` (optionally `--feedback "..."`), or `--accept
  OUT.tn` to save the best attempt.
- **`--mode loop`** — iterate autonomously until the goal is met or the
  `--max-iters` / `--budget` cap is hit, keeping the best-improving copy.

```bash
python src/smt/tasknet_advisor.py FILE.tn \
  --mode step --goal "make this compositional and preserve intent" \
  --verify-flags "--compositional"
# then, after reviewing:
python src/smt/tasknet_advisor.py --continue .tasksat/advisor/<stem>/<ts>/session.json \
  --feedback "keep the recharge net-zero"
```

**Key behavior:**
- **Backend**: Anthropic API; `import anthropic` is **lazy** (inside `propose_rewrite`)
  and `ANTHROPIC_API_KEY` is read from the env, so the module and its tests import
  without the SDK or a key. Tests inject a mock proposer.
- **Diagnostics**: the verifier runs **out-of-process** (its Z3 solves can't be
  interrupted in-process) with a per-verify wall-clock cap; results are read from the JSON
  artifacts (`metadata.json`/`properties.json`/`unsat_core.json`), not stdout.
- **Syntactic gate**: every LLM rewrite is `parse_tasknet`-validated (and
  round-tripped through `print_tasknet_to_string`) before any solve; a parse error is
  fed back to the LLM as the next turn's context rather than aborting.
- **Fidelity guard** (`check_fidelity`, on by default; `--no-fidelity-guard` to opt
  out): after the parse gate and before any solve, the candidate's AST is compared to
  the original's and **rejected** (fed back like a parse error, no solve) if it reaches
  a verdict by *gutting the model rather than restructuring it*. It refuses three
  semantic-deletion cheats: (1) **dropping** a declared timeline or taskdef; (2)
  **neutralizing** — keeping a taskdef by name but zeroing/removing its active impact
  on a timeline it used to drive (`+~ -0.01` → `+~ 0.0`); (3) **orphaning** — demoting
  a required taskdef to request/optional-only (or un-instantiating it) so
  `--compositional`'s single-session projection would discard it. Motivated by two real
  MEXEC-199 advisor runs that both hit HOLDS this way (see
  [jpl/mexec/compositional/FINDINGS_199.md](jpl/mexec/compositional/FINDINGS_199.md));
  "no deletion" is thus enforced as *no semantic deletion*, not just no missing
  declaration.
- **Artifacts**: everything for a run lives under `.tasksat/advisor/<stem>/<ts>/`
  (copies, per-attempt verification dirs, `session.json`, `report.json`/`report.md`).

**CLI only** (the web UI that showed advisor sessions is retired): read
`report.md` in the session folder. Advisor artifacts live under gitignored `.tasksat/`.

**Implementation:**
- Advisor + CLI: [tasknet_advisor.py](src/smt/tasknet_advisor.py)
- Tests (mock proposer, no API key): [tests/test_advisor.py](tests/test_advisor.py)

## Dependencies

**Python:**
- z3-solver - SMT solver
- ply - Parser generator
- matplotlib - Visualization
- anthropic - LLM advisor (`tasknet_advisor.py`); optional (`pip install "tasksat[advisor]"`), lazily imported
- pytest - Testing (`[dev]` extra)
- Graphviz `dot` (system package) - structure diagrams; optional, skipped if absent

