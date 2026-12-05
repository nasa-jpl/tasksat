# Read the report

The report opens beside the editor and refreshes after every run.

- **Verification checks** — one row per check, with its logical form:
  ∃∃ validity (a schedule exists), ∀∀ properties (hold in every schedule),
  ∀∃ realizability, and the compositional proof.
- **Lint** — findings from static analysis. *Advisory* may be deliberate; lint never
  blocks a run.
- **UNSAT** — when no schedule exists: the conflict analysis and the UNSAT core.
- **Schedule** — interactive Gantt chart (hover, Ctrl+scroll to zoom) and the task table.
- **Timeline evolution** — three views:
  - *Grid*: one chart per timeline.
  - *Stacked with tasks*: the schedule on top, all timelines below, one time axis.
  - *One timeline*: the schedule and a timeline you pick.

  Ctrl+scroll (or pinch) zooms, drag pans, hover lines up an instant.
- **Property violations** — a counterexample schedule next to the valid one.
- **Run** picker — earlier runs of the same model.
