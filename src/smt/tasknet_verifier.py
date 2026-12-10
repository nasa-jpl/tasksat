#!/usr/bin/env python3
"""Command-line entry point: verify a `.tn` file end to end.

Drives the whole pipeline — parse, transform, well-formedness check, SMT
encoding, solve — and writes the results (schedule JSON, Gantt chart, timeline
plots, property results, unsat core, console log) under
`<root>/.tasksat/schedules/<model key>/<timestamp>/`, where `<root>` is chosen by
`output_root()` — the project containing the `.tn` file, NOT the current directory,
so a run from any terminal folder lands where the VS Code extension looks — and the
model key is the `.tn` path relative to `<root>` (see `tasksat_paths`)::

    python src/smt/tasknet_verifier.py tasknet.tn                  # optimize (default)
    python src/smt/tasknet_verifier.py tasknet.tn --mode satisfy   # any valid schedule
    python src/smt/tasknet_verifier.py tasknet.tn --transform-only # inspect the transformed AST

Verification runs in phases: validity (does a schedule exist), then the temporal
properties and the `final` block, plus the opt-in `--realizability` and
`--compositional` checks (see `tasknet_realizability` and
`tasknet_compositional`).

For real-time progress indicators, run with `python -u`, or set
`PYTHONUNBUFFERED=1`.
"""
import argparse
import os
import sys
import time
from pprint import pprint
from io import StringIO
from typing import Optional
from pathlib import Path

# Set environment variable to request unbuffered mode
os.environ['PYTHONUNBUFFERED'] = '1'

from tasknet_parser import parse_tasknet_file
from tasknet_transforms import apply_transforms
from tasknet_smt import TaskNetSMT, TaskNetTL, SolverTimeout
from tasknet_wellformedness import check_wellformedness
from color_utils import error, success, warning, info, header, bold, dim, Colors


class TeeOutput:
    """Capture output while still displaying it to the terminal.

    Installed as `sys.stdout` for the duration of a run so the full console
    transcript can be written to `console_output.txt` alongside the other
    results, and shown in the VS Code report.
    """
    def __init__(self):
        """Start capturing, wrapping the current `sys.stdout`."""
        self.terminal = sys.stdout
        self.log = StringIO()

    def write(self, message):
        """Write to the terminal and to the capture buffer."""
        self.terminal.write(message)
        self.log.write(message)

    def flush(self):
        """Flush the terminal (the buffer needs none)."""
        self.terminal.flush()

    def getvalue(self):
        """Everything captured so far, as a string."""
        return self.log.getvalue()


# Global variable to capture console output
_console_output = None


# ---------------------------------------------------------------------------
# Where results go
# ---------------------------------------------------------------------------

#: Set by the CLI from --output-dir (see output_root()); $TASKSAT_OUTPUT_DIR is read
#: by tasksat_paths.find_output_root itself.
_OUTPUT_ROOT = None

# The layout lives in tasksat_paths (shared with the advisor).
from tasksat_paths import PROJECT_MARKERS, find_output_root, model_dir, model_key, transformed_path  # noqa: E402,F401


def output_root(tn_path) -> "Path":
    """`find_output_root` honouring the CLI's --output-dir."""
    return find_output_root(tn_path, _OUTPUT_ROOT)


def run_dirs(tn_path):
    """Fresh timestamped run dir and the `latest/` mirror for `tn_path` (both created).

    Under `<root>/.tasksat/schedules/<model key>/` — the key is the .tn path relative
    to the root (tasksat_paths.model_key), so same-named models in different folders
    keep separate histories.
    """
    from datetime import datetime
    base = model_dir(tn_path, output_root(tn_path))
    run_dir = base / datetime.now().strftime("%Y-%m-%d_%H-%M-%S")
    latest_dir = base / 'latest'
    run_dir.mkdir(parents=True, exist_ok=True)
    latest_dir.mkdir(parents=True, exist_ok=True)
    global _LAST_RUN
    _LAST_RUN = (run_dir, latest_dir, tn_path)
    return run_dir, latest_dir


#: The run folders of the latest run_dirs() call (for report.html after main()).
_LAST_RUN = None


def write_html_report(open_browser: bool = False) -> None:
    """Write report.html for the run main() just made, and print where it is.

    The page is the VS Code report as one self-contained file (tasknet_report_html),
    for command-line users. Never fails the run: a problem is reported and skipped.
    """
    if _LAST_RUN is None:
        return
    run_dir, latest_dir, tn_path = _LAST_RUN
    try:
        from tasknet_report_html import write_report_html
        root = output_root(tn_path)
        page = write_report_html(run_dir, latest_dir, Path(tn_path).stem,
                                 model_key(tn_path, root), str(root))
    except Exception as e:  # noqa: BLE001 — a report problem must not hide the verdict
        print(warning(f"⚠️  report.html not written: {e}"))
        return
    if page is None:
        return
    url = page.resolve().as_uri()
    print(f"🌐 Report (open in a browser): {url}")
    if open_browser:
        import webbrowser
        webbrowser.open(url)


def recorded_command(path: str, mode: str = 'optimize', extra=()) -> str:
    """The command line to store in `metadata.json`, so a user can re-run it in a terminal.

    When run as a script this is the real invocation (`sys.argv`, every flag included),
    with the verifier shown as typed and the interpreter as `python`; installed, it is
    `tasksat ...` or `python -m tasksat ...`, as invoked. Called as a
    library (tests, `main()` from Python), `sys.argv` is not ours, so fall back to
    reconstructing from the arguments. Shell-quoted either way.
    """
    import shlex
    argv = sys.argv
    prog = os.path.basename(argv[0]) if argv else ''
    if prog == 'tasknet_verifier.py':
        return shlex.join(['python', *argv])
    if prog in ('tasksat', 'tasksat.exe'):          # installed console script
        return shlex.join(['tasksat', *argv[1:]])
    if prog == '__main__.py':                       # python -m tasksat
        return shlex.join(['python', '-m', 'tasksat', *argv[1:]])
    parts = ['python', 'src/smt/tasknet_verifier.py', path]
    if mode != 'optimize':
        parts += ['--mode', mode]
    return shlex.join([*parts, *extra])


