# Verify

With a `.tn` file open, click **▶** in the editor title bar, or **Verify** in the line
above `tasknet …`. The file is saved first.

- **Verify** — find an optimal schedule and check every property (`optimize` mode).
- **Options…** — pick extra checks for one run:
  - *Satisfy mode* — any valid schedule (faster than optimize).
  - *Realizability* — every allowed initial state admits a schedule (∀∃).
  - *Compositional* — one session preserving invariant `P` ⇒ any-length sequence does.
  - *Timeouts* — bound the validity solve and each property check.
- **Lint Only** / **Show Structure** / **Show Transformed TaskNet** — in the `⋯` menu.

A notification shows progress (with Cancel). The verifier's live output is in
**Output › TaskSAT**.
