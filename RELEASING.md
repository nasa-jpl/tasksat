# Releasing TaskSAT

How changes reach users. Two kinds of users:

- **VS Code extension users** install TaskSAT from the VS Code Marketplace and get new
  versions automatically.
- **Command-line users** install the Python package from a GitHub release
  (`pip install`), or from the repository.

## Day to day: pushing to GitHub

Pushing to `main` publishes **nothing** to users. It updates:

- the repository;
- the documentation website (https://nasa-jpl.github.io/tasksat/), if anything under
  `website/`, `src/smt/` or `doc/api/` changed. It is rebuilt automatically within a few
  minutes.

So you can commit and push unfinished work freely.

## Releasing a new version

A release is triggered by pushing a **version tag** such as `v0.1.2`.

### The easy way

Tell Claude Code: **"release 0.1.2"** (with the new number). It does the steps below and
reports when the new version is live.

### By hand

1. **Pick the new version number.** It must be higher than the current one: the
   Marketplace rejects a number it has already seen. Usual convention: `0.1.1 → 0.1.2`
   for fixes and small changes, `0.1.x → 0.2.0` for new features.

2. **Set it in both files** (keep them equal):
   - `pyproject.toml`: `version = "0.1.2"`
   - `vscode-extension/package.json`: `"version": "0.1.2",`

   Then update the lock file:
   ```bash
   cd vscode-extension && npm install --package-lock-only && cd ..
   ```

3. **Add an entry at the top of `vscode-extension/CHANGELOG.md`** describing what
   changed. Users see it on the Marketplace page.

4. **Commit, tag and push:**
   ```bash
   git commit -am "Release 0.1.2"
   git push
   git tag -a v0.1.2 -m "TaskSAT 0.1.2"
   git push origin v0.1.2
   ```

### What happens next (automatic, about 10 minutes)

The tag starts the **Release** workflow (`.github/workflows/release.yml`) on GitHub:

1. builds the Python package and test-runs it on a clean machine;
2. builds the extension (`.vsix`), with the verifier inside;
3. creates a GitHub release with both: https://github.com/nasa-jpl/tasksat/releases;
4. publishes the `.vsix` to the VS Code Marketplace.

The Marketplace then scans the new version before listing it. This takes a few minutes,
and the publisher management page may say "Verifying" for a while longer. After that,
users' VS Code updates the extension by itself, usually within a few hours.

### Checking that it worked

- The workflow: https://github.com/nasa-jpl/tasksat/actions (the *Release* run should be
  green).
- The release: https://github.com/nasa-jpl/tasksat/releases/latest shows the new version.
- The Marketplace: https://marketplace.visualstudio.com/items?itemName=havelund.tasksat
  shows the new version (after the scan).

### If something fails

- **A step before the release fails** (build or test): nothing was published. Fix the
  problem, then move the tag to the fixed commit and push it again:
  ```bash
  git tag -d v0.1.2 && git push origin :refs/tags/v0.1.2
  git tag -a v0.1.2 -m "TaskSAT 0.1.2" && git push origin v0.1.2
  ```
- **Only the Marketplace step fails:** the GitHub release exists. Download its `.vsix`,
  then upload it by hand: https://marketplace.visualstudio.com/manage/publishers/havelund
  › TaskSAT › `⋯` › **Update**.
- **A released version is broken:** a version cannot be republished. Release a fixed
  version with the next number.

## One-time setup (already done, for reference)

- **Marketplace publisher:** `havelund`, owned by your Microsoft account. Manage it at
  https://marketplace.visualstudio.com/manage/publishers/havelund. The extension's ID is
  `havelund.tasksat`.
- **Trusted Publishing policy** on that publisher page: it lets the GitHub workflow
  publish without a password or token. It names repository owner `nasa-jpl`, repository
  `tasksat`, workflow `release.yml`, no environment. **Do not rename
  `.github/workflows/release.yml`**, or the Marketplace will refuse the workflow; if you
  must, edit the policy to match.
- **Not published:** PyPI (so `pip install tasksat` does not work; the docs use the
  GitHub address instead) and Open VSX (the extension store used by VSCodium and Cursor).
  Either can be added later.
