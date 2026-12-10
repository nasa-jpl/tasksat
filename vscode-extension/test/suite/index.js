// Runs inside the Extension Development Host. Plain node:assert, no mocha —
// each check logs PASS/FAIL and the run fails if any check failed.
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vscode = require('vscode');

const ws = process.env.TASKSAT_TEST_WS;
const uri = n => vscode.Uri.file(path.join(ws, n));
const latest = n => path.join(ws, '.tasksat', 'schedules', n.endsWith('.tn') ? n : n + '.tn', 'latest');
const meta = n => JSON.parse(fs.readFileSync(path.join(latest(n), 'metadata.json'), 'utf8'));
const extApi = () => require(path.join(vscode.extensions.all.find(e => e.packageJSON.name === 'tasksat').extensionPath, 'dist', 'extension.js'))._test;
const diags = n => vscode.languages.getDiagnostics(uri(n)).filter(d => d.source === 'tasksat');

async function open(n) {
  const doc = await vscode.workspace.openTextDocument(uri(n));
  await vscode.window.showTextDocument(doc);
  return doc;
}

/** Answer the modal confirmation (VS Code cannot click it in a test). */
async function withConfirm(fn, decline = false) {
  const orig = vscode.window.showWarningMessage;
  vscode.window.showWarningMessage = async (msg, opts, ...items) => (decline ? undefined : items[0]);
  try { return await fn(); } finally { vscode.window.showWarningMessage = orig; }
}

