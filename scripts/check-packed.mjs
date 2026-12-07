// Checks what electron-builder made in DIR:
// - every file a person downloads has no space in its name and names its architecture;
// - every file a latest*.yml names is in DIR under that name, for the updater of a signed release;
// - each packed app holds the updater's key (`key`) or none (`no-key`), as the release's mode says.
// Usage: node scripts/check-packed.mjs DIR key|no-key
import fs from 'node:fs';
import path from 'node:path';

const [dir, mode] = process.argv.slice(2);
if (!dir || !['key', 'no-key'].includes(mode)) { console.error('usage: node scripts/check-packed.mjs DIR key|no-key'); process.exit(2); }
const failed = [];
const names = fs.readdirSync(dir);

const installers = names.filter((n) => /\.(dmg|zip|exe|AppImage)$/.test(n));
if (!installers.length) failed.push(`no installer in ${dir}`);
for (const n of installers) {
  if (/\s/.test(n)) failed.push(`${n}: a space in the name`);
  if (!/-(arm64|x64|x86_64)\.[^.]+$/.test(n)) failed.push(`${n}: no architecture in the name`);
}

for (const yml of names.filter((n) => /^latest.*\.yml$/.test(n))) {
  for (const [, named] of fs.readFileSync(path.join(dir, yml), 'utf8').matchAll(/^\s*(?:-\s*)?(?:url|path):\s*(.+?)\s*$/gm)) {
    if (!names.includes(named)) failed.push(`${yml} names ${named}, which is not in ${dir}`);
  }
}

// The packed apps' resources folders: each holds app.asar.
function resources(at, depth) {
  if (depth > 4) return [];
  const here = fs.readdirSync(at, { withFileTypes: true });
  if (here.some((e) => e.name === 'app.asar')) return [at];
  return here.filter((e) => e.isDirectory()).flatMap((e) => resources(path.join(at, e.name), depth + 1));
}
const packed = resources(dir, 0);
if (!packed.length) failed.push(`no packed app in ${dir}`);
for (const r of packed) {
  const key = path.join(r, 'update-key.pem');
  const has = fs.existsSync(key) && fs.readFileSync(key, 'utf8').trim() !== '';
  if (mode === 'no-key' && fs.existsSync(key)) failed.push(`${key}: an unsigned build carries no update key`);
  if (mode === 'key' && !has) failed.push(`${key}: a signed build carries the update key`);
}

for (const f of failed) console.error(`check-packed: ${f}`);
if (failed.length) process.exit(1);
console.log(`check-packed: ${installers.join(', ')}; ${packed.length} packed app(s), ${mode}`);
