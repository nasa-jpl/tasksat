---
sidebar_position: 1
sidebar_label: "Getting Started with TaskSAT"
slug: /getting-started
---

# Getting Started with TaskSAT

This guide will get you up and running with TaskSAT in a few minutes.

## Installation

### In VS Code (recommended)

1. In VS Code, open the Extensions view (⇧⌘X on macOS, Ctrl+Shift+X elsewhere).
2. Search for **TaskSAT** and click **Install**
   ([Marketplace page](https://marketplace.visualstudio.com/items?itemName=havelund.tasksat)).
3. Open a `.tn` file and click ▶.

There is nothing else to install. The verifier ships inside the extension and sets
itself up on the first ▶ (one time, about a minute: it downloads the Z3 solver). It
needs Python 3.9 or newer on the computer, which macOS and most Linux systems already
have; if there is none, the extension says so and links to python.org. See
[Use TaskSAT in VS Code](#use-tasksat-in-vs-code) below.

**Updating.** VS Code updates the extension automatically. The first ▶ after an
update sets up the verifier again (about a minute).

**Without the Marketplace** (for example in VSCodium): download
`tasksat-<version>.vsix` from the [latest GitHub release](https://github.com/nasa-jpl/tasksat/releases/latest) and
install it with Extensions view › `⋯` › *Install from VSIX…*.

Optional: [Graphviz](https://graphviz.org/) (`brew install graphviz` on macOS,
`apt install graphviz` on Debian/Ubuntu) for the structure diagrams. Without it they
are skipped; everything else works.

### On the command line

```bash
python3 -m pip install "git+https://github.com/nasa-jpl/tasksat"
```

This gives a `tasksat` command that works in any folder: `tasksat model.tn`. Results
go where the VS Code extension also finds them.

**The report in a browser.** Every run also writes `report.html`: the same report as in
VS Code, with the interactive schedule and timeline charts, as one file that opens in
any web browser (no VS Code, no internet). The run prints where it is:

```
🌐 Report (open in a browser): file:///…/.tasksat/schedules/model.tn/latest/report.html
```

`tasksat model.tn --open` opens it in the browser when the run finishes. The file is
self-contained, so you can also mail it to someone or keep it with your results.

### Clone the repository (to develop TaskSAT, or run its examples and tests)

```bash
git clone https://github.com/nasa-jpl/tasksat.git
cd tasksat
python3 -m venv .venv
source .venv/bin/activate  # On Windows: .venv\Scripts\activate
pip install -r requirements.txt
```

In the repository the verifier is run as `python src/smt/tasknet_verifier.py model.tn`
— the same program as `tasksat model.tn`, with the same options. (`pip install -e .`
inside the clone also gives the `tasksat` command.)

## Verify installation:

We shall now verify the installation. The file 
[tests/tasknet_files/examples/rover1.tn](https://github.com/nasa-jpl/tasksat/blob/main/tests/tasknet_files/examples/rover1.tn)
contains the following tasknet:

```tasknet
tasknet Rover1 {
  end = 100;

  timelines {
    battery : rate [10.0, 100.0] bounds [0.0, 100.0] = 10.0;
    location : state(home, target) = home;
  }

  task charge {
    duration_range [30,40];

    pre {
      location = home;
      battery in [0.0, 60.0];
    }

    impacts {
      maint {
        battery +~ 2.0;  // Cumulative: adds 2.0 to current rate during charging
      }
    }
  }  

  task drive {
    duration_range [30,40];

    pre {
      battery in [90.0, 100.0]; 
    }

    impacts {
      maint {
        battery -~ 1.5;  // Cumulative: subtracts 1.5 from current rate during driving
      }
      post {
        location = target;
      }
    }
  }

  properties {
    prop target_reached: eventually location = target;
  }
}
```

It specifies a tasknet of a rover that is supposed to drive to a target, but the battery needs to be charged first.It defines 
two timelines (global variables that tasks can update) and two tasks.
The `battery` time line is bound to be within 0 to 100 (its type) but a constraint is that it stays within 10 to 100 in a schedule. Its initial value is 10. The `location` timeline is an enumerated type representing the rover's location. 

The `charge` task is requested to last between 30 and 40 time units.
A pre condition for its execution is that its `location` is at `home`, and the `battery` must be no greater than 60. The impact of the task is to increase the `battery` charge with 2.0 for each time unit it executes.

The `drive` task similarly has a pre-condition. It has two impacts. During its execution it drains the `battery` with 1.5 per time unit, and at the end it sets the `location` to `target`.

Finally a linear temporal logic property states what we expect any schedule of this tasknet to satisy, namely that the target is reached.
This is a property we want to verify.

Save it as `rover1.tn`, open it in VS Code and click ▶. Or, with the command line installed, run:

```bash
tasksat rover1.tn
```

(In the repository: `python src/smt/tasknet_verifier.py tests/tasknet_files/examples/rover1.tn`.)

In VS Code the report opens beside the file. On the command line, if you see a schedule output like the one below, you're ready to go!

```
*** NEW SCHEDULE***


=== Phase 1: Validity Check (EE - ∃∃) ===
Schedule for TaskNet `Rover1`:
  charge        : start =    4, end =   44
  drive         : start =   69, end =   99

Zone boundaries (z_i):
  z_ 0 = 0
  z_ 1 = 4
  z_ 2 = 44
  z_ 3 = 69
  z_ 4 = 99
  z_ 5 = 100

Values in each zone:

  -- zone 0: (0, 4] --
    active tasks : (none)
    battery        = 10 -> 10 (rate: 0)
    location       = home

  -- zone 1: (4, 44] --
    active tasks : charge
    battery        = 10 -> 90 (rate: 2)
    location       = home

  -- zone 2: (44, 69] --
    active tasks : (none)
    battery        = 90 -> 90 (rate: 0)
    location       = home

  -- zone 3: (69, 99] --
    active tasks : drive
    battery        = 90 -> 45 (rate: -1.5)
    location       = home

  -- zone 4: (99, 100] --
    active tasks : (none)
    battery        = 45 -> 45 (rate: 0)
    location       = target

=== Phase 2: Property Verification (AA - ∀∀) ===


Checking 1 temporal properties:
[1/1] Checking property 'target_reached'...
  → HOLDS ✓

Summary: 1 hold, 0 violated, 0 unknown
```

It shows

- When each task runs (start/end times)
- What time zones it considers
- How resources change over time (battery level, location)
- Whether temporal properties are satisfied (✓ or ✗)

Specifically it shows that

- The rover charged for 40 time units: battery: 10 → 90
- The rover drove for 30 time units: battery: 90 → 45
- The temporal property is satisfied: ✓

The exact schedule may differ between versions of TaskSAT and Z3; any schedule satisfying the constraints is a correct answer.

## Use TaskSAT in VS Code

![TaskSAT in VS Code: a TaskNet model beside its verification report](/img/vscode-window.png)

TaskSAT's user interface is a VS Code extension. It runs the same verifier as the
command line and shows the results inside the editor:

- **Verify** from the ▶ button in the editor title bar, the *Verify* link above the
  `tasknet` line, the right-click menu, or the TaskSAT sidebar. *Verify with Options…*
  adds satisfy mode, realizability, compositional, timeouts and no UNSAT core.
- **Errors in the editor**: syntax errors, well-formedness errors and lint findings
  appear in the Problems panel and as squiggles.
- **Report panel**: the verification checks, UNSAT core analysis, an interactive Gantt chart,
  interactive timeline charts (a grid, stacked with the schedule, or one timeline
  against the schedule), counterexamples side by side with the valid schedule,
  structure diagrams and console output.
- **Sidebar**: every `.tn` file in the workspace with its latest verdict and run
  history; right-click to delete runs (they go to the Trash).
- **Terminal**: *Show command* / *Copy command* in the report give the exact command
  of each run, which you can also *Run in terminal*. Runs started from the terminal appear in VS Code too.

**Install.** See [In VS Code](#in-vs-code-recommended) above: install *TaskSAT* from the
Extensions view, open a `.tn` file, click ▶. VS Code may ask whether you trust the folder: answer *Yes*
to verify. With the TaskSAT repository open, the extension uses the repository's own
verifier in `src/smt/` and its `.venv/` instead of its built-in one. To build the
`.vsix` yourself from the repository (needs [Node.js](https://nodejs.org) 20 or later):
`cd vscode-extension && npm install && npm run package`.

The TaskSAT icon in the activity bar opens the sidebar, and *Help › Get Started ›
Get started with TaskSAT* walks through the rest.

**Tip:** Verify a few models from the terminal first; they show up in the sidebar.
In the repository, for example:
```bash
python src/smt/tasknet_verifier.py tests/tasknet_files/examples/rover2.tn
python src/smt/tasknet_verifier.py tests/tasknet_files/valid/tasknet67_two_missions.tn
```

### Working with an AI assistant

Because TaskSAT runs inside VS Code, you can use an AI coding assistant there, such as
Claude Code or GitHub Copilot, to write and analyse tasknets with you. The assistant
sees what you see: the `.tn` source, the verifier's command line, and the results it
writes as JSON under `.tasksat/schedules/` (`metadata.json`, `properties.json`,
`schedule.json`, `unsat_core.json`, `lint.json`). So it can run the verifier, read the
verdict and change the model, in a loop. Things to ask it:

- **Create a model** from a description: *"Write a tasknet for a rover that drives,
  charges and collects a sample, where charging needs the arm to be idle."*
- **Explain a result**: *"Why is this UNSAT? Read the UNSAT core and tell me which
  constraints conflict."* or *"Explain the counterexample for `battery_safe`."*
- **Fix or extend a model**: *"Make `collect` optional and re-verify."*, *"Add a
  property that the battery never drops below 20."*
- **Restructure a model**: *"Turn the repeated drive/charge pairs into a session with
  an `invariant compositional` block, so it checks for any number of repetitions."*

In the TaskSAT repository, `CLAUDE.md` describes the language, the verifier and its
output files, and Claude Code reads it automatically. With another assistant, point
it at the [Language Manual](../reference/manual.md) and the
[Grammar](../reference/grammar.md).

Two cautions:

- **The verifier is the authority, not the assistant.** Re-verify every model the
  assistant writes, and check that a change keeps the model's meaning. A model can be
  made to pass by deleting the constraint that failed.
- **Your models are sent to the assistant's provider.** Follow your organisation's
  rules for what may be shared.

### A guided tour of the report

The report panel opens beside the editor when a verification finishes, and
refreshes on every run. The screenshots use `rover2` (all checks pass),
`tasknet34_property_violation` (a property fails) and `tasknet1_overlap` (no
schedule exists). The panel follows your VS Code colour theme.

#### 1. Verdict and verification checks

![rover2 report: header, verification checks and schedule](/img/vscode-report-top.png)

The header shows the verdict, the run (pick an earlier one from **Run**), the mode
and the time spent per phase. **Verify** and **Options…** re-run the model; **?**
explains the report; **Open source** jumps to the `.tn` file. **Show command** reveals the exact terminal command of the run (with
**Run in terminal**), and **Copy command** copies it.

The **Verification checks** table lists every check that applies, with its logical
form (∃ = exists, ∀ = for all, over the initial state and then the schedule):
**Validity** (∃∃, a schedule exists), **Properties** (∀∀, with each temporal property
on its own row), and the opt-in **Realizability** (∀∃) and **Compositional proof**,
shown as *Not run* with the option that enables them. Below it, the **Schedule** card
shows the schedule as an interactive Gantt chart: hover a bar for its start, end and
duration, **Ctrl+scroll** or pinch to zoom, drag to pan. *Schedule table* (collapsed)
lists every task's times, and **Open image** opens the same chart as a PNG, for papers
and slides. A task has the same colour in every chart and diagram: instances of a
taskdef share one, and so do the subtasks of a session instance.

#### 2. Timelines against the schedule

![Stacked view: the tasks on top, every timeline below on the same time axis](/img/vscode-stacked.png)

**Timeline evolution** shows how each timeline changes over time, in three views
(buttons at the top right):

- **Stacked with tasks** (above) — the task bars on top and every timeline below on
  one shared time axis, so you can see which task causes which change.
- **One timeline** — pick a single timeline and see it against the schedule:

  ![One timeline view: battery against the task schedule](/img/vscode-single.png)

- **Grid** — every timeline in its own small chart, for an overview:

  ![Grid view: one chart per timeline](/img/vscode-grid.png)

The charts are interactive: hover to read values (in the stacked and single views a
cursor lines up the same instant in every chart), **Ctrl+scroll** or pinch to zoom,
drag to pan. The charts zoom and pan together.

#### 3. A violated property

![A violated property with its counterexample next to the valid schedule](/img/vscode-violation.png)

When a property fails, its row in the checks table turns red and gets an **Error
trace** button. The **Property violations** card shows the counterexample: a schedule
that satisfies every constraint but breaks the property, with its timeline (red zones
mark where the property is false) and, side by side, the counterexample schedule and
the valid one. The counterexample's timelines can be opened in the same three views.

#### 4. No schedule (UNSAT)

![UNSAT report: the conflict explained, with the constraints involved](/img/vscode-unsat.png)

When no schedule exists, the report explains why: the kind of conflict (here two
tasks claiming the same atomic resource at overlapping times), the tasks and timeline
involved, suggestions, and — collapsed — the conflicting constraint labels and the raw
Z3 formulas. The Problems panel also lists the UNSAT, along with any lint findings that
may explain it.

