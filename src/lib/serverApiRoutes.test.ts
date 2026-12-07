import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dispatchAnisyncApiRequest } from './anisyncApiRouter';
import { liveChartRequestLimiter } from './catalog/livechartRateLimit';

const readRepoFile = (file: string) => fs.readFileSync(path.resolve(process.cwd(), file), 'utf8');

/** Extracts `[METHOD, path]` route entries from `server.ts`. */
function serverApiRoutes(source: string): Set<string> {
  const routes = new Set<string>();
  for (const match of source.matchAll(/app\.(get|post|put|patch|delete|all)\(\s*['"](\/api\/[^'"]+)['"]/g)) {
    routes.add(`${match[1].toUpperCase()} ${match[2]}`);
  }
  return routes;
}

/** Extracts required `[METHOD, path]` entries handled by `anisyncApiRouter.ts`. */
function routerApiRoutes(source: string): Set<string> {
  const routes = new Set<string>();
  const lines = source.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const pathMatches = [...line.matchAll(/pathname === '(\/api\/[^']+)'/g)];
    if (pathMatches.length === 0) continue;
    const explicitPost = /method === 'POST'/.test(line);
    const blockPreview = lines.slice(i, i + 12).join('\n');
    const handlesPostInside = !explicitPost && /\bmethod === 'POST'|\boptions\.jsonBody\b/.test(blockPreview);
    for (const match of pathMatches) {
      const apiPath = match[1];
      if (explicitPost) {
        routes.add(`POST ${apiPath}`);
      } else {
        routes.add(`GET ${apiPath}`);
        if (handlesPostInside) routes.add(`POST ${apiPath}`);
      }
    }
  }
  return routes;
}

describe('web server API routes', () => {
  it('registers every path and HTTP method the shared API router answers, so the web gets what the Android app gets', () => {
    // The Android app sends every /api request to the router itself; the web goes through
    // server.ts, which only reaches the router for the paths and methods it registers.
    const expected = routerApiRoutes(readRepoFile('src/lib/anisyncApiRouter.ts'));
    const registered = serverApiRoutes(readRepoFile('server.ts'));

    expect(expected.size).toBeGreaterThan(20);
    expect(
      [...expected].filter((route) => {
        const [, apiPath] = route.split(' ');
        return !registered.has(route) && !registered.has(`ALL ${apiPath}`);
      })
    ).toEqual([]);
  });
});

describe('/api/catalog/test LiveChart rate limiting', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    liveChartRequestLimiter.reset();
  });
  afterEach(() => {
    liveChartRequestLimiter.reset();
    vi.useRealTimers();
  });

  it('routes LiveChart connectivity checks through the shared LiveChart request limiter', async () => {
    let attempts = 0;
    const pending = dispatchAnisyncApiRequest(
      '/api/catalog/test',
      { method: 'POST', jsonBody: { serviceId: 'livechart' } },
      {
        serviceName: 'test',
        fetchHttp: async (url) => {
          attempts += 1;
          if (attempts === 1) {
            return { status: 429, ok: false, finalUrl: url, body: '<title>Just a moment...</title>' };
          }
          return { status: 200, ok: true, finalUrl: url, body: '<main></main>' };
        },
      }
    );

    await vi.advanceTimersByTimeAsync(10_000);
    const res = await pending;

    expect(res.status).toBe(200);
    expect((res.body as { ok?: boolean; statusCode?: number }).ok).toBe(true);
    expect(attempts).toBe(2);
  });
});
