# Recarga automática no `npm run dev` — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every UI or server change shows up by itself while `npm run dev` runs, even after saves in quick succession; every `.env` change applies; `npm start` works.

**Architecture:** A dev-only "reload guard": the server stamps each process with a boot id, injects a tiny inline script carrying that id into the dev HTML, and serves the current id over Server-Sent Events; the page reloads when the id changes. `.env` joins the `tsx watch` list so a change restarts the process. `npm start` gets a wrapper that sets production mode and loads `server.ts` through tsx.

**Tech Stack:** Node 22 (local) / 26 (CI), Express 5, Vite 8 middleware mode, tsx 4.23, Vitest 5, Playwright (live checks only).

**Spec:** `docs/superpowers/specs/2026-12-07-dev-auto-reload-design.md`

## Global Constraints

- Nothing changes in the APK, in `dist/` or in production mode: the guard lives only in the `NODE_ENV !== 'production'` branch of `server.ts`.
- With `DISABLE_HMR=true` (AI Studio) nothing reloads by itself: no route, no script.
- No reload loops; UI changes keep updating through HMR without a page reload.
- Route path: `/__anisync/dev-reload`. SSE `retry`: `300` ms. Client reconnect delay after a permanent close: `1000` ms.
- `.env` is watched with `--include ".env"` (double-quoted, as the npm-scripts guard test requires).
- No Prettier run on untouched files. New files follow `.prettierrc`; edits to existing files match the surrounding style.
- Code comments in English; commit messages in Portuguese, conventional-commit style, ending with the session's Co-Authored-By/Claude-Session trailers.

## Review Focus

1. A proxy or tunnel answers non-200 while the server restarts, so `EventSource` closes for good → the guard must reconnect (Task 1 test `reconnects after the stream closes for good`).
2. `DISABLE_HMR=true` → the HTML must not carry the guard (Task 2, Step 7).
3. `npm start` (production) → the HTML must not carry the guard (Task 3, Step 4).
4. A page left open with no file changes must never reload (Task 2, Step 6, idle check).
5. A phone or background tab misses the restart while hidden → on return the stream reconnects, sees the new id and reloads (same code path as item 1; no extra test).

---

### Task 1: Reload guard module

**Files:**
- Create: `src/lib/serverDevReload.ts`
- Test: `src/lib/serverDevReload.test.ts` (Vitest `unit` project, node environment)

**Interfaces:**
- Produces:
  - `export const DEV_RELOAD_PATH = '/__anisync/dev-reload'`
  - `export function createDevReloadBootId(): string` (random, e.g. `crypto.randomUUID()`)
  - `export function handleDevReloadEvents(req: IncomingMessage, res: ServerResponse, bootId: string): void`
  - `export function buildDevReloadClientScript(bootId: string): string` (plain JS, no imports, safe to inline)
  - `export function injectDevReloadScript(html: string, bootId: string): string`

- [ ] **Step 1: Write the failing tests**

```ts
// injectDevReloadScript
it('injects the guard right before </head> with the boot id', () => {
  const out = injectDevReloadScript('<html><head><title>x</title></head><body></body></html>', 'boot-A');
  expect(out).toMatch(/<script>[\s\S]*"boot-A"[\s\S]*<\/script>\s*<\/head>/);
  expect(out).toContain(JSON.stringify(DEV_RELOAD_PATH));
});
it('prepends the guard when the html has no </head>', () => {
  expect(injectDevReloadScript('<p>x</p>', 'boot-A').startsWith('<script>')).toBe(true);
});
// handleDevReloadEvents (fake req = EventEmitter, fake res records writeHead/write/end)
it('streams the boot id as server-sent events and ends when the client leaves', () => {
  // writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive' })
  // first write === 'retry: 300\ndata: boot-A\n\n'; res.end not called until req.emit('close'), then called once
});
it('creates a different boot id for each process start', () => {
  expect(createDevReloadBootId()).not.toBe(createDevReloadBootId());
});
// buildDevReloadClientScript, run with node:vm and a FakeEventSource { url, readyState, onmessage, onerror, close() }
it('connects to the dev reload stream', ...);               // one FakeEventSource with url DEV_RELOAD_PATH
it('does not reload while the server keeps the same boot id', ...); // onmessage({ data: 'boot-A' }) → reload not called
it('reloads once when the server comes back with another boot id', ...); // onmessage({ data: 'boot-B' }) → reload called once, source closed
it('reconnects after the stream closes for good', ...);    // readyState = 2, onerror() → setTimeout(fn, 1000); fn() → second FakeEventSource
it('does nothing where EventSource is missing', ...);      // context without EventSource → no throw, reload not called
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run src/lib/serverDevReload.test.ts`
Expected: FAIL (module `./serverDevReload.ts` not found).

- [ ] **Step 3: Implement the five exports in `src/lib/serverDevReload.ts`**

The client script compares every SSE message with the boot id it was served with; on a different non-empty id it closes the source and calls `location.reload()`. On `error` with `readyState === EventSource.CLOSED` it schedules a new connection after 1000 ms. Encode values with `JSON.stringify`.

- [ ] **Step 4: Run to verify they pass**

Run: `npx vitest run src/lib/serverDevReload.test.ts`
Expected: PASS, 9 tests.

- [ ] **Step 5: Commit** — `feat(dev): vigia de recarga para o npm run dev`

### Task 2: Wire the guard into the dev server and restart on `.env`