def save_console_output(run_dir, latest_dir):
    """Save captured console output to both timestamped and latest directories."""
    global _console_output
    if _console_output:
        output_text = _console_output.getvalue()
        with open(run_dir / 'console_output.txt', 'w') as f:
            f.write(output_text)
        with open(latest_dir / 'console_output.txt', 'w') as f:
            f.write(output_text)

def save_lint(run_dir, latest_dir, findings):
    """Write `lint.json` next to the run's other artifacts, if there is anything.

    Written even though lint has already printed to the console: the VS Code report reads
    artifacts, not stdout, and a finding reads best beside the schedule — or the
    UNSAT — it explains. Nothing is written when there are no findings, so the UI
    can treat a missing file as "clean".
    """
    import json
    if not findings:
        return
    for d in (run_dir, latest_dir):
        with open(d / "lint.json", 'w') as f:
            json.dump([x.to_dict() for x in findings], f, indent=2)


def save_failed_verification(path: str, mode: str, start_time: float, error_message: str, error_type: str = "error"):
    """Save metadata for failed verification attempts.

    Args:
        error_type: One of "syntax_error", "wellformedness_error", or "error" (default)
    """
    from pathlib import Path
    from datetime import datetime
    import json

    input_path = Path(path)
    run_dir, latest_dir = run_dirs(path)

    end_time = time.time()

    command = recorded_command(path, mode)

    # Save metadata with error status
    metadata = {
        "source_path": str(input_path.absolute()),
        "timestamp": datetime.now().isoformat(),
        "status": error_type,
        "error_message": error_message,
        "duration_sec": round(end_time - start_time, 3),
        "command": command,
        "mode": mode
    }

    with open(run_dir / "metadata.json", 'w') as f:
        json.dump(metadata, f, indent=2)
    with open(latest_dir / "metadata.json", 'w') as f:
        json.dump(metadata, f, indent=2)

    # Save console output
    save_console_output(run_dir, latest_dir)

    print(f"\n📄 Failed verification saved to: {run_dir}")
    print(f"📄 Latest at: {latest_dir}")

def write_transformed_tasknet(tn, output_path: str, input_path: str):
    """Write the transformed tasknet to a file for inspection."""
    from pathlib import Path
    from tasknet_printer import print_tasknet_to_file

    # If no output path specified, use <root>/.tasksat/transformed/ (same root as
    # the schedules; see output_root()).
    if output_path is None:
        out = transformed_path(input_path, output_root(input_path))
        out.parent.mkdir(parents=True, exist_ok=True)
        output_path = str(out)

    # Determine format based on file extension
    path = Path(output_path)

    if path.suffix == '.tn':
        # Write as TaskSAT .tn syntax
        print_tasknet_to_file(tn, output_path)
        print(f"📄 Transformed tasknet written to: {output_path} (.tn format)\n")
    else:
        # Write as JSON (legacy format)
        import json

        def task_to_dict(t):
            """Convert Task to dict."""
            return {
                'id': t.id,
                'ident': t.ident,
                'kind': t.kind.value,
                'definition': t.definition,
                'priority': t.priority,
                'startrng': [t.startrng.low, t.startrng.high] if t.startrng else None,
                'endrng': [t.endrng.low, t.endrng.high] if t.endrng else None,
                'durrng': [t.durrng.low, t.durrng.high] if t.durrng else None,
                'dur': t.dur,
                'start': t.start,
                'after_instances': t.after_instances,
                'containedin_instances': t.containedin_instances,
                'after_definitions': t.after_definitions,
                'containedin_definitions': t.containedin_definitions,
            }

        output = {
            'tasknet_id': tn.id,
            'endTime': tn.endTime,
            'tasks': [task_to_dict(t) for t in tn.tasks],
        }

        with open(output_path, 'w') as f:
            json.dump(output, f, indent=2)

        print(f"📄 Transformed tasknet written to: {output_path} (JSON format)\n")

def render_structure_only(path: str, tn_pre_transform, start_time: float) -> None:
    """Render just the static structure diagram for `path` and record the run.

    Parse-only quick look (no transforms / well-formedness / solve). Writes
    `structure.png` (+ any per-panel fallbacks) into a fresh timestamped run dir
    and mirrors it into `latest/`, alongside a minimal `metadata.json` with
    status ``structure_only`` so the VS Code extension lists and can display the run.
    """
    from pathlib import Path
    from datetime import datetime
    import json

    input_path = Path(path)
    run_dir, latest_dir = run_dirs(path)

    created = []
    try:
        from tasknet_structure_viz import create_structure_visualization
        created = create_structure_visualization(tn_pre_transform, str(run_dir / "structure.png"))
        if created:
            import shutil
            for src_png in created:
                shutil.copy(src_png, str(latest_dir / Path(src_png).name))
            print(success(f"🗺️  Structure diagram saved to: {run_dir}"))
            print(info(f"📄 Latest at: {latest_dir}"))
        else:
            print(error("⚠️  Structure diagram skipped (Graphviz 'dot' not found)"))
    except ImportError:
        print(error("⚠️  Structure diagram skipped (tasknet_structure_viz unavailable)"))

    metadata = {
        "source_path": str(input_path.absolute()),
        "timestamp": datetime.now().isoformat(),
        "status": "structure_only",
        "duration_sec": round(time.time() - start_time, 3),
        "command": recorded_command(path, extra=['--structure-only']),
        "mode": "structure_only",
    }
    for d in (run_dir, latest_dir):
        with open(d / "metadata.json", 'w') as f:
            json.dump(metadata, f, indent=2)


