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
import { parseHinataSoulSearchHtml, parseHinataSoulAnimePageHtml } from './src/lib/hinatasoulParser.ts';
import { isSafeExternalHttpUrl } from './src/lib/urlSafety.ts';

const STRICT = ${strictMode ? 'true' : 'false'};
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function readSetCookies(headers) {
  if (typeof headers.getSetCookie === 'function') {
    return headers.getSetCookie().filter(Boolean);
  }
  const single = headers.get('set-cookie');
  return single ? [single] : [];
}

async function fetchHttp(url, options = {}) {
  let currentUrl = url;
  let currentMethod = options.method || 'GET';
  let currentBody = options.body;
  const maxRedirects = options.redirect === 'manual' ? 0 : 4;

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
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 20000);
    let res;
    try {
      res = await fetch(currentUrl, {
        method: currentMethod,
        headers,
        body: currentMethod === 'POST' ? currentBody : undefined,
        redirect: 'manual',
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    if (res.status >= 300 && res.status < 400) {
      if (options.redirect === 'manual') {
        return {
          ok: false,
          status: res.status,
          finalUrl: res.url || currentUrl,
          body: await res.text(),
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
          body: await res.text(),
          setCookies: readSetCookies(res.headers),
        };
      }
      if (res.status !== 307 && res.status !== 308 && currentMethod === 'POST') {
        currentMethod = 'GET';
        currentBody = undefined;
      }
      currentUrl = new URL(loc, currentUrl).href;
      continue;
    }

    return {
      ok: res.ok,
      status: res.status,
      finalUrl: res.url || currentUrl,
      body: await res.text(),
      retryAfter: res.headers.get('retry-after') || undefined,
      setCookies: readSetCookies(res.headers),
      contentType: res.headers.get('content-type') || '',
      contentRange: res.headers.get('content-range') || '',
    };
  }
  throw new Error('Too many redirects');
}

async function probeMedia(streamUrl, format, referer) {
  const isHls = format === 'hls' || /\\.m3u8(?:$|\\?)/i.test(streamUrl);
  const res = await fetchHttp(streamUrl, {
    referer,
    accept: '*/*',
    range: isHls ? undefined : 'bytes=0-2047',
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
      timeoutMs: 20000,
    });
    if (!seg.ok) {
      return { ok: false, detail: 'Segmento 1 HLS falhou: HTTP ' + seg.status };
    }
    return { ok: true, detail: 'HLS HTTP ' + res.status + ' + seg1 HTTP ' + seg.status };
  }
  if (/text\\/html|text\\/plain/i.test(res.contentType || '')) {
    return { ok: false, detail: 'Content-Type não é mídia: ' + res.contentType };
  }
  return {
    ok: true,
    detail: 'MP4 HTTP ' + res.status + ' ' + (res.contentType || '').split(';')[0] + (res.contentRange ? ' ' + res.contentRange : ''),
  };
}

async function checkHinataSoul(results) {
  const startedAt = Date.now();
  try {
    const searchUrl = 'https://www.hinatasoul.com/busca?busca=naruto';
    const searchRes = await fetchHttp(searchUrl, { referer: 'https://www.hinatasoul.com/', timeoutMs: 12000 });
    if (!searchRes.ok) {
      results.push({
        source: 'Hinata Soul',
        label: 'Hinata Soul',
        ok: false,
        ms: Date.now() - startedAt,
        detail: 'Busca respondeu HTTP ' + searchRes.status + ' (possível bloqueio Cloudflare no IP)',
      });
      return;
    }
    const parsedSearch = parseHinataSoulSearchHtml(searchRes.body);
    const firstAnime = parsedSearch.results?.[0];
    if (!firstAnime?.url) {
      results.push({
        source: 'Hinata Soul',
        label: 'Hinata Soul',
        ok: false,
        ms: Date.now() - startedAt,
        detail: 'Nenhum anime encontrado na busca do Hinata Soul',
      });
      return;
    }
    const animeRes = await fetchHttp(firstAnime.url, { referer: 'https://www.hinatasoul.com/', timeoutMs: 12000 });
    const parsedAnime = parseHinataSoulAnimePageHtml(animeRes.body, firstAnime.url);
    const firstEp = parsedAnime.episodes?.[0];
    if (!firstEp?.url) {
      results.push({
        source: 'Hinata Soul',
        label: 'Hinata Soul',
        ok: false,
        ms: Date.now() - startedAt,
        detail: 'Nenhum episódio encontrado na página do Hinata Soul',
      });
      return;
    }
    const resolved = await resolveHinataSoulEmbed(fetchHttp, firstEp.url);
    const stream = resolved.streams?.[0];
    if (resolved.status !== 'resolved' || !stream?.url) {
      results.push({
        source: 'Hinata Soul',
        label: 'Hinata Soul',
        ok: false,
        ms: Date.now() - startedAt,
        detail: resolved.errorMessage || 'Sem stream resolvido',
      });
      return;
    }
    const probe = await probeMedia(stream.url, stream.format, resolved.referer || 'https://www.anitube22.vip/');
    results.push({
      source: 'Hinata Soul',
      label: 'Hinata Soul (' + resolved.streams.map((s) => s.label).join('/') + ')',
      ok: probe.ok,
      ms: Date.now() - startedAt,
      detail: probe.detail,
    });
  } catch (err) {
    results.push({
      source: 'Hinata Soul',
      label: 'Hinata Soul',
      ok: false,
      ms: Date.now() - startedAt,
      detail: err instanceof Error ? err.message : String(err),
    });
  }
}

