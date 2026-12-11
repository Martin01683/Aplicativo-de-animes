#!/usr/bin/env node
/**
 * Non-blocking live health check for all Anisync video servers.
 *
 * Always checks every discovered server on TopAnimes (KojimaCDN, Zuplay,
 * Vidstreaming, Ruplay, Aniplay) plus Hinata Soul, performing both embed
 * resolution and a real byte-level media probe with the exact stream-proxy
 * headers (including Sec-Fetch-Dest: video + Referer for booonceivu.shop).
 *
 * By default this script ALERTS which servers are OK vs failing without failing
 * builds or pre-push (exit 0). Pass `--strict` to exit 1 when any server fails.
 *
 * Usage:
 *   npm run test:servers
 *   npm run test:servers -- --strict
 *   TOPANIMES_TEST_EPISODE_URL="https://topanimes.org/episodio/..." npm run test:servers
 */

import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const tsxCli = require.resolve('tsx/cli');
const rootDir = path.resolve(import.meta.dirname, '..');
const strictMode = process.argv.includes('--strict');

const inlineRunner = `
import fs from 'node:fs';
import { parseHomeHtml, parseEpisodePageHtml } from './src/lib/topanimesParser.ts';
import { resolveTopAnimesEmbed } from './src/lib/sources/providers/topanimesSource.ts';
import { resolveHinataSoulEmbed } from './src/lib/sources/providers/hinatasoulSource.ts';
import { parseHinataSoulHomeHtml, parseHinataSoulSearchHtml, parseHinataSoulAnimePageHtml } from './src/lib/hinatasoulParser.ts';
import { createResilientHttpFetcher } from './src/lib/hostResilience.ts';
import {
  formatFetchErrorMessage,
  readBoundedResponseText,
  readMediaProbeChunk,
} from './src/lib/httpBodyGuard.ts';
import { isSafeExternalHttpUrl } from './src/lib/urlSafety.ts';

const STRICT = ${strictMode ? 'true' : 'false'};
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const IS_LEGACY_WIN_CMD = process.platform === 'win32' && !process.env.WT_SESSION && process.env.TERM_PROGRAM !== 'vscode';
const ICON_OK = IS_LEGACY_WIN_CMD ? '[OK]    ' : '✅ OK    ';
const ICON_FAIL = IS_LEGACY_WIN_CMD ? '[FALHOU]' : '⚠️ FALHOU';
const ICON_INFO = IS_LEGACY_WIN_CMD ? '[*]' : '🔎';
const IS_TTY = Boolean(process.stdout.isTTY);

function fmtSec(ms) {
  return (ms / 1000).toFixed(1) + 's';
}

let activeStatusLine = false;

function clearStatusLine() {
  if (!activeStatusLine) return;
  if (IS_TTY) {
    process.stdout.write('\\r' + ' '.repeat(92) + '\\r');
  }
  activeStatusLine = false;
}

function logLine(text) {
  clearStatusLine();
  console.log(text);
}

function writeLiveStatus(text) {
  if (IS_TTY) {
    const trimmed = text.length > 90 ? text.slice(0, 87) + '...' : text;
    process.stdout.write('\\r' + trimmed.padEnd(92, ' '));
    activeStatusLine = true;
  } else {
    console.log('  ... ' + text);
  }
}

function startHeartbeat(labelFn) {
  const startedAt = Date.now();
  const intervalMs = IS_TTY ? 1000 : 8000;
  const frames = ['|', '/', '-', '\\\\'];
  let tick = 0;
  const timer = setInterval(() => {
    const frame = frames[tick % frames.length];
    tick += 1;
    const elapsed = fmtSec(Date.now() - startedAt);
    writeLiveStatus(frame + ' ' + labelFn() + ' (' + elapsed + ')');
  }, intervalMs);
  return () => {
    clearInterval(timer);
    clearStatusLine();
  };
}

function readSetCookies(headers) {
  if (typeof headers.getSetCookie === 'function') {
    return headers.getSetCookie().filter(Boolean);
  }
  const single = headers.get('set-cookie');
  return single ? [single] : [];
}

async function rawFetchHttp(url, options = {}) {
  let currentUrl = url;
  let currentMethod = options.method || 'GET';
  let currentBody = options.body;
  const maxRedirects = options.redirect === 'manual' ? 0 : 4;
  const timeoutMs = options.timeoutMs ?? 20000;

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const parsed = new URL(currentUrl);
    const headers = {
      'User-Agent': UA,
      Accept: options.accept || 'text/html,application/xhtml+xml,application/json,*/*;q=0.9',
      'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8',
    };
    const isFileVideo = /filevideo1\\.com/i.test(parsed.hostname);
    const isTikTokCdn = /(?:^|\\.)tiktokcdn\\.com$/i.test(parsed.hostname);
    const isBooonceivu = /(?:^|\\.)booonceivu\\.shop$/i.test(parsed.hostname);
    if (
      options.referer &&
      isSafeExternalHttpUrl(options.referer) &&
      !(isFileVideo && /(?:csst|fsst)\\.online/i.test(options.referer)) &&
      !isTikTokCdn
    ) {
      headers.Referer = options.referer;
    } else if (isBooonceivu && (options.range || options.accept === '*/*')) {
      headers.Referer = 'https://ru-boyceta.booonceivu.shop/';
    }
    if (isBooonceivu && (options.range || options.accept === '*/*')) {
      headers['Sec-Fetch-Dest'] = 'video';
      headers['Sec-Fetch-Mode'] = 'no-cors';
      headers['Sec-Fetch-Site'] = /booonceivu\\.shop/i.test(headers.Referer || '') ? 'same-site' : 'cross-site';
    }
    if (options.range && currentMethod === 'GET') headers.Range = options.range;
    if (currentMethod === 'POST') {
      const ct = options.contentType || 'application/x-www-form-urlencoded; charset=UTF-8';
      headers['Content-Type'] = ct;
      if (!/application\\/json/i.test(ct)) headers['X-Requested-With'] = 'XMLHttpRequest';
    }
    if (options.headers) {
      for (const [k, v] of Object.entries(options.headers)) {
        if (v) headers[k] = v;
      }
    }

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    let res;
    try {
      res = await fetch(currentUrl, {
        method: currentMethod,
        headers,
        body: currentMethod === 'POST' ? currentBody : undefined,
        redirect: 'manual',
        signal: controller.signal,
      });
    } catch (err) {
      clearTimeout(timer);
      if (timedOut || (err && err.name === 'AbortError')) {
        throw new Error('Timeout apos ' + fmtSec(timeoutMs) + ' em ' + parsed.hostname, { cause: err });
      }
      throw new Error(formatFetchErrorMessage(err, parsed.hostname), { cause: err });
    }

    try {
      if (res.status >= 300 && res.status < 400) {
        if (options.redirect === 'manual') {
          return {
            ok: false,
            status: res.status,
            finalUrl: res.url || currentUrl,
            body: await readBoundedResponseText(res, 128 * 1024, controller),
            location: res.headers.get('location') || undefined,
            setCookies: readSetCookies(res.headers),
          };
        }
        const loc = res.headers.get('location');
        if (!loc) {
          return {
            ok: false,
            status: res.status,
            finalUrl: res.url || currentUrl,
            body: await readBoundedResponseText(res, 128 * 1024, controller),
            setCookies: readSetCookies(res.headers),
          };
        }
        await res.body?.cancel().catch(() => {});
        if (res.status !== 307 && res.status !== 308 && currentMethod === 'POST') {
          currentMethod = 'GET';
          currentBody = undefined;
        }
        currentUrl = new URL(loc, currentUrl).href;
        continue;
      }

      if (options.probeBytes && options.probeBytes > 0) {
        const probe = await readMediaProbeChunk(res, options.probeBytes, controller);
        return {
          ok: res.ok,
          status: res.status,
          finalUrl: res.url || currentUrl,
          body: '',
          bytesRead: probe.bytesRead,
          looksLikeHtml: probe.looksLikeHtml,
          contentLength: probe.contentLength,
          retryAfter: res.headers.get('retry-after') || undefined,
          setCookies: readSetCookies(res.headers),
          contentType: res.headers.get('content-type') || '',
          contentRange: res.headers.get('content-range') || '',
        };
      }

      return {
        ok: res.ok,
        status: res.status,
        finalUrl: res.url || currentUrl,
        body: await readBoundedResponseText(res, options.maxBodyBytes ?? 4 * 1024 * 1024, controller),
        retryAfter: res.headers.get('retry-after') || undefined,
        setCookies: readSetCookies(res.headers),
        contentType: res.headers.get('content-type') || '',
        contentRange: res.headers.get('content-range') || '',
      };
    } catch (err) {
      if (timedOut) {
        throw new Error('Timeout apos ' + fmtSec(timeoutMs) + ' em ' + parsed.hostname, { cause: err });
      }
      throw new Error(formatFetchErrorMessage(err, parsed.hostname), { cause: err });
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error('Too many redirects');
}

const fetchHttp = createResilientHttpFetcher(rawFetchHttp, {
  maxAttempts: 3,
  initialDelayMs: 400,
  maxDelayMs: 2500,
});

async function probeMedia(streamUrl, format, referer) {
  const isHls = format === 'hls' || /\\.m3u8(?:$|\\?)/i.test(streamUrl);
  const res = await fetchHttp(streamUrl, {
    referer,
    accept: '*/*',
    range: isHls ? undefined : 'bytes=0-2047',
    probeBytes: isHls ? undefined : 2048,
    maxBodyBytes: isHls ? 1024 * 1024 : undefined,
    timeoutMs: 20000,
  });
  if (!res.ok) {
    return { ok: false, detail: 'HTTP ' + res.status + ' (' + (res.contentType || 'unknown') + ')' };
  }
  if (isHls) {
    if (!res.body.includes('#EXTM3U')) {
      return { ok: false, detail: 'Playlist HLS sem #EXTM3U' };
    }
    const lines = res.body.split(/\\r?\\n/).map((l) => l.trim()).filter(Boolean);
    const firstEntry = lines.find((l) => !l.startsWith('#'));
    if (!firstEntry) return { ok: false, detail: 'Playlist HLS sem segmentos' };
    const nextUrl = new URL(firstEntry, res.finalUrl || streamUrl).href;
    if (/\\.m3u8(?:$|\\?)/i.test(nextUrl)) {
      return probeMedia(nextUrl, 'hls', referer);
    }
    const seg = await fetchHttp(nextUrl, {
      referer,
      accept: '*/*',
      range: 'bytes=0-2047',
      probeBytes: 2048,
      timeoutMs: 20000,
    });
    if (!seg.ok) {
      return { ok: false, detail: 'Segmento 1 HLS falhou: HTTP ' + seg.status };
    }
    if (seg.looksLikeHtml || !seg.bytesRead) {
      return { ok: false, detail: 'Segmento 1 HLS retornou payload invalido' };
    }
    return { ok: true, detail: 'HLS HTTP ' + res.status + ' + seg1 HTTP ' + seg.status };
  }
  if (/text\\/html|text\\/plain/i.test(res.contentType || '') || res.looksLikeHtml) {
    return { ok: false, detail: 'Content-Type nao e midia: ' + (res.contentType || 'html') };
  }
  if (!res.bytesRead) {
    return { ok: false, detail: 'Resposta de midia vazia (HTTP ' + res.status + ')' };
  }
  const ctShort = (res.contentType || '').split(';')[0];
  const sizeDetail = res.contentRange
    ? ' ' + res.contentRange
    : res.contentLength
      ? ' (' + res.contentLength + ' bytes, ' + res.bytesRead + 'B probed)'
      : ' (' + res.bytesRead + 'B probed)';
  return {
    ok: true,
    detail: 'MP4 HTTP ' + res.status + ' ' + ctShort + sizeDetail,
  };
}

async function checkTopAnimesServer(opt, episodeUrl) {
  const startedAt = Date.now();
  try {
    const resolved = await resolveTopAnimesEmbed(fetchHttp, opt.embedUrl, episodeUrl);
    const stream = resolved.streams?.[0];
    if (resolved.status !== 'resolved' || !stream?.url) {
      return {
        source: 'TopAnimes',
        label: opt.label,
        ok: false,
        ms: Date.now() - startedAt,
        detail: 'Resolve ' + resolved.status + ': ' + (resolved.errorMessage || 'sem stream'),
      };
    }
    const probe = await probeMedia(stream.url, stream.format, resolved.referer || episodeUrl);
    return {
      source: 'TopAnimes',
      label: opt.label,
      ok: probe.ok,
      ms: Date.now() - startedAt,
      detail: probe.detail,
    };
  } catch (err) {
    return {
      source: 'TopAnimes',
      label: opt.label,
      ok: false,
      ms: Date.now() - startedAt,
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}

async function discoverHinataSoulEpisodeUrl() {
  const overrideUrl = (process.env.HINATASOUL_TEST_EPISODE_URL || '').trim();
  if (overrideUrl) return { url: overrideUrl };

  const homeUrl = 'https://www.hinatasoul.com/';
  const homeRes = await fetchHttp(homeUrl, { referer: homeUrl, timeoutMs: 12000 });
  if (!homeRes.ok) {
    return {
      error: 'Homepage respondeu HTTP ' + homeRes.status + ' (possivel bloqueio Cloudflare no IP)',
    };
  }

  const parsedHome = parseHinataSoulHomeHtml(homeRes.body);
  const latestRelease = parsedHome.releases?.find((item) => item?.url && /\\/videos\\/\\d+/i.test(item.url));
  if (latestRelease?.url) {
    return { url: latestRelease.url };
  }

  const searchUrl = 'https://www.hinatasoul.com/busca?busca=naruto';
  const searchRes = await fetchHttp(searchUrl, { referer: homeUrl, timeoutMs: 12000 });
  if (!searchRes.ok) {
    return {
      error: 'Busca respondeu HTTP ' + searchRes.status + ' (possivel bloqueio Cloudflare no IP)',
    };
  }

  const parsedSearch = parseHinataSoulSearchHtml(searchRes.body);
  const candidates = (parsedSearch.results || []).filter((item) => item?.url).slice(0, 3);
  if (!candidates.length) {
    return { error: 'Nenhum anime encontrado na busca do Hinata Soul' };
  }

  for (const candidate of candidates) {
    const animeRes = await fetchHttp(candidate.url, { referer: homeUrl, timeoutMs: 12000 });
    if (!animeRes.ok) continue;
    const parsedAnime = parseHinataSoulAnimePageHtml(animeRes.body, candidate.url);
    const firstEp = parsedAnime.details?.episodes?.[0];
    if (firstEp?.url) {
      return { url: firstEp.url };
    }
  }

  return { error: 'Nenhum episodio encontrado na pagina do Hinata Soul' };
}

async function checkHinataSoul() {
  const startedAt = Date.now();
  try {
    const discovery = await discoverHinataSoulEpisodeUrl();
    if (!discovery.url) {
      return {
        source: 'Hinata Soul',
        label: 'Hinata Soul',
        ok: false,
        ms: Date.now() - startedAt,
        detail: discovery.error || 'Nenhum episodio encontrado no Hinata Soul',
      };
    }

    const resolved = await resolveHinataSoulEmbed(fetchHttp, discovery.url);
    if (resolved.status !== 'resolved' || !resolved.streams?.length) {
      return {
        source: 'Hinata Soul',
        label: 'Hinata Soul',
        ok: false,
        ms: Date.now() - startedAt,
        detail: resolved.errorMessage || 'Sem stream resolvido',
      };
    }

    const referer = resolved.referer || 'https://www.anitube22.vip/';
    let firstFailure = null;
    let passedProbe = null;
    for (const stream of resolved.streams) {
      if (!stream?.url) continue;
      const probe = await probeMedia(stream.url, stream.format, referer);
      if (probe.ok) {
        passedProbe = probe;
        break;
      }
      if (!firstFailure) firstFailure = probe;
    }

    const shortQualities = resolved.streams
      .map((s) => String(s.label || '').replace(/\\s*\\([^)]*\\)/g, '').trim())
      .filter(Boolean)
      .join('/');
    const resultProbe = passedProbe || firstFailure || { ok: false, detail: 'Nenhum stream testavel' };

    return {
      source: 'Hinata Soul',
      label: shortQualities ? ('Hinata Soul (' + shortQualities + ')') : 'Hinata Soul',
      ok: resultProbe.ok,
      ms: Date.now() - startedAt,
      detail: resultProbe.detail,
    };
  } catch (err) {
    return {
      source: 'Hinata Soul',
      label: 'Hinata Soul',
      ok: false,
      ms: Date.now() - startedAt,
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}

async function runWithConcurrency(tasks, concurrency, onTaskStart, onTaskDone) {
  const results = new Array(tasks.length);
  let nextIdx = 0;

  async function worker() {
    while (nextIdx < tasks.length) {
      const idx = nextIdx;
      nextIdx += 1;
      const task = tasks[idx];
      onTaskStart(task, idx);
      const res = await task.run();
      results[idx] = res;
      onTaskDone(task, res, idx);
    }
  }

  const workers = [];
  const count = Math.min(concurrency, tasks.length);
  for (let i = 0; i < count; i += 1) {
    workers.push(worker());
  }
  await Promise.all(workers);
  return results;
}

function writeSummary(results, episodeUrl, totalElapsedMs) {
  const okList = results.filter((r) => r.ok);
  const failList = results.filter((r) => !r.ok);

  logLine('\\n================ STATUS DOS SERVIDORES ================');
  if (episodeUrl) logLine('Episodio TopAnimes: ' + episodeUrl);
  for (const r of results) {
    const icon = r.ok ? ICON_OK : ICON_FAIL;
    logLine(icon + ' | ' + r.source.padEnd(11) + ' | ' + r.label.padEnd(20) + ' | ' + String(r.ms).padStart(5) + 'ms | ' + r.detail);
  }
  logLine('-------------------------------------------------------');
  logLine('OK (' + okList.length + '): ' + (okList.map((r) => r.label).join(', ') || 'nenhum'));
  if (failList.length > 0) {
    logLine('FALHANDO (' + failList.length + '): ' + failList.map((r) => r.label).join(', '));
  } else {
    logLine('Todos os ' + results.length + ' servidores estao funcionando!');
  }
  logLine('Tempo total: ' + fmtSec(totalElapsedMs));
  logLine('=======================================================\\n');

  if (process.env.GITHUB_ACTIONS === 'true') {
    for (const r of failList) {
      console.log('::warning title=Servidor com falha: ' + r.label + '::' + r.source + ' / ' + r.label + ' falhou (' + r.detail + ')');
    }
    const summaryPath = process.env.GITHUB_STEP_SUMMARY;
    if (summaryPath) {
      const md = [
        '### Status dos Servidores de Video',
        '',
        episodeUrl ? ('Episodio testado: ' + episodeUrl) : '',
        '',
        '| Status | Fonte | Servidor | Tempo | Detalhes |',
        '| --- | --- | --- | ---: | --- |',
        ...results.map((r) => '| ' + (r.ok ? '✅ OK' : '⚠️ Falhou') + ' | ' + r.source + ' | ' + r.label + ' | ' + r.ms + 'ms | ' + r.detail.replace(/\\|/g, '/') + ' |'),
        '',
        '**Resumo:** ' + okList.length + ' OK, ' + failList.length + ' com falha (' + fmtSec(totalElapsedMs) + ').',
        '',
      ].join('\\n');
      fs.appendFileSync(summaryPath, md, 'utf8');
    }
  }

  if (STRICT && failList.length > 0) {
    process.exit(1);
  }
}

async function main() {
  const totalStartedAt = Date.now();
  const tasks = [];
  const discoveryErrors = [];
  let episodeUrl = process.env.TOPANIMES_TEST_EPISODE_URL || '';

  try {
    if (!episodeUrl) {
      logLine(ICON_INFO + ' [1/3] Buscando episodio mais recente em https://topanimes.org/ ...');
      const stopHomeBeat = startHeartbeat(() => 'Conectando em topanimes.org');
      const homeStartedAt = Date.now();
      let homeRes;
      try {
        homeRes = await fetchHttp('https://topanimes.org/', { referer: 'https://topanimes.org/' });
      } finally {
        stopHomeBeat();
      }
      if (!homeRes.ok) throw new Error('Homepage do TopAnimes retornou HTTP ' + homeRes.status);
      const home = parseHomeHtml(homeRes.body);
      const firstRelease = home.releases?.[0];
      if (!firstRelease?.url) throw new Error('Nenhum episodio encontrado na homepage do TopAnimes.');
      episodeUrl = firstRelease.url;
      logLine('  -> Episodio encontrado em ' + fmtSec(Date.now() - homeStartedAt) + ': ' + episodeUrl);
    } else {
      logLine(ICON_INFO + ' [1/3] Usando episodio informado: ' + episodeUrl);
    }

    logLine(ICON_INFO + ' [2/3] Carregando servidores listados no episodio...');
    const stopEpBeat = startHeartbeat(() => 'Carregando pagina do episodio');
    const epStartedAt = Date.now();
    let epRes;
    try {
      epRes = await fetchHttp(episodeUrl, { referer: 'https://topanimes.org/' });
    } finally {
      stopEpBeat();
    }
    if (!epRes.ok) throw new Error('Pagina do episodio retornou HTTP ' + epRes.status);
    const ep = parseEpisodePageHtml(epRes.body, episodeUrl);
    if (!ep.options.length) throw new Error('Nenhum servidor listado na pagina do episodio.');
    logLine(
      '  -> ' +
        ep.options.length +
        ' servidor(es) encontrado(s) em ' +
        fmtSec(Date.now() - epStartedAt) +
        ': ' +
        ep.options.map((o) => o.label).join(', ')
    );

    for (const opt of ep.options) {
      tasks.push({
        name: opt.label,
        source: 'TopAnimes',
        run: () => checkTopAnimesServer(opt, episodeUrl),
      });
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logLine('  ' + ICON_FAIL + ' TopAnimes (descoberta): ' + msg);
    discoveryErrors.push({
      source: 'TopAnimes',
      label: 'TopAnimes (descoberta)',
      ok: false,
      ms: 0,
      detail: msg,
    });
  }

  tasks.push({
    name: 'Hinata Soul',
    source: 'Hinata Soul',
    run: () => checkHinataSoul(),
  });

  const totalTasks = tasks.length;
  logLine(ICON_INFO + ' [3/3] Testando ' + totalTasks + ' servidor(es) (resolve + probe de midia)...');

  const inFlight = new Set();
  let completedCount = 0;
  const stopProbeBeat = startHeartbeat(() => {
    const activeNames = Array.from(inFlight);
    const activeLabel = activeNames.length ? activeNames.join(', ') : 'finalizando';
    return 'Progresso ' + completedCount + '/' + totalTasks + ' | testando: ' + activeLabel;
  });

  let taskResults = [];
  try {
    taskResults = await runWithConcurrency(
      tasks,
      3,
      (task) => {
        inFlight.add(task.name);
      },
      (task, res) => {
        inFlight.delete(task.name);
        completedCount += 1;
        const icon = res.ok ? ICON_OK : ICON_FAIL;
        logLine(
          '  [' +
            completedCount +
            '/' +
            totalTasks +
            '] ' +
            icon +
            ' ' +
            res.source +
            ' / ' +
            res.label +
            ' (' +
            fmtSec(res.ms) +
            ') - ' +
            res.detail
        );
      }
    );
  } finally {
    stopProbeBeat();
  }

  writeSummary([...discoveryErrors, ...taskResults], episodeUrl, Date.now() - totalStartedAt);
}

main().catch((err) => {
  clearStatusLine();
  console.warn(ICON_FAIL + ' Aviso no health check dos servidores:', err instanceof Error ? err.message : err);
  if (STRICT) process.exit(1);
});
`;

const result = spawnSync(process.execPath, [tsxCli, '-e', inlineRunner], {
  cwd: rootDir,
  stdio: 'inherit',
  env: process.env,
});

process.exit(strictMode ? (result.status ?? 1) : 0);
