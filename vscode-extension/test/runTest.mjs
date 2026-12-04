// Integration test: downloads a VS Code build (cached in .vscode-test/), loads the
// extension from this folder, opens test/fixture as the workspace and runs suite/index.js.
//   npm test                      (needs the repo .venv with z3/ply/matplotlib)
import { runTests } from '@vscode/test-electron';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ext = path.resolve(here, '..');
const repo = path.resolve(ext, '..');

// Fresh fixture workspace each run: copies of real test nets plus two tiny broken ones.
const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'tasksat-ext-'));
const tn = (rel, as) => fs.copyFileSync(path.join(repo, 'tests', 'tasknet_files', rel), path.join(ws, as));
tn('examples/rover2.tn', 'rover2.tn');
tn('unsat/tasknet1_overlap.tn', 'unsat1.tn');
tn('invalid/duplicate_task_ids.tn', 'wf.tn');
fs.writeFileSync(path.join(ws, 'lintme.tn'),
  'tasknet L {\n  end = 1000;\n  timelines { mode : state(off, on) = off; spare : atomic = 0; }\n' +
  '  taskdef A { duration_range [1, 2]; pre { mode = on; } }\n  task a : A;\n}\n');
fs.writeFileSync(path.join(ws, 'syntax.tn'),
  'tasknet S {\n  end = 100;\n  timelines { n : atomic = 0; }\n  task a { duration 5 ;; }\n}\n');
fs.mkdirSync(path.join(ws, '.vscode'));
fs.writeFileSync(path.join(ws, '.vscode', 'settings.json'), JSON.stringify({
  'tasksat.pythonPath': path.join(repo, '.venv', 'bin', 'python3'),
  'tasksat.verifierPath': path.join(repo, 'src', 'smt', 'tasknet_verifier.py'),
}, null, 2));

try {
  await runTests({
    extensionDevelopmentPath: ext,
    extensionTestsPath: path.join(here, 'suite', 'index.js'),
    launchArgs: [ws, '--disable-extensions', '--skip-welcome', '--skip-release-notes'],
    extensionTestsEnv: { TASKSAT_TEST_WS: ws },
  });
} catch (e) {
  console.error('Integration tests failed');
  process.exit(1);
} finally {
  if (!process.env.KEEP_FIXTURE) fs.rmSync(ws, { recursive: true, force: true });
  else console.log('fixture kept at', ws);
}