function writeSummary(results, episodeUrl) {
  const okList = results.filter((r) => r.ok);
  const failList = results.filter((r) => !r.ok);

  console.log('\\n================ STATUS DOS SERVIDORES ================');
  if (episodeUrl) console.log('Episódio TopAnimes:', episodeUrl);
  for (const r of results) {
    const icon = r.ok ? '✅ OK     ' : '⚠️ FALHOU ';
    console.log(icon + '| ' + r.source.padEnd(11) + ' | ' + r.label.padEnd(20) + ' | ' + String(r.ms).padStart(5) + 'ms | ' + r.detail);
  }
  console.log('-------------------------------------------------------');
  console.log('OK (' + okList.length + '): ' + (okList.map((r) => r.label).join(', ') || 'nenhum'));
  if (failList.length > 0) {
    console.log('FALHANDO (' + failList.length + '): ' + failList.map((r) => r.label).join(', '));
  } else {
    console.log('🎉 Todos os ' + results.length + ' servidores estão funcionando!');
  }
  console.log('=======================================================\\n');

  if (process.env.GITHUB_ACTIONS === 'true') {
    for (const r of failList) {
      console.log('::warning title=Servidor com falha: ' + r.label + '::' + r.source + ' / ' + r.label + ' falhou (' + r.detail + ')');
    }
    const summaryPath = process.env.GITHUB_STEP_SUMMARY;
    if (summaryPath) {
      const md = [
        '### Status dos Servidores de Vídeo',
        '',
        episodeUrl ? ('Episódio testado: ' + episodeUrl) : '',
        '',
        '| Status | Fonte | Servidor | Tempo | Detalhes |',
        '| --- | --- | --- | ---: | --- |',
        ...results.map((r) => '| ' + (r.ok ? '✅ OK' : '⚠️ Falhou') + ' | ' + r.source + ' | ' + r.label + ' | ' + r.ms + 'ms | ' + r.detail.replace(/\\|/g, '/') + ' |'),
        '',
        '**Resumo:** ' + okList.length + ' OK, ' + failList.length + ' com falha.',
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
  const results = [];
  let episodeUrl = process.env.TOPANIMES_TEST_EPISODE_URL || '';

  try {
    if (!episodeUrl) {
      console.log('🔎 Buscando episódio mais recente em https://topanimes.org/ ...');
      const homeRes = await fetchHttp('https://topanimes.org/', { referer: 'https://topanimes.org/' });
      if (!homeRes.ok) throw new Error('Homepage do TopAnimes retornou HTTP ' + homeRes.status);
      const home = parseHomeHtml(homeRes.body);
      const firstRelease = home.releases?.[0];
      if (!firstRelease?.url) throw new Error('Nenhum episódio encontrado na homepage do TopAnimes.');
      episodeUrl = firstRelease.url;
    }

    const epRes = await fetchHttp(episodeUrl, { referer: 'https://topanimes.org/' });
    if (!epRes.ok) throw new Error('Página do episódio retornou HTTP ' + epRes.status);
    const ep = parseEpisodePageHtml(epRes.body, episodeUrl);
    if (!ep.options.length) throw new Error('Nenhum servidor listado na página do episódio.');

    for (const opt of ep.options) {
      const startedAt = Date.now();
      try {
        const resolved = await resolveTopAnimesEmbed(fetchHttp, opt.embedUrl, episodeUrl);
        const stream = resolved.streams?.[0];
        if (resolved.status !== 'resolved' || !stream?.url) {
          results.push({
            source: 'TopAnimes',
            label: opt.label,
            ok: false,
            ms: Date.now() - startedAt,
            detail: 'Resolve ' + resolved.status + ': ' + (resolved.errorMessage || 'sem stream'),
          });
          continue;
        }
        const probe = await probeMedia(stream.url, stream.format, resolved.referer || episodeUrl);
        results.push({
          source: 'TopAnimes',
          label: opt.label,
          ok: probe.ok,
          ms: Date.now() - startedAt,
          detail: probe.detail,
        });
      } catch (err) {
        results.push({
          source: 'TopAnimes',
          label: opt.label,
          ok: false,
          ms: Date.now() - startedAt,
          detail: err instanceof Error ? err.message : String(err),
        });
      }
    }
  } catch (err) {
    results.push({
      source: 'TopAnimes',
      label: 'TopAnimes (descoberta)',
      ok: false,
      ms: 0,
      detail: err instanceof Error ? err.message : String(err),
    });
  }

  await checkHinataSoul(results);
  writeSummary(results, episodeUrl);
}

main().catch((err) => {
  console.warn('⚠️ Aviso no health check dos servidores:', err instanceof Error ? err.message : err);
  if (STRICT) process.exit(1);
});
`;

const result = spawnSync(process.execPath, [tsxCli, '-e', inlineRunner], {
  cwd: rootDir,
  stdio: 'inherit',
  env: process.env,
});

process.exit(strictMode ? (result.status ?? 1) : 0);
