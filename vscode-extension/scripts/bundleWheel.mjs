// Build the TaskSAT Python wheel into python/ so it ships inside the .vsix.
// The extension installs it into a private environment on first use (src/bundled.ts).
// Run by `npm run package` (and the release workflow); python/ is gitignored.
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';

const ext = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repo = path.resolve(ext, '..');
const out = path.join(ext, 'python');
const venvPy = path.join(repo, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python3');
const python = process.env.PYTHON ?? (fs.existsSync(venvPy) ? venvPy : 'python3');

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out);
execFileSync(python, ['-m', 'pip', 'wheel', repo, '--no-deps', '-q', '-w', out], { stdio: 'inherit' });
for (const d of ['build', path.join('src', 'smt', 'tasksat.egg-info')]) {
  fs.rmSync(path.join(repo, d), { recursive: true, force: true });
}
const wheels = fs.readdirSync(out).filter(f => f.endsWith('.whl'));
if (wheels.length !== 1) throw new Error(`expected one wheel in ${out}, got ${wheels.join(', ')}`);
console.log(`bundled ${wheels[0]}`);
