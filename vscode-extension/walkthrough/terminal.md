# Run it from the terminal

Everything the extension does is one command:

```bash
python src/smt/tasknet_verifier.py model.tn [--mode satisfy] [--realizability] ...
```

The report header has **Show command** (the exact command of the run, with
**Run in terminal** beside it) and **Copy command**. Copy puts it on the
clipboard; Run in terminal types it into a terminal (press Enter to run, or edit
the flags first). Results land in `.tasksat/schedules/<path of the .tn>/`, where the extension
picks them up — so runs started from the terminal appear in the report too.
