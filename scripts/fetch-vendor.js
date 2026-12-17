// Downloads the two binary bundles the installer ships (Atlas 1 weights, whisper.cpp + its model) into vendor/.
// They are too large for git, so they live as assets of the "vendor-1" release.   node scripts/fetch-vendor.js
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..', 'vendor');
for (const [name, dir] of [['atlas-1.tar', 'atlas'], ['whisper-win-x64.tar', path.join('whisper', 'bin')]]) {
  const out = path.join(root, dir);
  if (fs.existsSync(out)) continue;
  console.log('downloading', name);
  const res = await fetch(`https://github.com/andrei1000z/themis/releases/download/vendor-1/${name}`);
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, name), Buffer.from(await res.arrayBuffer()));
  // tar ships with Windows 10+; a relative name, because GNU tar (Git Bash) reads "C:" as a remote host
  execFileSync('tar', ['-xf', name], { cwd: out });
  fs.rmSync(path.join(out, name));
}
