'use strict';
// Parses every JavaScript and JSON file in the repo, so a typo fails fast.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const files = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);
let bad = 0;
for (const f of files) {
  try {
    if (f.endsWith('.js')) execFileSync(process.execPath, ['--check', path.join(root, f)], { stdio: 'pipe' });
    else if (f.endsWith('.json')) JSON.parse(fs.readFileSync(path.join(root, f), 'utf8'));
  } catch (e) {
    bad += 1;
    console.error(`${f}: ${String(e.stderr || e.message).trim().split('\n').slice(0, 4).join('\n')}`);
  }
}
if (bad) process.exit(1);
console.log(`syntax ok: ${files.filter((f) => /\.(js|json)$/.test(f)).length} files`);