const checks = [
  ['language id is tasknet', async () => {
    const doc = await open('rover2.tn');
    assert.strictEqual(doc.languageId, 'tasknet');
  }],
  ['verify rover2 -> success, report artifacts present', async () => {
    await vscode.commands.executeCommand('tasksat.verify', uri('rover2.tn'));
    assert.strictEqual(meta('rover2').status, 'success');
    for (const f of ['schedule.json', 'timeline.json', 'properties.json', 'gantt.png']) {
      assert.ok(fs.existsSync(path.join(latest('rover2'), f)), f);
    }
    assert.deepStrictEqual(diags('rover2.tn').map(d => d.message), []);
  }],
  ['verify unsat1 -> unsat + diagnostic', async () => {
    await vscode.commands.executeCommand('tasksat.verify', uri('unsat1.tn'));
    assert.strictEqual(meta('unsat1').status, 'unsat');
    assert.ok(diags('unsat1.tn').some(d => d.code === 'unsat'), JSON.stringify(diags('unsat1.tn')));
  }],
  ['syntax error -> squiggle on line 4', async () => {
    await vscode.commands.executeCommand('tasksat.verify', uri('syntax.tn'));
    const d = diags('syntax.tn');
    assert.strictEqual(d.length, 1, JSON.stringify(d));
    assert.strictEqual(d[0].code, 'syntax');
    assert.strictEqual(d[0].range.start.line, 3);
    assert.strictEqual(d[0].severity, vscode.DiagnosticSeverity.Error);
  }],
  ['well-formedness error -> anchored on duplicate task', async () => {
    await vscode.commands.executeCommand('tasksat.verify', uri('wf.tn'));
    const d = diags('wf.tn');
    assert.ok(d.length >= 1, 'no diagnostics');
    assert.strictEqual(d[0].code, 'wellformedness');
    assert.match(d[0].message, /Duplicate task ID: 'T1'/);
    const doc = await vscode.workspace.openTextDocument(uri('wf.tn'));
    assert.match(doc.lineAt(d[0].range.start.line).text, /T1/);
  }],
  ['lint only -> two advisory warnings with rule codes', async () => {
    await vscode.commands.executeCommand('tasksat.lint', uri('lintme.tn'));
    const d = diags('lintme.tn');
    const codes = d.map(x => x.code).sort();
    assert.deepStrictEqual(codes, ['unsatisfiable-initial', 'unused-timeline'], JSON.stringify(d));
    assert.ok(d.every(x => x.severity === vscode.DiagnosticSeverity.Warning));
    const doc = await vscode.workspace.openTextDocument(uri('lintme.tn'));
    const unused = d.find(x => x.code === 'unused-timeline');
    assert.match(doc.getText(unused.range), /spare/);
  }],
  ['verify lintme -> lint.json read into diagnostics', async () => {
    await vscode.commands.executeCommand('tasksat.verify', uri('lintme.tn'));
    assert.ok(fs.existsSync(path.join(latest('lintme'), 'lint.json')));
    assert.ok(diags('lintme.tn').some(x => x.code === 'unused-timeline'));
  }],
  ['structure only -> structure.png', async () => {
    await vscode.commands.executeCommand('tasksat.structure', uri('rover2.tn'));
    assert.strictEqual(meta('rover2').status, 'structure_only');
    assert.ok(fs.existsSync(path.join(latest('rover2'), 'structure.png')));
  }],
  ['sidebar: a verified model shows its verdict and runs; click opens the file', async () => {
    const { ModelItem } = extApi();
    const item = new ModelItem(uri('rover2.tn'));
    assert.strictEqual(item.description, 'structure only', `description: ${item.description}`);
    assert.strictEqual(item.collapsibleState, vscode.TreeItemCollapsibleState.Collapsed, 'runs not listed');
    assert.strictEqual(item.command.command, 'tasksat.openModel');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand(item.command.command, ...item.command.arguments);
    await new Promise(r => setTimeout(r, 1000));
    assert.strictEqual(vscode.window.activeTextEditor?.document.uri.fsPath, uri('rover2.tn').fsPath);
    const tabs = vscode.window.tabGroups.all.flatMap(g => g.tabs).map(t => t.label);
    assert.ok(tabs.includes('TaskSAT: rover2'), tabs.join(', '));
  }],
  ['show report opens a webview tab', async () => {
    await vscode.commands.executeCommand('tasksat.showReport', uri('rover2.tn'));
    await new Promise(r => setTimeout(r, 1500));
    const tabs = vscode.window.tabGroups.all.flatMap(g => g.tabs);
    assert.ok(tabs.some(t => t.label === 'TaskSAT: rover2'), tabs.map(t => t.label).join(', '));
  }],
  ['recorded command has every flag (for terminal re-runs)', async () => {
    await vscode.commands.executeCommand('tasksat.verify', uri('unsat1.tn'));
    const cmd = meta('unsat1').command;
    assert.match(cmd, /tasknet_verifier\.py .*unsat1\.tn --output-dir .* --mode optimize/);
  }],
  ['installed package: no verifierPath -> python -m tasksat', async () => {
    const cfg = vscode.workspace.getConfiguration('tasksat');
    const saved = cfg.get('verifierPath');
    await cfg.update('verifierPath', undefined, vscode.ConfigurationTarget.Workspace);
    try {
      await vscode.commands.executeCommand('tasksat.verifySatisfy', uri('pkg.tn'));
      assert.strictEqual(meta('pkg').status, 'success');
      assert.match(meta('pkg').command, /^python -m tasksat .*pkg\.tn --output-dir .* --mode satisfy$/);
      const { terminalCommand, resolveInvocation } = extApi();
      const inv = resolveInvocation(uri('pkg.tn'));
      assert.deepStrictEqual([inv.kind, inv.prefix], ['installed', ['-m', 'tasksat']]);
      assert.strictEqual(terminalCommand('tasksat a.tn --mode satisfy', inv), `${inv.command} -m tasksat a.tn --mode satisfy`);
      assert.strictEqual(terminalCommand('python -m tasksat a.tn', inv), `${inv.command} -m tasksat a.tn`);
    } finally {
      await cfg.update('verifierPath', saved, vscode.ConfigurationTarget.Workspace);
    }
  }],
  ['bundled verifier: no settings -> private environment set up on first Verify', async () => {
    const cfg = vscode.workspace.getConfiguration('tasksat');
    const saved = { v: cfg.get('verifierPath'), p: cfg.get('pythonPath') };
    await cfg.update('verifierPath', undefined, vscode.ConfigurationTarget.Workspace);
    await cfg.update('pythonPath', undefined, vscode.ConfigurationTarget.Workspace);
    try {
      const { resolveInvocation, bundledPython } = extApi();
      const inv = resolveInvocation(uri('pkg.tn'));
      if (!bundledPython()) throw new Error('no wheel in python/ — run `npm run bundle:python` first');
      assert.strictEqual(inv.kind, 'bundled');
      await vscode.commands.executeCommand('tasksat.verifySatisfy', uri('pkg.tn'));
      assert.ok(fs.existsSync(bundledPython()), 'private environment not created');
      assert.strictEqual(meta('pkg').status, 'success');
      assert.match(meta('pkg').command, /^python -m tasksat /);
    } finally {
      await cfg.update('verifierPath', saved.v, vscode.ConfigurationTarget.Workspace);
      await cfg.update('pythonPath', saved.p, vscode.ConfigurationTarget.Workspace);
    }
  }],
  ['not installed -> error offering the pip install command', async () => {
    const cfg = vscode.workspace.getConfiguration('tasksat');
    const saved = { v: cfg.get('verifierPath'), p: cfg.get('pythonPath') };
    await cfg.update('verifierPath', undefined, vscode.ConfigurationTarget.Workspace);
    await cfg.update('pythonPath', path.join(ws, 'no-such-python'), vscode.ConfigurationTarget.Workspace);
    const orig = vscode.window.showErrorMessage;
    let shown;
    vscode.window.showErrorMessage = async (msg, ...items) => { shown = [msg, ...items]; return undefined; };
    try {
      await vscode.commands.executeCommand('tasksat.verify', uri('pkg.tn'));
      assert.ok(shown, 'no error shown');
      assert.match(shown[0], /not installed/);
      assert.ok(shown.includes('Copy install command'), shown.join(' | '));
    } finally {
      vscode.window.showErrorMessage = orig;
      await cfg.update('verifierPath', saved.v, vscode.ConfigurationTarget.Workspace);
      await cfg.update('pythonPath', saved.p, vscode.ConfigurationTarget.Workspace);
    }
  }],
  ['docs + walkthrough commands are registered', async () => {
    const all = await vscode.commands.getCommands(true);
    for (const c of ['tasksat.openDocs', 'tasksat.walkthrough']) assert.ok(all.includes(c), c);
    const ext = vscode.extensions.all.find(e => e.packageJSON.name === 'tasksat');
    const steps = ext.packageJSON.contributes.walkthroughs[0].steps;
    for (const s of steps) assert.ok(fs.existsSync(path.join(ext.extensionPath, s.media.markdown)), s.media.markdown);
  }],
  ['delete run: newest deleted -> latest rebuilt from previous; source kept', async () => {
    const sched = path.join(ws, '.tasksat', 'schedules', 'unsat1.tn');
    const runs = () => fs.readdirSync(sched).filter(d => d !== 'latest').sort();
    // Two runs, one second apart (run folders are named by the second).
    await new Promise(r => setTimeout(r, 1100));
    await vscode.commands.executeCommand('tasksat.verifySatisfy', uri('unsat1.tn'));
    const before = runs();
    assert.ok(before.length >= 2, before.join(','));
    const newest = before[before.length - 1];
    const { RunItem } = require(path.join(vscode.extensions.all.find(e => e.packageJSON.name === 'tasksat').extensionPath, 'dist', 'extension.js'))._test;
    await withConfirm(() => vscode.commands.executeCommand('tasksat.deleteRun', new RunItem(uri('unsat1.tn'), newest)));
    assert.deepStrictEqual(runs(), before.slice(0, -1));
    const prev = JSON.parse(fs.readFileSync(path.join(sched, before[before.length - 2], 'metadata.json'), 'utf8'));
    assert.strictEqual(meta('unsat1').timestamp, prev.timestamp, 'latest/ not rebuilt from previous run');
    assert.ok(fs.existsSync(path.join(ws, 'unsat1.tn')));
  }],
  ['delete all runs of a model', async () => {
    await withConfirm(() => vscode.commands.executeCommand('tasksat.deleteModelRuns', uri('unsat1.tn')));
    assert.ok(!fs.existsSync(path.join(ws, '.tasksat', 'schedules', 'unsat1.tn')));
    assert.ok(fs.existsSync(path.join(ws, 'unsat1.tn')));
    assert.deepStrictEqual(diags('unsat1.tn'), []);
  }],
  ['declining the confirmation deletes nothing', async () => {
    await withConfirm(() => vscode.commands.executeCommand('tasksat.deleteAllReports'), true);
    assert.ok(fs.existsSync(path.join(ws, '.tasksat', 'schedules', 'rover2.tn')));
  }],
  ['cancel kills a running verification', async () => {
    const p = vscode.commands.executeCommand('tasksat.verify', uri('rover2.tn'));
    await new Promise(r => setTimeout(r, 700));
    await vscode.commands.executeCommand('tasksat.cancel');
    await p;
    // structure_only from the previous check is still latest: the cancelled run wrote nothing.
    assert.strictEqual(meta('rover2').status, 'structure_only');
  }],
  ['delete all reports -> .tasksat/schedules gone, sources kept', async () => {
    await withConfirm(() => vscode.commands.executeCommand('tasksat.deleteAllReports'));
    assert.ok(!fs.existsSync(path.join(ws, '.tasksat', 'schedules')));
    for (const f of ['rover2.tn', 'pkg.tn', 'unsat1.tn', 'wf.tn', 'lintme.tn', 'syntax.tn']) assert.ok(fs.existsSync(path.join(ws, f)), f);
  }],
];

exports.run = async function () {
  const ext = vscode.extensions.all.find(e => e.packageJSON.name === 'tasksat');
  assert.ok(ext, 'extension not found');
  await ext.activate();
  let failed = 0;
  for (const [name, fn] of checks) {
    try {
      await fn();
      console.log(`  PASS  ${name}`);
    } catch (e) {
      failed++;
      console.log(`  FAIL  ${name}\n        ${String(e && e.message || e).split('\n').join('\n        ')}`);
    }
  }
  console.log(`\n${checks.length - failed}/${checks.length} passed`);
  if (failed) throw new Error(`${failed} check(s) failed`);
};
