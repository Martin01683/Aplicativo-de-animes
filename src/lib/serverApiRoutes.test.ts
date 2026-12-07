import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const readRepoFile = (file: string) => fs.readFileSync(path.resolve(process.cwd(), file), 'utf8');

/** The `/api/...` paths `pattern` finds in `source` (its first group). */
const apiPathsIn = (source: string, pattern: RegExp) =>
  new Set([...source.matchAll(pattern)].map((match) => match[1]));

describe('web server API routes', () => {
  it('registers every path the shared API router answers, so the web gets what the Android app gets', () => {
    // The Android app sends every /api request to the router itself; the web goes through
    // server.ts, which only reaches the router for the paths it registers.
    const routerPaths = apiPathsIn(
      readRepoFile('src/lib/anisyncApiRouter.ts'),
      /pathname === '(\/api\/[^']+)'/g
    );
    const serverPaths = apiPathsIn(
      readRepoFile('server.ts'),
      /app\.(?:get|post|put|patch|delete|all)\(\s*['"](\/api\/[^'"]+)['"]/g
    );

    expect(routerPaths.size).toBeGreaterThan(20);
    expect([...routerPaths].filter((apiPath) => !serverPaths.has(apiPath))).toEqual([]);
  });
});
