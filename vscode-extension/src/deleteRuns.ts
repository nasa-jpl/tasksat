// Delete verification results (one run, one model's runs, or all reports).
// Only artifacts under <workspace>/.tasksat/schedules/ are touched — never a .tn
// source. Files go to the OS trash (recoverable), after a modal confirmation.

import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { listModelKeys, listRuns, runDir, schedulesRoot } from './artifacts';
import { modelKey, modelName } from './modelsTree';
import { cwdFor } from './verifier';

async function trash(p: string): Promise<void> {
  await vscode.workspace.fs.delete(vscode.Uri.file(p), { recursive: true, useTrash: true });
}

async function confirm(message: string, detail: string, action: string): Promise<boolean> {
  const pick = await vscode.window.showWarningMessage(message, { modal: true, detail }, action);
  return pick === action;
}

/**
 * Delete one timestamped run. `latest/` is a copy of the newest run, so when the
 * newest is deleted, `latest/` is rebuilt from the next newest (or removed with the
 * model's folder when no run is left).
 */
export async function deleteRun(model: vscode.Uri, run: string): Promise<boolean> {
  const cwd = cwdFor(model);
  const name = modelName(model);
  const key = modelKey(model);
  if (!await confirm(`Delete run ${run} of ${name}?`,
    'Its results are moved to the Trash. The .tn source is not touched.', 'Delete')) return false;

  const wasNewest = listRuns(cwd, key)[0] === run;
  await trash(runDir(cwd, key, run));
  const left = listRuns(cwd, key);
  if (!left.length) {
    await trash(path.join(schedulesRoot(cwd), key));
  } else if (wasNewest) {
    const latest = runDir(cwd, key);
    if (fs.existsSync(latest)) fs.rmSync(latest, { recursive: true, force: true }); // a copy, not user data
    fs.cpSync(runDir(cwd, key, left[0]), latest, { recursive: true });
  }
  return true;
}

/** Delete every run of one model. */
export async function deleteModelRuns(model: vscode.Uri): Promise<boolean> {
  const cwd = cwdFor(model);
  const name = modelName(model);
  const key = modelKey(model);
  const dir = path.join(schedulesRoot(cwd), key);
  if (!fs.existsSync(dir)) {
    void vscode.window.showInformationMessage(`${name} has no verification results.`);
    return false;
  }
  const n = listRuns(cwd, key).length;
  if (!await confirm(`Delete all ${n} run${n === 1 ? '' : 's'} of ${name}?`,
    'Its results are moved to the Trash. The .tn source is not touched.', 'Delete All Runs')) return false;
  await trash(dir);
  return true;
}

/** Delete every verification result in every workspace folder. */
export async function deleteAllReports(): Promise<boolean> {
  const roots = (vscode.workspace.workspaceFolders ?? [])
    .map(f => schedulesRoot(f.uri.fsPath))
    .filter(d => fs.existsSync(d));
  const models = (vscode.workspace.workspaceFolders ?? []).flatMap(f => listModelKeys(f.uri.fsPath));
  if (!models.length) {
    void vscode.window.showInformationMessage('There are no verification results to delete.');
    return false;
  }
  if (!await confirm(`Delete the verification results of all ${models.length} models?`,
    `Moves ${roots.map(r => vscode.workspace.asRelativePath(r, true)).join(', ')} to the Trash. ` +
    'No .tn source is touched.', 'Delete All Reports')) return false;
  for (const d of roots) await trash(d);
  return true;
}