**Files:**
- Modify: `server.ts` (dev branch, today lines 1244–1339: remove the `vite.watcher.on('change', …)` `.env` block; add route + injection)
- Modify: `package.json` (`dev` script)
- Test: `src/lib/serverDevReload.test.ts` (static wiring guard, the project's pattern for `server.ts`), `src/lib/ciScriptGuard.test.ts` (`package.json npm scripts` describe)

**Interfaces:**
- Consumes: `DEV_RELOAD_PATH`, `createDevReloadBootId`, `handleDevReloadEvents`, `injectDevReloadScript` from Task 1.

- [ ] **Step 1: Write the failing tests**

```ts
// ciScriptGuard.test.ts, inside describe('package.json npm scripts')
it('restarts the dev server when .env changes', () => {
  const { scripts } = JSON.parse(readRepoFile('package.json'));
  assert.match(scripts.dev, /--include "\.env"/);
});
// serverDevReload.test.ts
it('serves the stream and injects the guard only in development with HMR on', () => {
  const src = readFileSync(resolve(ROOT, 'server.ts'), 'utf8');
  expect(src).toMatch(/app\.get\(DEV_RELOAD_PATH,/);
  expect(src).toMatch(/injectDevReloadScript\(html, devBootId\)/);
  expect(src).not.toMatch(/vite\.watcher\.on\('change'/); // .env is now a full restart
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx tsx --test --test-name-pattern="restarts the dev server" src/lib/ciScriptGuard.test.ts && npx vitest run src/lib/serverDevReload.test.ts`
Expected: both new tests FAIL.

- [ ] **Step 3: Change `dev` to add `--include ".env"` and wire `server.ts`**

In the dev branch, when `!disableHmr`: `const devBootId = createDevReloadBootId()`, register `app.get(DEV_RELOAD_PATH, …)` before `app.use(vite.middlewares)`, and run `html = injectDevReloadScript(html, devBootId)` after `transformIndexHtml`. Delete the `.env` watcher block.

- [ ] **Step 4: Run to verify they pass**

Same commands as Step 2. Expected: PASS.

- [ ] **Step 5: Restart `npm run dev`** (stop the old `tsx watch` by PID, start again, wait for `Anisync server running`).

- [ ] **Step 6: Live acceptance (Playwright script in the scratchpad, files restored in `finally`)**

1. Two quick restarts (edit `src/lib/translation.ts`, revert as soon as the page navigates): within 15 s the page shows `Listas` again and an edit to `MobileTabBar.tsx` hot-updates.
2. Idle page for 15 s: no navigation.
3. UI edit: hot update with no navigation.
4. Create `.env`: the log shows `[tsx] change in ./.env Restarting...`; delete it afterwards.

- [ ] **Step 7: `DISABLE_HMR=true PORT=3200 npx tsx server.ts`**: `curl -s localhost:3200/` has no `__anisync/dev-reload`; `curl -s -o /dev/null -w '%{http_code}' localhost:3200/__anisync/dev-reload` is not an event stream. Stop it.

- [ ] **Step 8: Commit** — `fix(dev): página volta sozinha após reinícios seguidos e .env reinicia o servidor`

### Task 3: `npm start` in production mode

**Files:**
- Create: `scripts/start-production.mjs`
- Modify: `package.json` (`start`: `node scripts/start-production.mjs`)

- [ ] **Step 1: Reproduce the failure** — `npm run build && NODE_ENV=production PORT=3100 npm start` → `ERR_MODULE_NOT_FOUND … src/lib/catalog/idCodec`.
- [ ] **Step 2: Write `scripts/start-production.mjs`** — sets `process.env.NODE_ENV = 'production'`; if `../dist/index.html` (relative to the script URL) is missing, prints `dist/ não existe: rode "npm run build" antes de "npm start".` and exits 1; otherwise `register()` from `tsx/esm/api` and `await import('../server.ts')`.
- [ ] **Step 3: Point `start` at it.**
- [ ] **Step 4: Verify** — `PORT=3100 npm start`: `GET /` 200 without `__anisync/dev-reload`, `GET /api/health` `{"ok":true,…}`. With `dist/` moved aside: exit 1 and the message. The existing `node --check` guard over `scripts/*.mjs` passes.
- [ ] **Step 5: Commit** — `fix(start): npm start sobe o modo produção pelo tsx`

### Task 4: `.env.example` and gitleaks allowlist

**Files:**
- Modify: `.env.example`, `.gitleaks.toml`

- [ ] **Step 1: Reproduce the false positives** — shallow clone (`git clone --depth 40 file://$PWD <scratch>/shallow`), then `npx gitleaks detect --source <scratch>/shallow --config .gitleaks.toml --redact --no-banner` → leaks in `tests/fixtures/topanimes/`.
- [ ] **Step 2: Add `'''^tests/fixtures/topanimes/.*\.html$'''`** to the existing allowlist and mention the folder in its description.
- [ ] **Step 3: Verify** — same command → `no leaks found`; full-history `npx gitleaks detect --redact` still clean.
- [ ] **Step 4: `.env.example`** — drop `GEMINI_API_KEY` and `APP_URL`; keep `DEEPL_WEB_ENABLED`; document `PORT` (default 3000), `VITE_USE_POLLING`, `DISABLE_HMR`, `ARIA2C_PATH`, `YTDLP_PATH`, each commented out, in the file's English comment style.
- [ ] **Step 5: Verify** — every `process.env.X` read by `server.ts`/`src/lib` (except `NODE_ENV`) appears in `.env.example`.
- [ ] **Step 6: Commit** — `chore(config): atualiza .env.example e allowlist do gitleaks`

### Task 5: Whole-branch verification and push

- [ ] **Step 1:** `npm run validate` (gitleaks, typecheck, lint, tests, build) → exit 0.
- [ ] **Step 2:** `npx prettier --check` on the new files → clean.
- [ ] **Step 3:** Re-read the spec's "Como saber que funcionou" and tick each item against the evidence above.
- [ ] **Step 4:** `git push -u origin ccr-07d61962-s4sfgw` (pre-push hook runs the full validation).