def main(path: str, mode: str = 'optimize', transform_only: bool = False,
         structure_only: bool = False,
         realizability: bool = False, realizability_max_iters: int = 50,
         realizability_budget: float = 60.0,
         compositional: bool = False, compositional_max_iters: int = 50,
         compositional_budget: float = 60.0, unsat_core: bool = True,
         timeout: Optional[float] = None,
         property_timeout: Optional[float] = None,
         run_lint: bool = True, lint_only: bool = False):
    """Verify one `.tn` file, writing every artifact of the run to disk.

    The stages are: parse, transform (keeping a pre-transform copy for the
    structure visualization), check well-formedness, then encode and solve.
    A failure at any stage is reported and recorded rather than raised.

    Verification itself proceeds in phases: validity (does a schedule exist at
    all), the temporal properties together with the `final` block, and then the
    two opt-in checks. Results, plots and logs go to
    `.tasksat/schedules/<key>/<timestamp>/`.

    Args:
        path: The `.tn` file to verify.
        mode: `optimize` to solve for the best schedule under the declared
            objectives, `satisfy` for any valid one.
        transform_only: Write the transformed tasknet and stop, without
            verifying. Useful for inspecting auto-instantiation and session
            flattening.
        structure_only: Render the static structure diagram from the
            pre-transform AST and stop, without transforming, checking
            well-formedness, or solving. A fast (parse-only) way to eyeball the
            spec's task/taskdef/timeline structure; writes to the usual
            `.tasksat/schedules/<key>/latest/structure.png` so the VS Code extension
            picks it up.
        realizability: Run the realizability check — every initial state the
            spec admits must admit some schedule. See `tasknet_realizability`.
        realizability_max_iters: Iteration budget for that check's CEGIS loop.
        realizability_budget: Time budget in seconds for that check.
        compositional: Run the compositional inductive-invariant check, which
            verifies one session and concludes for any-length sequences. Also
            enabled by `invariant compositional { ... }` in the spec itself.
            See `tasknet_compositional`.
        compositional_max_iters: Iteration budget for that check.
        compositional_budget: Time budget in seconds for that check.
        unsat_core: When True (default), Phase 1 races the untracked solve
            against a tracked twin (see `TaskNetSMT._check_portfolio`), which
            supplies the conflicting-constraint core if the network is
            infeasible. Set False to solve on one core without the twin.
        timeout: Wall-clock limit in seconds for the Phase-1 validity solve.
            Applied as a Z3 per-solver `timeout`; if the solve exceeds it the
            run stops with status `timeout` (recorded in `metadata.json`) rather
            than a schedule or UNSAT. None or 0 means no limit.
        run_lint: Run the static lint pass (see `tasknet_lint`) after
            well-formedness and report its findings. On by default — a linter
            nobody invokes finds nothing, and it costs milliseconds. Never
            blocks the run: even a PROVEN finding leaves the solve to proceed.
            Set False (CLI `--no-lint`) to suppress the section entirely.
        lint_only: Run the lint pass and stop, without solving. The reason this
            exists separately: lint is O(AST) and answers on networks far too
            large to encode, where the solver gives no verdict at all.
    """
    print('\n\n\n\n\n\n\n' + header('*** NEW SCHEDULE***') + '\n')

    start_time = time.time()

    try:
        tn = parse_tasknet_file(path)
    except Exception as e:
        # Save parse error
        save_failed_verification(path, mode, start_time, f"Parse error: {str(e)}", error_type="syntax_error")
        print(error(f"❌ SYNTAX ERROR: {e}"))
        return

    # Keep a DEEP COPY of the pre-transform AST for the static structure
    # visualization: mutex/sequence survive only before desugaring, and
    # apply_transforms mutates task/timeline/formula objects in place (auto-
    # instances, __*_active timelines, desugared formulas), so a plain reference
    # would not preserve the original spec.
    import copy
    tn_pre_transform = copy.deepcopy(tn)

    # Structure-only: render the static diagram from the pre-transform AST and
    # stop — no transforms, no well-formedness, no solve. Parse-only, so it is
    # ~instant even on networks whose full solve would take minutes.
    if structure_only:
        render_structure_only(path, tn_pre_transform, start_time)
        return

    # Apply AST transformations (desugar derived constructs). The returned flag
    # signals a structural rewrite (auto-instantiation OR session flattening) —
    # it gates whether the transformed inspection file is written, not verification.
    try:
        tn, structural_rewrite_occurred = apply_transforms(tn)
    except Exception as e:
        import traceback
        error_details = f"Transform error: {str(e)}\n\n{traceback.format_exc()}"
        print(error(f"❌ TRANSFORM ERROR: {e}"))
        print(traceback.format_exc())  # Print to stdout (captured by TeeOutput)
        save_failed_verification(path, mode, start_time, error_details, error_type="error")
        return

    # Automatically write transformed tasknet if a structural rewrite occurred
    # (auto-instantiation or session flattening)
    if structural_rewrite_occurred:
        try:
            write_transformed_tasknet(tn, None, path)
        except Exception as e:
            import traceback
            error_details = f"Error writing transformed tasknet: {str(e)}\n\n{traceback.format_exc()}"
            print(error(f"❌ ERROR WRITING TRANSFORMED TASKNET: {e}"))
            print(traceback.format_exc())  # Print to stdout (captured by TeeOutput)
            save_failed_verification(path, mode, start_time, error_details, error_type="error")
            return

    # Exit early if only transforming
    if transform_only:
        if not structural_rewrite_occurred:
            print(info("No structural rewrite (auto-instantiation or session flattening) occurred. No transformed file written."))
        print(success("✓ Transformation complete. Exiting without verification."))
        return

    # Check well-formedness before solving
    if not check_wellformedness(tn):
        # Save wellformedness error
        save_failed_verification(path, mode, start_time, "Wellformedness check failed", error_type="wellformedness_error")
        print(error("\n❌ WELLFORMEDNESS CHECK FAILED"))
        return  # Errors already printed by checker

    # Lint. Separate from well-formedness on purpose: these are semantic findings,
    # and a PROVEN one still describes a network the user may legitimately want to
    # run (a timeline nothing writes may be set outside the plan). So it reports
    # and continues — unlike the check above, which aborts.
    lint_findings = []
    if run_lint or lint_only:
        from tasknet_lint import lint, report
        lint_findings = lint(tn)
        report(lint_findings, quiet_if_clean=not lint_only)
        if lint_only:
            print(success("✓ Lint complete. Exiting without verification."))
            return

    use_optimization = (mode == 'optimize')

    # When compositional mode is active, project to a single session instance
    # BEFORE encoding. Compositional verification checks ONE session (Θ(1)) and
    # discharges all N via the {P}S{P} proof — so we must never build the full
    # O(N) network encoding (that solve is discarded and can take minutes on
    # large N). Project, flatten (.children → subtask instances), then encode.
    compositional_active = (compositional
                            or getattr(tn_pre_transform, 'compositional', False))

    if compositional_active:
        from tasknet_compositional import project_single_session
        print(info("\n⚙️  Compositional mode: projecting to single session instance..."))
        # project_single_session enforces the compositional preconditions (a session
        # exists AND the chain is uniform S^N); a violation is a hard error here, so
        # we never emit a (potentially unsound) HOLDS for an out-of-domain network.
        try:
            tn_single, session_id = project_single_session(tn_pre_transform)
        except ValueError as e:
            print(error(f"❌ Compositional check cannot run: {e}"))
            save_failed_verification(path, mode, start_time,
                                     f"Compositional precondition failed: {e}",
                                     error_type="error")
            return
        print(info(f"    Verifying single instance '{session_id}' (compositional check will discharge all N)\n"))
        # Flatten the projected session: expand session .children into subtask
        # instances, or the encoder would treat the session as one atomic task.
        # apply_transforms mutates in place, so transform a COPY — tn_single must
        # stay the pre-flatten projected session for the structure diagram (line
        # ~707), which relies on the session structure (taskdefs + is-a edges).
        tn, _ = apply_transforms(copy.deepcopy(tn_single))

    # Snapshot the (possibly projected) transformed tasknet before encoding. SMT
    # encoding mutates task ranges (fills unconstrained start/end with MAX_INT and
    # drops taskdefs), so the temporal range visualization must use this
    # pre-encoding copy to show the real specification bounds.
    import copy
    tn_pre_encoding = copy.deepcopy(tn)

    # Phase 1 races an untracked solve against a tracked twin on a second core.
    # Neither form dominates: dropping the trackers finds models ~5x faster, but
    # keeping them refutes resource-contended networks up to ~7x faster (and the
    # gap grows with instance count). Which case a spec falls into is not
    # knowable up front, so both run and the first usable answer wins. With
    # unsat_core disabled there is nothing to race for, so only the fast form runs.
    try:
        timeout_ms = int(timeout * 1000) if timeout and timeout > 0 else None
        enc = TaskNetTL(tn, error_trace=True, use_optimization=use_optimization,
                        track=False, portfolio=unsat_core, timeout_ms=timeout_ms)
    except Exception as e:
        import traceback
        error_details = f"SMT encoding error: {str(e)}\n\n{traceback.format_exc()}"
        print(error(f"❌ SMT ENCODING ERROR: {e}"))
        print(traceback.format_exc())  # Print to stdout (captured by TeeOutput)
        save_failed_verification(path, mode, start_time, error_details, error_type="error")
        return

    # Phase 1: Validity check (EE - ∃∃)
    # On full network if standard mode, or single session if compositional
    if compositional_active:
        print(header("\n=== Phase 1: Validity Check (EE - ∃∃) on Single Session ==="))
    else:
        print(header("\n=== Phase 1: Validity Check (EE - ∃∃) ==="))

    validity_start = time.time()
    try:
        m, unsat_core_data = enc.solve(analyze_core=unsat_core)
    except SolverTimeout as e:
        elapsed = time.time() - validity_start
        msg = f"{e} (validity solve ran {elapsed:.2f}s)"
        print(warning(f"\n⏱️  TIMEOUT: {msg}"))
        print(f"Total time: {time.time() - start_time:.2f} seconds")
        save_failed_verification(path, mode, start_time, msg, error_type="timeout")
        return
    except Exception as e:
        import traceback
        error_details = f"Solver error: {str(e)}\n\n{traceback.format_exc()}"
        print(error(f"❌ SOLVER ERROR: {e}"))
        print(traceback.format_exc())  # Print to stdout (captured by TeeOutput)
        save_failed_verification(path, mode, start_time, error_details, error_type="error")
        return
    validity_end = time.time()

    if m is None:
            print(warning("\n⚠️  UNSAT: No valid schedule found!"))
            print(f"\n{bold('=== Timing ===')}")
            print(f"Validity checking: {validity_end - validity_start:.2f} seconds")
            print(f"Total time: {validity_end - start_time:.2f} seconds")

            # Save UNSAT result for the report
            from pathlib import Path
            from datetime import datetime
            import json

            input_path = Path(path)
            run_dir, latest_dir = run_dirs(path)

            command = recorded_command(path, mode)

            # Save metadata
            metadata = {
                "source_path": str(input_path.absolute()),
                "timestamp": datetime.now().isoformat(),
                "status": "unsat",
                "duration_sec": round(validity_end - start_time, 3),
                "validity_check_sec": round(validity_end - validity_start, 3),
                "command": command,
                "mode": mode
            }

            with open(run_dir / "metadata.json", 'w') as f:
                json.dump(metadata, f, indent=2)
            with open(latest_dir / "metadata.json", 'w') as f:
                json.dump(metadata, f, indent=2)

            # Save UNSAT core analysis if available
            if unsat_core_data:
                with open(run_dir / "unsat_core.json", 'w') as f:
                    json.dump(unsat_core_data, f, indent=2)
                with open(latest_dir / "unsat_core.json", 'w') as f:
                    json.dump(unsat_core_data, f, indent=2)
                print(dim(f"📄 UNSAT core analysis saved to: {run_dir}/unsat_core.json"))

            # Lint matters MOST here: a PROVEN finding is usually the reason for the
            # UNSAT, stated in the spec's own terms rather than as a core.
            save_lint(run_dir, latest_dir, lint_findings)

            # Save console output
            save_console_output(run_dir, latest_dir)

            print(dim(f"\n📄 UNSAT result saved to: {run_dir}"))
            print(dim(f"📄 Latest at: {latest_dir}"))
            return

    # Show the schedule. In compositional mode this is the FIRST session instance
    # only (the projected session we actually solved) — representative of the
    # repeating session, NOT a full N-instance schedule (we never solve that).
    if compositional_active:
        print(info(f"Schedule for the first session instance '{session_id}' "
                   "(representative — the same session repeats for all N; "
                   "the full N-instance schedule is not materialized):"))
    enc.pretty_print(m)

    # Phase 2: Property verification (AA - ∀∀)
    if compositional_active:
        print(header("\n=== Phase 2: Property Verification (AA - ∀∀) on Single Session ==="))
    else:
        print(header("\n=== Phase 2: Property Verification (AA - ∀∀) ==="))

    # Per-property Z3 timeout (ms). Default 10s; raise via --property-timeout for
    # heavy nonlinear ∀-schedule (AA) queries that would otherwise report UNKNOWN.
    property_timeout_ms = int(property_timeout * 1000) if property_timeout else 10000

    property_start = time.time()
    if hasattr(enc, 'check_temporal_properties'):
        # In compositional mode the properties hold on ONE session and thereby for
        # all N — tag them per_session. This is the single AA computation; the
        # compositional proof (Phase 3.5) reuses it rather than recomputing.
        property_results, violations = enc.check_temporal_properties(
            per_session=compositional_active,
            property_timeout_ms=property_timeout_ms)
    else:
        property_results, violations = [], []
    property_end = time.time()

    # Phase 3 (opt-in): Realizability check (AE - ∀∃)
    realizability_result = None
    if realizability:
        from tasknet_realizability import check_realizability
        print(header("\n=== Phase 3: Realizability Check (AE - ∀∃) ==="))
        realizability_result = check_realizability(
            tn, max_iters=realizability_max_iters, budget_sec=realizability_budget)

        if realizability_result['status'] == 'holds':
            print(success(f"  → HOLDS ✓ ({realizability_result['note']})"))
        elif realizability_result['status'] == 'violated':
            print(error("  → VIOLATED!"))
            print("  Initial state with no valid schedule:")
            for tl, val in (realizability_result['counterexample_initial_state'] or {}).items():
                print(f"    {tl} = {val}")
        else:
            print(warning(f"  → UNKNOWN ⚠ ({realizability_result['note']})"))

        # Ship it with the property results (console summary above; JSON below).
        # The (possibly large) unsat core is saved to its own file instead.
        property_results.append({
            k: v for k, v in realizability_result.items() if k != 'unsat_core'})

    # Phase 3.5 (opt-in): Compositional proof {P}S{P}
    # Fires when --compositional is passed OR the spec declares
    # `invariant compositional { ... }`. Uses the PRE-transform AST (session
    # children + invariant block intact).
    compositional_result = None
    if compositional_active:
        from tasknet_compositional import check_compositional
        print(header("\n=== Compositional Proof: {P}S{P} => forall N {P}S^N{P} ==="))
        # Reuse the AA / property results already computed in Phase 2 on the SAME
        # projected session (aa_result) so the compositional proof only adds the AE
        # (realizability-under-P) check — no duplicate property solving or output.
        aa_entry = next((r for r in property_results if r.get('name') == 'final'), None)
        aa_status = aa_entry['status'] if aa_entry else 'unknown'
        per_session_props = [r for r in property_results if r.get('name') != 'final']
        compositional_result = check_compositional(
            tn_pre_transform, apply_transforms,
            max_iters=compositional_max_iters, budget_sec=compositional_budget,
            aa_result=(aa_status, per_session_props),
            property_timeout_ms=property_timeout_ms)

        cr = compositional_result
        detail = (f"safety (every run keeps P)={cr.get('aa')}, "
                  f"realizability (some run keeps P)={cr.get('ae')}")
        if cr['status'] == 'holds':
            print(success(f"  → HOLDS ✓ ({detail})"))
            print(dim(f"    {cr['note']}"))
        elif cr['status'] == 'violated':
            print(error(f"  → VIOLATED! ({detail})"))
            print(f"    {cr['note']}")
            if cr.get('counterexample_initial_state'):
                print("  Initial state (satisfies P) with no P-preserving schedule:")
                for tl, val in cr['counterexample_initial_state'].items():
                    print(f"    {tl} = {val}")
        else:
            print(warning(f"  → UNKNOWN ⚠ ({cr['note']})"))

        # The per-session user-property results are ALREADY in property_results
        # (Phase 2 computed them on the projected session); do NOT re-append them
        # or they would appear twice in properties.json. Append only the
        # compositional entry (dropping the bulky unsat_core and the
        # per_session_properties list, which the caller already owns).
        property_results.append({
            k: v for k, v in compositional_result.items()
            if k not in ('unsat_core', 'per_session_properties')})

    end_time = time.time()

    print(f"\n{bold('=== Timing ===')}")

    # Define num_properties for use in success message
    num_properties = len(tn.properties) if hasattr(tn, 'properties') and tn.properties else 0

    if not compositional_active:
        print(f"Validity checking: {validity_end - validity_start:.2f} seconds")
        print(f"Property verification: {property_end - property_start:.2f} seconds")

        # Add average time per property if properties exist
        if num_properties > 0:
            avg_time_per_property = (property_end - property_start) / num_properties
            print(f"Average per property: {avg_time_per_property:.2f} seconds ({num_properties} properties)")

    print(f"Total time: {end_time - start_time:.2f} seconds")

    # Print success message if no violations (including realizability + compositional)
    compositional_violated = (compositional_result is not None
                              and compositional_result['status'] == 'violated')
    if not violations and not (realizability_result is not None
                               and realizability_result['status'] == 'violated') \
            and not compositional_violated:
        if compositional_active:
            # No schedule is exhibited in compositional mode — report the verdict.
            print(success("\n✓ Compositional check passed: {P}S{P} holds ⇒ property preserved for all N."))
        elif num_properties > 0:
            print(success("\n✓ All constraints and properties satisfied!"))
        else:
            print(success("\n✓ Valid schedule found!"))

    # Save results (metadata and properties) even when compositional skips full-network solve
    from pathlib import Path
    from datetime import datetime
    import json

    input_path = Path(path)
    tasknet_name = input_path.stem
    run_dir, latest_dir = run_dirs(path)

    # Save metadata (always, regardless of compositional mode)
    command = recorded_command(
        path, mode,
        (['--realizability'] if realizability else []) + (['--compositional'] if compositional else []))

    realizability_violated = (realizability_result is not None
                              and realizability_result['status'] == 'violated')
    status = "violated" if (violations or realizability_violated or compositional_violated) else "success"

    metadata = {
        "source_path": str(input_path.absolute()),
        "timestamp": datetime.now().isoformat(),
        "status": status,
        "duration_sec": round(end_time - start_time, 3),
        "command": command,
        "mode": mode,
        "num_violations": len(violations) if violations else 0
    }
    if timeout and timeout > 0:
        metadata["timeout_sec"] = timeout
    if not compositional_active:
        metadata["validity_check_sec"] = round(validity_end - validity_start, 3)
        metadata["property_check_sec"] = round(property_end - property_start, 3)
    if realizability_result is not None:
        metadata["realizability"] = realizability_result['status']
        metadata["realizability_check_sec"] = realizability_result['duration_sec']
    if compositional_result is not None:
        metadata["compositional"] = compositional_result['status']
        metadata["compositional_check_sec"] = compositional_result['duration_sec']

    for d in (run_dir, latest_dir):
        with open(d / "metadata.json", 'w') as f:
            json.dump(metadata, f, indent=2)

    save_lint(run_dir, latest_dir, lint_findings)

    # Save property verification results (always, even in compositional mode)
    if property_results:
        for d in (run_dir, latest_dir):
            with open(d / "properties.json", 'w') as f:
                json.dump(property_results, f, indent=2)
        print(f"📋 Property verification results saved to: {run_dir}/properties.json")

    # Save realizability unsat core (if exists)
    if realizability_result is not None and realizability_result.get('unsat_core'):
        for d in (run_dir, latest_dir):
            with open(d / "realizability_unsat_core.json", 'w') as f:
                json.dump(realizability_result['unsat_core'], f, indent=2)
        print(dim(f"📄 Realizability unsat core saved to: {run_dir}/realizability_unsat_core.json"))

    # Save compositional unsat core (if exists)
    if compositional_result is not None and compositional_result.get('unsat_core'):
        for d in (run_dir, latest_dir):
            with open(d / "compositional_unsat_core.json", 'w') as f:
                json.dump(compositional_result['unsat_core'], f, indent=2)
        print(dim(f"📄 Compositional unsat core saved to: {run_dir}/compositional_unsat_core.json"))

    # Save console output (always)
    save_console_output(run_dir, latest_dir)

    # Phase 4: Export schedule as JSON and generate visualizations. In
    # compositional mode these describe the FIRST session instance only (the
    # projected session solved above) — never a full N-instance schedule.
    schedule = enc.extract_schedule(m)
    evolution = enc.extract_timeline_evolution(m)

    # Save schedule as JSON
    json_path = run_dir / "schedule.json"
    with open(json_path, 'w') as f:
            json.dump(schedule, f, indent=2)
    with open(latest_dir / "schedule.json", 'w') as f:
            json.dump(schedule, f, indent=2)

    # Task colours (by family, as in the Gantt image) for the report's interactive
    # charts, so a task has the same colour in every chart.
    try:
            from tasknet_gantt import task_color_map
            colors = task_color_map(schedule, tn)
            for d in (run_dir, latest_dir):
                with open(d / "task_colors.json", 'w') as f:
                    json.dump(colors, f, indent=2)
    except ImportError:
            pass

    # Save timeline evolution as JSON
    evolution_json_path = run_dir / "timeline.json"
    with open(evolution_json_path, 'w') as f:
            json.dump(evolution, f, indent=2)
    with open(latest_dir / "timeline.json", 'w') as f:
            json.dump(evolution, f, indent=2)

    # Generate Gantt chart
    try:
            from tasknet_gantt import create_gantt_from_schedule
            gantt_path = run_dir / "gantt.png"
            create_gantt_from_schedule(schedule, str(gantt_path), f"Schedule: {tn.id}", tasknet=tn)
            # Copy to latest/ (a tasknet with no scheduled tasks yields no chart)
            import shutil
            if gantt_path.exists():
                shutil.copy(str(gantt_path), str(latest_dir / "gantt.png"))
                print(f"\n📊 Gantt chart saved to: {gantt_path}")
    except ImportError:
            print("⚠️  Gantt chart generation skipped (matplotlib not installed)")

    # Generate timeline evolution visualization
    try:
            from tasknet_timeline_viz import create_timeline_evolution_plot
            timeline_path = run_dir / "timeline.png"
            create_timeline_evolution_plot(schedule, evolution, str(timeline_path), f"Schedule: {tn.id}", tasknet=tn)
            # Copy to latest/ (skipped when no chart was produced)
            import shutil
            if timeline_path.exists():
                shutil.copy(str(timeline_path), str(latest_dir / "timeline.png"))
                print(f"📈 Timeline evolution saved to: {timeline_path}")
    except ImportError:
            print("⚠️  Timeline evolution chart skipped (matplotlib not installed)")

    # Generate static tasknet structure visualization (uses the pre-transform AST
    # so mutex/sequence edges are visible; rendered via Graphviz, not matplotlib).
    # Produces two images: <base>_relations.png and <base>_timelines.png.
    try:
            from tasknet_structure_viz import create_structure_visualization
            structure_base = run_dir / "structure.png"
            # In compositional mode diagram the projected single session, not the
            # full O(N) network (tn_single is the single-session pre-flatten AST).
            structure_ast = tn_single if compositional_active else tn_pre_transform
            created = create_structure_visualization(structure_ast, str(structure_base))
            if created:
                import shutil
                for src_png in created:
                    shutil.copy(src_png, str(latest_dir / Path(src_png).name))
                print(f"🗺️  Structure diagrams saved to: {run_dir}")
    except ImportError:
            print("⚠️  Structure diagram skipped (tasknet_structure_viz unavailable)")

    # Generate temporal range visualization (shows time constraints horizontally)
    try:
            from tasknet_temporal_viz import create_temporal_range_visualization
            temporal_path = run_dir / "temporal.png"
            temporal_created = create_temporal_range_visualization(tn_pre_encoding, str(temporal_path))
            if temporal_created:
                import shutil
                shutil.copy(str(temporal_path), str(latest_dir / "temporal.png"))
                print(f"📊 Temporal range visualization saved to: {run_dir}")
    except ImportError:
            print("⚠️  Temporal range visualization skipped (matplotlib not installed)")

    # Save console output
    save_console_output(run_dir, latest_dir)

    print(f"📄 Verification results saved to: {run_dir}")
    print(f"📄 Latest results at: {latest_dir}")

    # Generate error trace visualizations for violated properties
    if violations:
            print(f"\n🔴 Generating {len(violations)} error trace visualization(s)...")
            # Store errors under this verification run's directory
            errors_dir = run_dir / 'errors'
            errors_dir.mkdir(parents=True, exist_ok=True)

            # Also create errors dir in latest/
            latest_errors_dir = latest_dir / 'errors'
            latest_errors_dir.mkdir(parents=True, exist_ok=True)

            for violation in violations:
                prop_name = violation['property_name']
                model = violation['model']
                error_enc = violation['encoder']
                violation_zones = violation.get('violation_zones', [])

                # Find the property to get its formula (using proper pretty printer)
                prop_formula_str = None
                if hasattr(tn, 'properties') and tn.properties:
                    for prop in tn.properties:
                        if prop.name == prop_name:
                            from tasknet_printer import TaskNetPrinter
                            printer = TaskNetPrinter()
                            prop_formula_str = printer.print_tl_formula(prop.formula)
                            break

                # Extract error trace data
                error_schedule = error_enc.extract_schedule(model)
                error_evolution = error_enc.extract_timeline_evolution(model)

                # Save error schedule and timeline data (no tasknet name prefix needed)
                error_schedule_path = errors_dir / f"{prop_name}_schedule.json"
                error_timeline_path = errors_dir / f"{prop_name}_timeline.json"

                with open(error_schedule_path, 'w') as f:
                    json.dump(error_schedule, f, indent=2)
                with open(error_timeline_path, 'w') as f:
                    json.dump(error_evolution, f, indent=2)

                # Copy to latest/
                with open(latest_errors_dir / f"{prop_name}_schedule.json", 'w') as f:
                    json.dump(error_schedule, f, indent=2)
                with open(latest_errors_dir / f"{prop_name}_timeline.json", 'w') as f:
                    json.dump(error_evolution, f, indent=2)

                # Generate error trace visualization
                try:
                    from tasknet_timeline_viz import create_timeline_evolution_plot
                    error_viz_path = errors_dir / f"{prop_name}_timeline.png"

                    # Create title with property name and formula
                    if prop_formula_str:
                        title = f"Error Trace: {prop_name}\n{prop_formula_str}"
                    else:
                        title = f"Error Trace: {prop_name}"

                    create_timeline_evolution_plot(
                        error_schedule,
                        error_evolution,
                        str(error_viz_path),
                        title=title,
                        violation_zones=violation_zones,
                        tasknet=tn
                    )
                    # Copy to latest/
                    import shutil
                    shutil.copy(str(error_viz_path), str(latest_errors_dir / f"{prop_name}_timeline.png"))

                    print(f"  📉 Error trace for '{prop_name}' saved to: {error_viz_path}")
                    if violation_zones:
                        print(f"      Violation detected at zones: {violation_zones}")
                except ImportError:
                    print(f"  ⚠️  Error trace visualization skipped (matplotlib not installed)")

