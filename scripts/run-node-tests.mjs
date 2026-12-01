import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const rootDir = path.resolve(import.meta.dirname, '..');
const require = createRequire(import.meta.url);

function findNodeTestFiles(dir, acc = []) {
  if (!fs.existsSync(dir)) return acc;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      findNodeTestFiles(full, acc);
    } else if (/\.test\.tsx?$/.test(entry.name)) {
      const content = fs.readFileSync(full, 'utf8');
      if (/from\s+['"]node:test['"]/.test(content)) {
        acc.push(path.relative(rootDir, full).replace(/\\/g, '/'));
      }
    }
  }
  return acc;
}

const files = findNodeTestFiles(path.join(rootDir, 'src')).sort();
if (files.length === 0) {
  console.log('No legacy node:test files remaining.');
  process.exit(0);
}

const tsxCli = require.resolve('tsx/cli');
const result = spawnSync(process.execPath, [tsxCli, '--test', ...files], {
  cwd: rootDir,
  stdio: 'inherit',
});

process.exit(result.status ?? 1);
