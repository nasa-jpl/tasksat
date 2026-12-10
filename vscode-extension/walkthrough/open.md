# Open a TaskNet model

TaskNet models are `.tn` files, in any folder. Open one and click **▶** in the editor
title bar. Every `.tn` file in the workspace is also listed in the **TaskSAT** sidebar
(the Gantt-chart icon in the activity bar), grouped by folder.

**Nothing to install.** The TaskSAT verifier ships inside the extension. The first
time you verify, the extension sets it up in a private environment of its own — a
one-time step of about a minute (it downloads the Z3 solver), shown as a notification.
All it needs is Python 3.9 or newer on the computer, which macOS and most Linux systems
already have; if there is none, it says so and links to python.org.

VS Code may ask whether you trust the folder's authors: answer **Yes** to verify (TaskSAT
runs a program). In an untrusted folder, files are still coloured and reports can be read.

**Inside the TaskSAT repository** the extension uses the repository's own verifier
(`src/smt/`) and its `.venv`. A good first model there is
`tests/tasknet_files/examples/rover2.tn` — the rover from the tutorial.
