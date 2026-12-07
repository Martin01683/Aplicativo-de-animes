import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

// `npm start` runs scripts/start-production.mjs. These tests run a copy of it in a scratch app whose
// server.ts is a stand-in written the way the real sources are: TypeScript, with imports that leave
// out the .ts extension (plain `node server.ts` cannot load those).
const SCRIPT = fileURLToPath(new URL('../../scripts/start-production.mjs', import.meta.url));
const NODE_MODULES = fileURLToPath(new URL('../../node_modules', import.meta.url));

const STAND_IN_SERVER = `import { describeMode } from './lib/describeMode';

const mode: string = process.env.NODE_ENV ?? 'unset';
console.log(describeMode(mode));
`;

const STAND_IN_HELPER = `export function describeMode(mode: string): string {
  return \`server ran in \${mode}\`;
}
`;

const apps: string[] = [];

function makeApp({ built }: { built: boolean }): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'anisync-start-'));
  apps.push(dir);
  fs.mkdirSync(path.join(dir, 'scripts'));
  fs.mkdirSync(path.join(dir, 'lib'));
  fs.copyFileSync(SCRIPT, path.join(dir, 'scripts', 'start-production.mjs'));
  fs.symlinkSync(NODE_MODULES, path.join(dir, 'node_modules'), 'junction');
  // An ES module package, like this repository's own package.json.
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ type: 'module' }));
  fs.writeFileSync(path.join(dir, 'server.ts'), STAND_IN_SERVER);
  fs.writeFileSync(path.join(dir, 'lib', 'describeMode.ts'), STAND_IN_HELPER);
  if (built) {
    fs.mkdirSync(path.join(dir, 'dist'));
    fs.writeFileSync(path.join(dir, 'dist', 'index.html'), '<!doctype html><title>built</title>');
  }
  return dir;
}

function start(dir: string) {
  return spawnSync(process.execPath, [path.join(dir, 'scripts', 'start-production.mjs')], {
    cwd: dir,
    encoding: 'utf8',
    timeout: 20_000,
    // Whatever the shell says, `npm start` is the production server.
    env: { ...process.env, NODE_ENV: 'development' },
  });
}

afterEach(() => {
  for (const dir of apps.splice(0)) {
    // Remove the link first so nothing below it can be reached from the scratch app.
    fs.rmSync(path.join(dir, 'node_modules'), { force: true });
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('npm start (scripts/start-production.mjs)', () => {
  it('runs server.ts in production mode, imports without the .ts extension included', () => {
    const result = start(makeApp({ built: true }));

    expect(result.stderr).toBe('');
    expect(result.stdout).toContain('server ran in production');
    expect(result.status).toBe(0);
  });

  it('refuses to start without a build and says how to make one', () => {
    const result = start(makeApp({ built: false }));

    expect(result.stderr).toContain('dist/ não existe: rode "npm run build" antes de "npm start".');
    expect(result.stdout).not.toContain('server ran');
    expect(result.status).toBe(1);
  });
});