def cli(argv=None):
    """Command-line entry point (`tasksat`, `python -m tasksat`, or this script).

    `argv` defaults to `sys.argv[1:]`.
    """
    global _OUTPUT_ROOT, _console_output
    parser = argparse.ArgumentParser(description='TaskNet Scheduler and Verifier')
    parser.add_argument('tasknet_file', help='Path to .tn file')
    parser.add_argument('--mode', choices=['optimize', 'satisfy'], default='optimize',
                        help='Mode for main schedule generation: optimize (use Optimize solver for best schedule) or satisfy (use Solver for any valid schedule). Property verification always uses Solver for faster counterexample finding.')
    parser.add_argument('--transform-only', action='store_true',
                        help='Only write transformed tasknet (if auto-instantiation occurs) and exit without verification')
    parser.add_argument('--structure-only', action='store_true',
                        help='Only render the static structure diagram (parse-only, no solve) and exit. Fast way to eyeball task/taskdef/timeline structure; writes to .tasksat/schedules/<key>/latest/structure.png.')
    parser.add_argument('--realizability', action='store_true',
                        help='After finding a valid schedule, also check that EVERY initial state admitted by the spec has some valid schedule (forall init exists schedule)')
    parser.add_argument('--realizability-max-iters', type=int, default=50,
                        help='Maximum CEGIS iterations for the realizability check (default: 50)')
    parser.add_argument('--realizability-budget', type=float, default=60.0,
                        help='Wall-clock budget in seconds for the realizability check (default: 60)')
    parser.add_argument('--compositional', action='store_true',
                        help='Check the inductive-invariant sequencing property {P}S{P} => forall N {P}S^N{P}: project one session and verify AA safety + AE realizability-under-P for the invariant P (also triggered by `invariant compositional {...}` in the spec)')
    parser.add_argument('--compositional-max-iters', type=int, default=50,
                        help='Maximum CEGIS iterations for the compositional AE check (default: 50)')
    parser.add_argument('--compositional-budget', type=float, default=60.0,
                        help='Wall-clock budget in seconds for the compositional AE check (default: 60)')
    parser.add_argument('--no-unsat-core', action='store_true',
                        help='Solve Phase 1 with the plain (unlabelled) solver only, on one core. Halves CPU and memory use, but gives up the conflicting-constraint core, and is faster only on networks where the plain solver is the fast one. The labelled solver can be much faster at refuting resource-contended networks, and on networks with a single feasible task order.')
    parser.add_argument('--timeout', type=float, default=None,
                        help='Wall-clock limit in seconds for the Phase-1 validity solve. If exceeded, the run stops with status "timeout" instead of a schedule or UNSAT. 0 or omitted means no limit.')
    parser.add_argument('--no-lint', action='store_true',
                        help='Suppress the static lint pass, which otherwise runs after well-formedness on every verification. Findings are split into PROVEN (unschedulable, established from the AST alone, no false positives) and ADVISORY (one taskdef at a time, may be deliberate). Lint never blocks a run, so this only removes the report.')
    parser.add_argument('--lint-only', action='store_true',
                        help='Run the static lint pass and exit without solving. Runs in milliseconds on networks far too large for the solver to decide.')
    parser.add_argument('--property-timeout', type=float, default=None,
                        help='Per-property Z3 timeout in seconds for the temporal-property / final-block (AA safety) checks. Default 10s. Raise it for heavy nonlinear ∀-schedule queries (e.g. many rate-timeline tasks) that would otherwise report UNKNOWN.')
    parser.add_argument('--open', action='store_true',
                        help='Open the report (report.html) in the web browser when the run finishes.')
    parser.add_argument('--no-html', action='store_true',
                        help='Do not write report.html (the interactive report page) for this run.')
    parser.add_argument('--output-dir', default=None, metavar='DIR',
                        help='Write results to DIR/.tasksat/ (default: $TASKSAT_OUTPUT_DIR, else the '
                             'project root above the .tn file — nearest folder with tasksat.toml, '
                             '.git or pyproject.toml — else the .tn file\'s folder). '
                             'Independent of the current directory.')
    args = parser.parse_args(argv)
    _OUTPUT_ROOT = args.output_dir

    # Capture console output
    _console_output = TeeOutput()
    old_stdout = sys.stdout
    sys.stdout = _console_output

    try:
        main(args.tasknet_file, args.mode, args.transform_only,
             structure_only=args.structure_only,
             realizability=args.realizability,
             realizability_max_iters=args.realizability_max_iters,
             realizability_budget=args.realizability_budget,
             compositional=args.compositional,
             compositional_max_iters=args.compositional_max_iters,
             compositional_budget=args.compositional_budget,
             unsat_core=not args.no_unsat_core,
             timeout=args.timeout,
             property_timeout=args.property_timeout,
             run_lint=not args.no_lint, lint_only=args.lint_only)
    finally:
        sys.stdout = old_stdout
    if not args.no_html:
        write_html_report(open_browser=args.open)


if __name__ == "__main__":
    cli()
