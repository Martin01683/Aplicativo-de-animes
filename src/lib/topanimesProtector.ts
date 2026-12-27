import type { HttpFetcher, HttpFetchOptions, HttpFetchResult } from './httpTypes.ts';
import {
  isSafeExternalHttpUrl,
  isTopAnimesUrl,
  toLiveTopAnimesUrl,
  unwrapAvisoUrl,
} from './urlSafety.ts';

const TOPANIMES_DEFAULT_ORIGIN = 'https://topanimes.org';

const METILINK_HOST_RE = /(?:^|\.)metilinksemvoce\.site$/i;
const METILINK_PATH_RE = /\/topanimes\.php$/i;
// The protector keeps changing domain (subsbr.net, then formadeganhardinheiro.net...): the known ones
// by name, and any new mirror by its own link (/topanimeshd.php?token=mp1.…).
const PROTECTOR_HOST_RE = /(?:^|\.)(?:subsbr\.net|formadeganhardinheiro\.net)$/i;
const PROTECTOR_PATH_RE = /\/topanimes(?:hd)?\.php$/i;
const PROTECTOR_TOKEN_RE = /^mp1\./i;
const PROPLAYER_PATH_RE = /^\/player\.php$/i;

const TAP_INLINE_CACHE_TTL_MS = 90 * 60 * 1000;
const TAP_INLINE_CACHE_MAX = 120;
const TAP_SERIES_TPL_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const TAP_SERIES_TPL_MAX = 200;

export interface TapEpisodeIssueConfig {
  episode: string;
  nonce: string;
  ajaxUrl: string;
}

export interface TapEpisodeButton {
  num: string;
  label: string;
}

export interface TapSecureEmbedParams {
  ajaxUrl: string;
  episode: string;
  num: string;
  nonce: string;
  epPath?: string;
  serverName?: string;
  coverUrl?: string;
}

export interface MetilinkChallenge {
  challengeUrl: string;
  delayMs: number;
}

export interface SubsbrUnlockInfo {
  unlockUrl: string;
  directProplayerUrl: string;
  waitSec: number;
}

export interface EpisodePathInfo {
  seriesSlug: string;
  episodeNum: number;
}

export interface AntivirusSeriesTemplate {
  baseEmbedUrl: string;
  idPrefix: string;
  idSuffix: string;
  padLength: number;
}

export interface AntivirusCsrfSignRequest {
  videoId: string;
  csrfToken: string;
  phpEndpoint: string;
  signUrl: string;
}

export interface TapProtectorResolution {
  embedUrl: string;
  proplayerUrl: string;
  preSignedStreamUrl?: string;
  fromCache?: boolean;
  fromTemplate?: boolean;
}

const NAMED_HTML_ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&nbsp;': ' ',
  '&ndash;': '–',
  '&mdash;': '—',
};

export function decodeHtmlEntitiesDeep(input: string): string {
  let out = String(input || '');
  for (let pass = 0; pass < 3; pass += 1) {
    const prev = out;
    out = out
      .replace(/&(amp|lt|gt|quot|apos|nbsp|ndash|mdash|#39);/gi, (m) => {
        const hit = NAMED_HTML_ENTITIES[m.toLowerCase()];
        return hit !== undefined ? hit : m;
      })
      .replace(/&#(\d+);/g, (_, numStr: string) => {
        const code = Number.parseInt(numStr, 10);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : _;
      })
      .replace(/&#x([0-9a-f]+);/gi, (_, hexStr: string) => {
        const code = Number.parseInt(hexStr, 16);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : _;
      });
    if (out === prev) break;
  }
  return out;
}

function hostOf(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.toLowerCase();
  } catch {
    return '';
  }
}

/** The intermediary before the protector: metilinksemvoce.site, or any mirror of its /topanimes.php?go= link. */
export function isMetilinkHostUrl(rawUrl: string): boolean {
  if (METILINK_HOST_RE.test(hostOf(rawUrl))) return true;
  if (!rawUrl || isTopAnimesUrl(rawUrl)) return false;
  try {
    const parsed = new URL(rawUrl);
    return METILINK_PATH_RE.test(parsed.pathname) && Boolean(parsed.searchParams.get('go'));
  } catch {
    return false;
  }
}

/** The protector with the timer ("CONTINUAR PARA O PLAYER"), on whatever domain it moved to. */
export function isProtectorStageUrl(rawUrl: string): boolean {
  if (!rawUrl || isTopAnimesUrl(rawUrl)) return false;
  try {
    const parsed = new URL(rawUrl);
    if (PROTECTOR_HOST_RE.test(parsed.hostname)) return true;
    const token = parsed.searchParams.get('token') || '';
    if (PROTECTOR_TOKEN_RE.test(token)) return true;
    return (
      PROTECTOR_PATH_RE.test(parsed.pathname) &&
      (Boolean(token) || parsed.searchParams.has('xbr_origin'))
    );
  } catch {
    return false;
  }
}

export function isTopAnimesProPlayerUrl(rawUrl: string): boolean {
  if (!isTopAnimesUrl(rawUrl)) return false;
  try {
    return PROPLAYER_PATH_RE.test(new URL(rawUrl).pathname);
  } catch {
    return false;
  }
}

export function parseTapEpisodeIssueScript(
  html: string,
  pageUrl = `${TOPANIMES_DEFAULT_ORIGIN}/`
): TapEpisodeIssueConfig | null {
  if (!html || !html.includes('tap_secure_issue')) return null;

  // Prefer scoping near `tap_secure_issue` so unrelated WP nonces don't interfere
  const idx = html.indexOf('tap_secure_issue');
  const slice = html.slice(Math.max(0, idx - 400), Math.min(html.length, idx + 1400));

  const epMatch =
    slice.match(/\bepisode\s*:\s*["'](\d+)["']/i) ||
    slice.match(/\.set\(\s*["']episode["']\s*,\s*["'](\d+)["']\s*\)/i);
  const nonceMatch =
    slice.match(/\bnonce\s*:\s*["']([a-zA-Z0-9_-]{4,})["']/i) ||
    slice.match(/\.set\(\s*["']nonce["']\s*,\s*["']([a-zA-Z0-9_-]{4,})["']\s*\)/i);
  if (!epMatch?.[1] || !nonceMatch?.[1]) return null;

  const fetchMatch = slice.match(/\bfetch\s*\(\s*["']([^"']+)["']/i);
  const rawAjax = fetchMatch?.[1]
    ? fetchMatch[1].replace(/\\\//g, '/').replace(/\\u0026/gi, '&')
    : '/wp-admin/admin-ajax.php';

  let ajaxUrl = `${TOPANIMES_DEFAULT_ORIGIN}/wp-admin/admin-ajax.php`;
  try {
    const resolved = new URL(rawAjax, toLiveTopAnimesUrl(pageUrl) || `${TOPANIMES_DEFAULT_ORIGIN}/`).href;
    const live = toLiveTopAnimesUrl(resolved);
    if (isTopAnimesUrl(live) && isSafeExternalHttpUrl(live)) {
      ajaxUrl = live;
    }
  } catch {
    // keep default ajaxUrl
  }

  return {
    episode: epMatch[1],
    nonce: nonceMatch[1],
    ajaxUrl,
  };
}

export function extractTapEpisodeButtons(html: string): TapEpisodeButton[] {
  if (!html || !html.includes('tap-open')) return [];
  const results: TapEpisodeButton[] = [];
  const seen = new Set<string>();
  const btnRe = /<button\b([^>]*)>([\s\S]*?)<\/button>/gi;
  let match: RegExpExecArray | null;

  while ((match = btnRe.exec(html)) !== null) {
    const attrs = match[1] || '';
    if (!/\bclass\s*=\s*["'][^"']*\btap-open\b[^"']*["']/i.test(attrs)) continue;
    const numMatch = attrs.match(/\bdata-num\s*=\s*["']?([^"'\s>]+)["']?/i);
    const num = (numMatch?.[1] || '').trim();
    if (!num || seen.has(num)) continue;
    seen.add(num);

    const rawText = decodeHtmlEntitiesDeep((match[2] || '').replace(/<[^>]+>/g, ' '))
      .replace(/\s+/g, ' ')
      .replace(/^[•●▪▸►▶\s-]+/, '')
      .trim();

    results.push({
      num,
      label: rawText || `Servidor ${num}`,
    });
  }

  return results;
}

export function buildTapSecureEmbedUrl(params: TapSecureEmbedParams): string {
  const base =
    params.ajaxUrl && isTopAnimesUrl(params.ajaxUrl)
      ? toLiveTopAnimesUrl(params.ajaxUrl)
      : `${TOPANIMES_DEFAULT_ORIGIN}/wp-admin/admin-ajax.php`;
  const u = new URL(base);
  u.search = '';
  u.searchParams.set('action', 'tap_secure_issue');
  u.searchParams.set('episode', params.episode);
  u.searchParams.set('num', params.num);
  u.searchParams.set('nonce', params.nonce);
  if (params.epPath) u.searchParams.set('epPath', params.epPath);
  if (params.serverName) u.searchParams.set('server', params.serverName);
  if (params.coverUrl && isSafeExternalHttpUrl(params.coverUrl)) {
    u.searchParams.set('cover', params.coverUrl);
  }
  return u.href;
}

export function parseTapSecureEmbedUrl(rawUrl: string): TapSecureEmbedParams | null {
  if (!rawUrl || !isTopAnimesUrl(rawUrl)) return null;
  try {
    const u = new URL(rawUrl);
    if (u.searchParams.get('action') !== 'tap_secure_issue') return null;
    const episode = (u.searchParams.get('episode') || '').trim();
    const num = (u.searchParams.get('num') || '').trim();
    const nonce = (u.searchParams.get('nonce') || '').trim();
    if (!episode || !num || !nonce) return null;

    const ajaxBase = toLiveTopAnimesUrl(`${u.origin}${u.pathname}`);
    if (!isTopAnimesUrl(ajaxBase) || !isSafeExternalHttpUrl(ajaxBase)) return null;

    const epPath = (u.searchParams.get('epPath') || '').trim() || undefined;
    const serverName = (u.searchParams.get('server') || '').trim() || undefined;
    const rawCover = (u.searchParams.get('cover') || '').trim();
    const coverUrl = rawCover && isSafeExternalHttpUrl(rawCover) ? rawCover : undefined;

    return {
      ajaxUrl: ajaxBase,
      episode,
      num,
      nonce,
      epPath,
      serverName,
      coverUrl,
    };
  } catch {
    return null;
  }
}

export function isTapSecureEmbedUrl(rawUrl: string): boolean {
  return parseTapSecureEmbedUrl(rawUrl) !== null;
}

export function isTapProtectorUrl(rawUrl: string): boolean {
  return (
    isTapSecureEmbedUrl(rawUrl) ||
    isMetilinkHostUrl(rawUrl) ||
    isProtectorStageUrl(rawUrl) ||
    isTopAnimesProPlayerUrl(rawUrl)
  );
}

// ── Lightweight Cookie Jar (works identically in Node.js & Capacitor Android) ──

function normalizeCookieDomain(host: string): string {
  return host.trim().toLowerCase().replace(/^\.+/, '');
}

function cookieDomainMatches(requestHost: string, cookieDomain: string): boolean {
  const req = normalizeCookieDomain(requestHost);
  const dom = normalizeCookieDomain(cookieDomain);
  if (!req || !dom) return false;
  return req === dom || req.endsWith(`.${dom}`);
}

export class InMemoryCookieJar {
  // domain -> (cookieName -> cookieValue)
  private readonly store = new Map<string, Map<string, string>>();

  storeFromSetCookies(requestUrl: string, setCookies: readonly string[] | undefined): void {
    if (!setCookies?.length) return;
    const reqHost = hostOf(requestUrl);
    if (!reqHost) return;

    for (const rawHeader of setCookies) {
      if (!rawHeader) continue;
      const parts = rawHeader.split(';').map((p) => p.trim());
      const first = parts[0] || '';
      const eq = first.indexOf('=');
      if (eq <= 0) continue;

      const name = first.slice(0, eq).trim();
      const value = first.slice(eq + 1).trim();
      if (!name) continue;

      let domain = reqHost;
      let expired = false;
      for (let i = 1; i < parts.length; i += 1) {
        const attr = parts[i];
        const aEq = attr.indexOf('=');
        const aKey = (aEq > 0 ? attr.slice(0, aEq) : attr).trim().toLowerCase();
        const aVal = aEq > 0 ? attr.slice(aEq + 1).trim() : '';
        if (aKey === 'domain' && aVal) {
          const cleanDom = normalizeCookieDomain(aVal);
          if (cookieDomainMatches(reqHost, cleanDom)) {
            domain = cleanDom;
          }
        } else if (aKey === 'max-age') {
          const sec = Number.parseInt(aVal, 10);
          if (Number.isFinite(sec) && sec <= 0) expired = true;
        }
      }

      if (expired || !value) {
        const map = this.store.get(domain);
        if (map) {
          map.delete(name);
          if (map.size === 0) this.store.delete(domain);
        }
        continue;
      }

      let map = this.store.get(domain);
      if (!map) {
        map = new Map<string, string>();
        this.store.set(domain, map);
      }
      map.set(name, value);
    }
  }

  getCookieHeader(requestUrl: string): string {
    const reqHost = hostOf(requestUrl);
    if (!reqHost) return '';
    const merged = new Map<string, string>();
    for (const [domain, cookies] of this.store.entries()) {
      if (!cookieDomainMatches(reqHost, domain)) continue;
      for (const [name, value] of cookies.entries()) {
        merged.set(name, value);
      }
    }
    if (merged.size === 0) return '';
    return Array.from(merged.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }

  hasCookie(requestUrl: string, cookieName: string): boolean {
    const reqHost = hostOf(requestUrl);
    if (!reqHost) return false;
    for (const [domain, cookies] of this.store.entries()) {
      if (!cookieDomainMatches(reqHost, domain)) continue;
      if (cookies.has(cookieName)) return true;
    }
    return false;
  }

  getCookieValue(requestUrl: string, cookieName: string): string | undefined {
    const reqHost = hostOf(requestUrl);
    if (!reqHost) return undefined;
    for (const [domain, cookies] of this.store.entries()) {
      if (!cookieDomainMatches(reqHost, domain)) continue;
      const val = cookies.get(cookieName);
      if (val !== undefined) return val;
    }
    return undefined;
  }

  setCookie(domain: string, name: string, value: string): void {
    const cleanDom = normalizeCookieDomain(domain);
    if (!cleanDom || !name || !value) return;
    let map = this.store.get(cleanDom);
    if (!map) {
      map = new Map<string, string>();
      this.store.set(cleanDom, map);
    }
    map.set(name, value);
  }

  clear(): void {
    this.store.clear();
  }
}

// Persistent non-session cookies reused across runs so the verified cookie speeds up later calls
// without ever sharing mutable PHPSESSID across concurrent protector runs.
const SHARED_PERSISTENT_COOKIES = new InMemoryCookieJar();
const SHAREABLE_COOKIE_NAMES = new Set(['xbr_mp_verified_v1']);

// The protector makes a first visit wait 30 s, and only 10 s when the browser already carries this cookie.
const PROTECTOR_TIMER_COOKIE = 'mr_jmg_timer24h';

function seedRunJarFromShared(jar: InMemoryCookieJar): void {
  const metiVal = SHARED_PERSISTENT_COOKIES.getCookieValue(
    'https://www.metilinksemvoce.site/',
    'xbr_mp_verified_v1'
  );
  if (metiVal) jar.setCookie('metilinksemvoce.site', 'xbr_mp_verified_v1', metiVal);
}

function persistShareableCookies(requestUrl: string, setCookies: readonly string[] | undefined): void {
  if (!setCookies?.length) return;
  const filtered = setCookies.filter((raw) => {
    const name = raw.split('=')[0]?.trim() || '';
    return SHAREABLE_COOKIE_NAMES.has(name);
  });
  if (filtered.length > 0) {
    SHARED_PERSISTENT_COOKIES.storeFromSetCookies(requestUrl, filtered);
  }
}

// ── Protector Page Parsers ───────────────────────────────────────────────────

export function parseMetilinkChallenge(html: string, baseUrl: string): MetilinkChallenge | null {
  if (!html || !html.includes('__mpc')) return null;
  const baseMatch = html.match(/\bconst\s+base\s*=\s*(["'])((?:\\.|(?!\1)[^\\])+)\1/);
  if (!baseMatch?.[2]) return null;

  const rawBase = baseMatch[2]
    .replace(/\\u0026/gi, '&')
    .replace(/\\\//g, '/')
    .replace(/&amp;/gi, '&');
  if (!rawBase.includes('__mpc')) return null;

  const sep = rawBase.includes('?') ? '&' : '?';
  let challengeUrl: string;
  try {
    challengeUrl = new URL(`${rawBase}${sep}__mpc_evt=1&__mpc_wd=0`, baseUrl).href;
  } catch {
    return null;
  }
  if (!isSafeExternalHttpUrl(challengeUrl)) return null;

  const delayMatch = html.match(/\bconst\s+delay\s*=\s*(\d+)/);
  const parsedDelay = delayMatch ? Number.parseInt(delayMatch[1], 10) : 2000;
  const delayMs = Number.isFinite(parsedDelay) ? Math.min(8000, Math.max(500, parsedDelay)) : 2000;
  return { challengeUrl, delayMs };
}

export function extractMetilinkDestination(html: string, baseUrl: string): string {
  if (!html) return '';

  const unwrapBridge = (raw: string): string => {
    const cleaned = decodeHtmlEntitiesDeep(String(raw || '').trim())
      .replace(/\\u0026/gi, '&')
      .replace(/\\\//g, '/');
    if (!cleaned) return '';
    try {
      const parsed = new URL(cleaned, baseUrl);
      if (/\/bridge\.php$/i.test(parsed.pathname)) {
        const inner = parsed.searchParams.get('u');
        if (inner && isSafeExternalHttpUrl(inner)) return inner;
      }
      return isSafeExternalHttpUrl(parsed.href) ? parsed.href : '';
    } catch {
      return '';
    }
  };

  const jsMatch = html.match(
    /\b(?:var|let|const)\s+destination\s*=\s*(["'])((?:\\.|(?!\1)[^\\])+)\1/i
  );
  if (jsMatch?.[2]) {
    const u = unwrapBridge(jsMatch[2]);
    if (u) return u;
  }

  const metaMatch = html.match(
    /<meta[^>]+http-equiv\s*=\s*["']?refresh["']?[^>]+content\s*=\s*["'][^"']*url=([^"'>\s]+)/i
  );
  if (metaMatch?.[1]) {
    const u = unwrapBridge(metaMatch[1]);
    if (u) return u;
  }

  const bridgeMatch = html.match(/\/bridge\.php\?u=([^"'\s<>]+)/i);
  if (bridgeMatch?.[1]) {
    const u = unwrapBridge(`/bridge.php?u=${bridgeMatch[1]}`);
    if (u) return u;
  }

  return '';
}

export function extractSubsbrUnlockInfo(html: string, pageUrl: string): SubsbrUnlockInfo | null {
  let origin = 'https://subsbr.net';
  let urlToken = '';
  let urlEndpointPath = '/topanimeshd.php';
  try {
    const parsed = new URL(pageUrl);
    origin = parsed.origin;
    urlToken = parsed.searchParams.get('token') || '';
    if (/\.php$/i.test(parsed.pathname)) urlEndpointPath = parsed.pathname;
  } catch {
    // keep defaults
  }

  const directMatch = (html || '').match(
    /https?:\/\/(?:www\.)?topanimes\.(?:org|net)\/player\.php\?[^"'\s<>]+/i
  );
  const directProplayerUrl = directMatch ? decodeHtmlEntitiesDeep(directMatch[0]) : '';

  const endpointMatch = (html || '').match(
    /new\s+URL\(\s*['"]([^'"]+\.php)['"]\s*,\s*location\.origin\s*\)/i
  );
  const endpointPath = endpointMatch?.[1] || urlEndpointPath;

  const tokenMatch = (html || '').match(
    /searchParams\.set\(\s*['"]token['"]\s*,\s*["']([^"']{16,})["']\s*\)/i
  );
  const token = tokenMatch?.[1] || urlToken;

  const waitMatch = (html || '').match(
    /\bconst\s+total\s*=\s*Math\.max\(\s*0\s*,\s*parseInt\(\s*['"](\d+)['"]/i
  );
  const parsedWait = waitMatch ? Number.parseInt(waitMatch[1], 10) : 10;
  const waitSec = Number.isFinite(parsedWait) ? Math.min(60, Math.max(0, parsedWait)) : 10;

  let unlockUrl = '';
  if (token) {
    try {
      const u = new URL(endpointPath, origin);
      u.searchParams.set('token', token);
      u.searchParams.set('unlock', '1');
      if (isSafeExternalHttpUrl(u.href)) {
        unlockUrl = u.href;
      }
    } catch {
      // ignore invalid URL
    }
  }

  if (!unlockUrl && !directProplayerUrl) return null;
  return { unlockUrl, directProplayerUrl, waitSec };
}

export function extractProPlayerIframeSrc(html: string, baseUrl: string): string {
  if (!html) return '';
  const m1 = html.match(
    /<iframe\b[^>]*\bid\s*=\s*["']ppFrame["'][^>]*\bsrc\s*=\s*["']([^"']+)["']/i
  );
  const m2 = html.match(
    /<iframe\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*\bid\s*=\s*["']ppFrame["']/i
  );
  const raw = m1?.[1] || m2?.[1] || '';
  if (!raw) return '';

  const decoded = decodeHtmlEntitiesDeep(raw).trim();
  try {
    const resolved = new URL(decoded, baseUrl).href;
    const unwrapped = unwrapAvisoUrl(resolved) || resolved;
    return isSafeExternalHttpUrl(unwrapped) ? unwrapped : '';
  } catch {
    return '';
  }
}

export function extractAntivirusCsrfSignRequest(
  html: string,
  embedUrl: string
): AntivirusCsrfSignRequest | null {
  if (!html || !embedUrl) return null;
  const csrfMatch = html.match(/\bcsrfToken\s*=\s*["']([a-f0-9]{8,})["']/i);
  const phpMatch = html.match(/\bfetch\s*\(\s*["']([^"']+\.php)\?id=/i);
  if (!csrfMatch?.[1] || !phpMatch?.[1]) return null;

  try {
    const parsedEmbed = new URL(embedUrl);
    const videoId = (parsedEmbed.searchParams.get('id') || '').trim();
    if (!videoId) return null;

    const phpEndpoint = phpMatch[1].trim();
    const resolvedSign = new URL(
      `${phpEndpoint}?id=${encodeURIComponent(videoId)}&csrf=${encodeURIComponent(csrfMatch[1])}`,
      parsedEmbed.href
    );
    // Security: signing endpoint must stay on the same origin as the embed page
    if (resolvedSign.origin !== parsedEmbed.origin) return null;
    if (!isSafeExternalHttpUrl(resolvedSign.href)) return null;

    return {
      videoId,
      csrfToken: csrfMatch[1],
      phpEndpoint,
      signUrl: resolvedSign.href,
    };
  } catch {
    return null;
  }
}

// ── Antivirus2 Series Template Learning (0s protector bypass) ────────────────

export function parseEpisodePathInfo(pathname: string): EpisodePathInfo | null {
  const clean = String(pathname || '')
    .trim()
    .replace(/[?#].*$/, '')
    .replace(/\/+$/, '');
  const m = clean.match(/\/episodio\/(.+?)-(?:episodio|ep)-0*(\d+)(?:-[a-z0-9-]+)?$/i);
  if (!m?.[1] || !m?.[2]) return null;
  const seriesSlug = m[1].toLowerCase().trim();
  const episodeNum = Number.parseInt(m[2], 10);
  if (!seriesSlug || !Number.isFinite(episodeNum) || episodeNum <= 0) return null;
  return { seriesSlug, episodeNum };
}

export function extractAntivirusSeriesTemplate(
  embedUrl: string,
  episodeNum: number
): AntivirusSeriesTemplate | null {
  if (!embedUrl || !Number.isFinite(episodeNum) || episodeNum <= 0) return null;
  let parsed: URL;
  try {
    parsed = new URL(embedUrl);
  } catch {
    return null;
  }
  if (!/\/antivirus2\//i.test(parsed.pathname)) return null;
  const idVal = parsed.searchParams.get('id');
  if (!idVal || !idVal.includes('/')) return null;

  const segments = idVal.split('/');
  let matchIdx = -1;
  let matchedDigits = '';
  let matchedRest = '';

  for (let i = segments.length - 1; i >= 0; i -= 1) {
    const seg = segments[i];
    if (/\.[a-z0-9]{2,5}$/i.test(seg)) continue;
    const sm = seg.match(/^(\d+)(-[a-z0-9_-]+)?$/i);
    if (!sm) continue;
    const numVal = Number.parseInt(sm[1], 10);
    if (numVal === episodeNum) {
      matchIdx = i;
      matchedDigits = sm[1];
      matchedRest = sm[2] || '';
      break;
    }
  }
  if (matchIdx < 1) return null;

  const idPrefix = `${segments.slice(0, matchIdx).join('/')}/`;
  const tailSegments = segments.slice(matchIdx + 1).join('/');
  const idSuffix = matchedRest + (tailSegments ? `/${tailSegments}` : '');
  const padLength =
    matchedDigits.length > 1 && matchedDigits.startsWith('0') ? matchedDigits.length : 0;

  return {
    baseEmbedUrl: `${parsed.origin}${parsed.pathname}`,
    idPrefix,
    idSuffix,
    padLength,
  };
}

export function buildEpisodeEmbedFromTemplate(
  template: AntivirusSeriesTemplate,
  targetEpisodeNum: number,
  coverUrl?: string
): string {
  if (
    !template?.baseEmbedUrl ||
    !Number.isFinite(targetEpisodeNum) ||
    targetEpisodeNum <= 0
  ) {
    return '';
  }
  const epStr =
    template.padLength > 1
      ? String(targetEpisodeNum).padStart(template.padLength, '0')
      : String(targetEpisodeNum);
  const idParam = `${template.idPrefix}${epStr}${template.idSuffix}`;
  const cover = String(coverUrl || '').trim();
  return cover && isSafeExternalHttpUrl(cover)
    ? `${template.baseEmbedUrl}?id=${idParam}&img=${encodeURIComponent(cover)}`
    : `${template.baseEmbedUrl}?id=${idParam}`;
}

// ── In-Memory Caches & Coalescing ────────────────────────────────────────────

interface CachedTapInlineEntry {
  embedUrl: string;
  proplayerUrl: string;
  savedAt: number;
}

interface CachedSeriesTemplateEntry extends AntivirusSeriesTemplate {
  savedAt: number;
}

const tapInlineCache = new Map<string, CachedTapInlineEntry>();
const tapSeriesTemplateCache = new Map<string, CachedSeriesTemplateEntry>();
const tapInFlight = new Map<string, Promise<TapProtectorResolution | null>>();

function readTapInlineCache(key: string): CachedTapInlineEntry | null {
  const hit = tapInlineCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.savedAt > TAP_INLINE_CACHE_TTL_MS) {
    tapInlineCache.delete(key);
    return null;
  }
  return hit;
}

function saveTapInlineCache(key: string, embedUrl: string, proplayerUrl: string): void {
  if (tapInlineCache.has(key)) {
    tapInlineCache.delete(key);
  } else if (tapInlineCache.size >= TAP_INLINE_CACHE_MAX) {
    const oldest = tapInlineCache.keys().next().value;
    if (oldest !== undefined) tapInlineCache.delete(oldest);
  }
  tapInlineCache.set(key, { embedUrl, proplayerUrl, savedAt: Date.now() });
}

export function readAntivirusSeriesTemplate(
  seriesSlug: string,
  serverNum: string
): AntivirusSeriesTemplate | null {
  const key = `${seriesSlug}:${serverNum}`;
  const hit =
    tapSeriesTemplateCache.get(key) ||
    (String(serverNum) === '1' ? tapSeriesTemplateCache.get(`${seriesSlug}:*`) : undefined);
  if (!hit) return null;
  if (Date.now() - hit.savedAt > TAP_SERIES_TPL_TTL_MS) {
    tapSeriesTemplateCache.delete(key);
    return null;
  }
  return {
    baseEmbedUrl: hit.baseEmbedUrl,
    idPrefix: hit.idPrefix,
    idSuffix: hit.idSuffix,
    padLength: hit.padLength,
  };
}

export function saveAntivirusSeriesTemplate(
  seriesSlug: string,
  serverNum: string,
  template: AntivirusSeriesTemplate
): void {
  if (!seriesSlug || !template?.baseEmbedUrl) return;
  const entry: CachedSeriesTemplateEntry = { ...template, savedAt: Date.now() };
  const key = `${seriesSlug}:${serverNum}`;
  if (tapSeriesTemplateCache.has(key)) {
    tapSeriesTemplateCache.delete(key);
  } else if (tapSeriesTemplateCache.size >= TAP_SERIES_TPL_MAX) {
    const oldest = tapSeriesTemplateCache.keys().next().value;
    if (oldest !== undefined) tapSeriesTemplateCache.delete(oldest);
  }
  tapSeriesTemplateCache.set(key, entry);
  if (String(serverNum) === '1') {
    tapSeriesTemplateCache.set(`${seriesSlug}:*`, entry);
  }
}

export function clearTapProtectorCaches(): void {
  tapInlineCache.clear();
  tapSeriesTemplateCache.clear();
  tapInFlight.clear();
  SHARED_PERSISTENT_COOKIES.clear();
}

// ── Network Helpers with Cookie Jar & Manual Redirect Following ──────────────

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));

const VIDEO_NO_LONGER_WANTED = 'Preparação do vídeo cancelada.';

/** The same fetcher, which asks nothing else once the video is no longer wanted. */
export function fetchWhileWanted(fetchHttp: HttpFetcher, signal?: AbortSignal): HttpFetcher {
  if (!signal) return fetchHttp;
  return async (url, options) => {
    if (signal.aborted) throw new Error(VIDEO_NO_LONGER_WANTED);
    return fetchHttp(url, options);
  };
}

/** Waits what the site asks for, but stops as soon as the video is no longer wanted. */
function sleepWhileWanted(
  sleepFn: (ms: number) => Promise<void>,
  ms: number,
  signal: AbortSignal | undefined
): Promise<void> {
  if (!signal) return sleepFn(ms);
  return new Promise((resolve, reject) => {
    const stop = () => reject(new Error(VIDEO_NO_LONGER_WANTED));
    if (signal.aborted) {
      stop();
      return;
    }
    signal.addEventListener('abort', stop, { once: true });
    sleepFn(ms)
      .then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', stop));
  });
}

async function fetchWithCookieJar(
  fetchHttp: HttpFetcher,
  jar: InMemoryCookieJar,
  url: string,
  options: HttpFetchOptions & { maxRedirects?: number } = {}
): Promise<HttpFetchResult> {
  const maxHops = options.maxRedirects ?? 5;
  let currentUrl = url;
  let currentMethod = options.method || 'GET';
  let currentBody = currentMethod === 'POST' ? options.body : undefined;
  let currentReferer = options.referer;

  for (let hop = 0; hop <= maxHops; hop += 1) {
    if (!isSafeExternalHttpUrl(currentUrl)) {
      throw new Error('URL bloqueada por segurança durante a liberação do servidor.');
    }
    const cookieHeader = jar.getCookieHeader(currentUrl);
    const mergedHeaders: Record<string, string> = {
      ...(options.headers || {}),
      ...(cookieHeader ? { Cookie: cookieHeader } : {}),
    };

    const res = await fetchHttp(currentUrl, {
      ...options,
      method: currentMethod,
      body: currentBody,
      referer: currentReferer,
      headers: mergedHeaders,
      redirect: 'manual',
    });

    jar.storeFromSetCookies(currentUrl, res.setCookies);
    persistShareableCookies(currentUrl, res.setCookies);

    if (res.status >= 300 && res.status < 400 && res.location) {
      const nextUrl = new URL(res.location, currentUrl).href;
      if (!isSafeExternalHttpUrl(nextUrl)) {
        throw new Error('Redirecionamento bloqueado por segurança.');
      }
      if (res.status !== 307 && res.status !== 308 && currentMethod === 'POST') {
        currentMethod = 'GET';
        currentBody = undefined;
      }
      currentReferer = currentUrl;
      currentUrl = nextUrl;
      continue;
    }

    return {
      ...res,
      finalUrl: res.finalUrl || currentUrl,
    };
  }

  throw new Error('Excesso de redirecionamentos ao liberar o servidor.');
}

export function looksLikeHtmlOrXmlErrorPayload(body: string | undefined): boolean {
  const sample = String(body || '').slice(0, 512).trimStart();
  if (!sample) return false;
  if (/^(?:<!doctype\s+html\b|<html\b|<head\b|<body\b|<\?xml\b|<error\b)/i.test(sample)) {
    return true;
  }
  return /<title\b[^>]*>[\s\S]*?<\/title>/i.test(sample) || /<(?:Code|Error)>(?:NoSuchKey|AccessDenied)/i.test(sample);
}

/**
 * Verifies that an antivirus2-signed media URL (HLS `.m3u8` or direct MP4) actually serves
 * playable media rather than HTTP 404/XML errors or HLS playlists pointing to dead/parked HTML hosts.
 */
export async function verifyAntivirusSignedMedia(
  fetchHttp: HttpFetcher,
  signedUrl: string,
  referer: string
): Promise<{ ok: boolean; reason?: string }> {
  if (!isSafeExternalHttpUrl(signedUrl)) {
    return { ok: false, reason: 'URL de vídeo inválida retornada pelo servidor.' };
  }

  const isHls = /\.m3u8(?:$|\?)/i.test(signedUrl);
  try {
    if (isHls) {
      let playlistUrl = signedUrl;
      let firstEntryUrl = '';

      for (let hop = 0; hop < 2; hop += 1) {
        const playlistRes = await fetchHttp(playlistUrl, {
          referer,
          accept: '*/*',
          timeoutMs: 8000,
        });
        if (!playlistRes.ok) {
          return {
            ok: false,
            reason: `Playlist HLS indisponível no provedor (HTTP ${playlistRes.status}).`,
          };
        }
        if (!playlistRes.body.includes('#EXTM3U')) {
          return { ok: false, reason: 'Playlist HLS inválida retornada pelo provedor.' };
        }
        const firstLine = playlistRes.body
          .split(/\r?\n/)
          .map((line) => line.trim())
          .find((line) => line.length > 0 && !line.startsWith('#'));
        if (!firstLine) {
          return { ok: false, reason: 'Playlist HLS sem segmentos de vídeo no provedor.' };
        }
        const resolvedEntry = new URL(firstLine, playlistRes.finalUrl || playlistUrl).href;
        if (!isSafeExternalHttpUrl(resolvedEntry)) {
          return { ok: false, reason: 'Segmento HLS bloqueado ou inválido no provedor.' };
        }
        if (/\.m3u8(?:$|\?)/i.test(resolvedEntry) && hop === 0) {
          playlistUrl = resolvedEntry;
          continue;
        }
        firstEntryUrl = resolvedEntry;
        break;
      }

      if (!firstEntryUrl) {
        return { ok: false, reason: 'Playlist HLS sem segmentos de vídeo no provedor.' };
      }

      const segRes = await fetchHttp(firstEntryUrl, {
        referer,
        accept: '*/*',
        range: 'bytes=0-511',
        timeoutMs: 8000,
      });
      if (!segRes.ok) {
        return {
          ok: false,
          reason: `Segmentos de vídeo indisponíveis no provedor (HTTP ${segRes.status}).`,
        };
      }
      if (looksLikeHtmlOrXmlErrorPayload(segRes.body)) {
        return {
          ok: false,
          reason: 'Os segmentos de vídeo deste servidor estão fora do ar no provedor.',
        };
      }
      return { ok: true };
    }

    const mediaRes = await fetchHttp(signedUrl, {
      referer,
      accept: '*/*',
      range: 'bytes=0-511',
      timeoutMs: 8000,
    });
    if (!mediaRes.ok) {
      return {
        ok: false,
        reason: `Arquivo de vídeo indisponível no provedor (HTTP ${mediaRes.status}).`,
      };
    }
    if (looksLikeHtmlOrXmlErrorPayload(mediaRes.body)) {
      return {
        ok: false,
        reason: 'O vídeo deste servidor está fora do ar no provedor.',
      };
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: 'Falha ao verificar a disponibilidade do vídeo no provedor.' };
  }
}

async function verifyPredictedAntivirusEmbed(
  fetchHttp: HttpFetcher,
  embedUrl: string
): Promise<{ ok: boolean; streamUrl?: string }> {
  try {
    const parsed = new URL(embedUrl);
    if (!isTopAnimesUrl(parsed.href) || !parsed.searchParams.get('id')) {
      return { ok: false };
    }
    const pageRes = await fetchHttp(parsed.href, {
      referer: `${parsed.origin}/`,
      timeoutMs: 8000,
    });
    if (!pageRes.ok) return { ok: false };

    const csrfReq = extractAntivirusCsrfSignRequest(pageRes.body, pageRes.finalUrl || parsed.href);
    if (!csrfReq) return { ok: false };

    const jar = new InMemoryCookieJar();
    jar.storeFromSetCookies(pageRes.finalUrl || parsed.href, pageRes.setCookies);
    const cookieHeader = jar.getCookieHeader(csrfReq.signUrl);

    const signRes = await fetchHttp(csrfReq.signUrl, {
      referer: pageRes.finalUrl || parsed.href,
      accept: 'text/plain,*/*',
      headers: cookieHeader ? { Cookie: cookieHeader } : undefined,
      timeoutMs: 8000,
    });
    if (!signRes.ok) return { ok: false };

    const streamUrl = signRes.body.trim();
    if (!isSafeExternalHttpUrl(streamUrl)) return { ok: false };

    const verified = await verifyAntivirusSignedMedia(fetchHttp, streamUrl, `${parsed.origin}/`);
    return verified.ok ? { ok: true, streamUrl } : { ok: false };
  } catch {
    return { ok: false };
  }
}

async function recoverUnprotectedTapEmbedUrl(
  fetchHttp: HttpFetcher,
  tapParams: TapSecureEmbedParams,
  epOrigin: string,
  epReferer: string
): Promise<string> {
  // 1. Fresh cache-busted episode page has all `#source-player-<num>` iframes (including abyss/aniplay)
  if (tapParams.epPath) {
    try {
      const freshUrl = new URL(tapParams.epPath, epOrigin);
      freshUrl.searchParams.set('_', String(Date.now()));
      const pageRes = await fetchHttp(freshUrl.href, {
        referer: `${epOrigin}/`,
        timeoutMs: 9000,
      });
      if (pageRes.ok && pageRes.body) {
        const escapedNum = tapParams.num.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = new RegExp(
          `id\\s*=\\s*["']source-player-${escapedNum}["'][^>]*>[\\s\\S]*?<iframe[^>]+(?:src|data-src)\\s*=\\s*["']([^"']+)["']`,
          'i'
        );
        const match = re.exec(pageRes.body);
        if (match?.[1]) {
          const decoded = decodeHtmlEntitiesDeep(match[1]).trim();
          const resolved = new URL(decoded, freshUrl.href).href;
          const unwrapped = unwrapAvisoUrl(resolved) || resolved;
          if (isSafeExternalHttpUrl(unwrapped)) {
            return unwrapped;
          }
        }
      }
    } catch {
      // fall through to doo_player_ajax
    }
  }

  // 2. Fallback to standard DooPlay AJAX endpoint (`action=doo_player_ajax`)
  try {
    const dooBody = new URLSearchParams({
      action: 'doo_player_ajax',
      post: tapParams.episode,
      nume: tapParams.num,
      type: 'tv',
    }).toString();
    const dooRes = await fetchHttp(tapParams.ajaxUrl, {
      method: 'POST',
      referer: epReferer,
      accept: 'application/json,text/html,*/*;q=0.9',
      contentType: 'application/x-www-form-urlencoded; charset=UTF-8',
      headers: { Origin: epOrigin },
      body: dooBody,
      timeoutMs: 9000,
    });
    if (dooRes.ok && dooRes.body) {
      let rawEmbed = '';
      try {
        const parsed = JSON.parse(dooRes.body) as { embed_url?: string };
        rawEmbed = typeof parsed?.embed_url === 'string' ? parsed.embed_url : '';
      } catch {
        rawEmbed = dooRes.body;
      }
      const iframeMatch = rawEmbed.match(/<iframe[^>]+src\s*=\s*["']([^"']+)["']/i);
      const candidate = decodeHtmlEntitiesDeep((iframeMatch?.[1] || rawEmbed).trim());
      if (candidate) {
        const resolved = new URL(candidate, epReferer).href;
        const unwrapped = unwrapAvisoUrl(resolved) || resolved;
        if (isSafeExternalHttpUrl(unwrapped)) {
          return unwrapped;
        }
      }
    }
  } catch {
    // ignore
  }

  return '';
}

// ── Main Protector Chain Resolver ────────────────────────────────────────────

export async function resolveTapProtectorUrl(
  siteFetch: HttpFetcher,
  rawUrl: string,
  options: {
    sleepFn?: (ms: number) => Promise<void>;
    skipCache?: boolean;
    /** Aborted when the video is no longer wanted: nothing else is asked of the sites. */
    signal?: AbortSignal;
  } = {}
): Promise<TapProtectorResolution> {
  const { signal } = options;
  const fetchHttp = fetchWhileWanted(siteFetch, signal);
  const sleepFn = (ms: number) =>
    sleepWhileWanted(options.sleepFn || defaultSleep, ms, signal);
  const tapParams = parseTapSecureEmbedUrl(rawUrl);
  const cacheKey = tapParams ? `${tapParams.episode}:${tapParams.num}` : rawUrl;

  if (!options.skipCache) {
    const cached = readTapInlineCache(cacheKey);
    if (cached?.embedUrl) {
      return {
        embedUrl: cached.embedUrl,
        proplayerUrl: cached.proplayerUrl,
        fromCache: true,
      };
    }
  }

  const epInfo = tapParams?.epPath ? parseEpisodePathInfo(tapParams.epPath) : null;

  // Fast path (~0.4s, 0s protector wait): reuse learned antivirus2 template for this series
  if (!options.skipCache && tapParams && epInfo) {
    const tpl = readAntivirusSeriesTemplate(epInfo.seriesSlug, tapParams.num);
    if (tpl) {
      const predicted = buildEpisodeEmbedFromTemplate(tpl, epInfo.episodeNum, tapParams.coverUrl);
      if (predicted && isSafeExternalHttpUrl(predicted)) {
        const verified = await verifyPredictedAntivirusEmbed(fetchHttp, predicted);
        if (verified.ok) {
          saveTapInlineCache(cacheKey, predicted, predicted);
          return {
            embedUrl: predicted,
            proplayerUrl: predicted,
            preSignedStreamUrl: verified.streamUrl,
            fromTemplate: true,
          };
        }
      }
    }
  }

  const existing = tapInFlight.get(cacheKey);
  if (existing && !options.skipCache) {
    const shared = await existing.catch((err: unknown) => {
      // Who started it left; whoever still wants this video goes on alone.
      if (err instanceof Error && err.message === VIDEO_NO_LONGER_WANTED && !signal?.aborted) return null;
      throw err;
    });
    if (shared) return shared;
  }

  const runPromise = (async (): Promise<TapProtectorResolution> => {
    const jar = new InMemoryCookieJar();
    seedRunJarFromShared(jar);

    let currentUrl = rawUrl;

    // Step 1: Issue access via POST /wp-admin/admin-ajax.php (action=tap_secure_issue)
    if (tapParams) {
      const epOrigin = new URL(tapParams.ajaxUrl).origin;
      const epReferer = tapParams.epPath
        ? new URL(tapParams.epPath, epOrigin).href
        : `${epOrigin}/`;
      const formBody = new URLSearchParams({
        action: 'tap_secure_issue',
        episode: tapParams.episode,
        num: tapParams.num,
        nonce: tapParams.nonce,
      }).toString();

      const issueRes = await fetchHttp(tapParams.ajaxUrl, {
        method: 'POST',
        referer: epReferer,
        accept: 'application/json,text/plain,*/*',
        contentType: 'application/x-www-form-urlencoded; charset=UTF-8',
        headers: { Origin: epOrigin },
        body: formBody,
        timeoutMs: 12000,
      });

      let issueJson: { success?: boolean; data?: { url?: string } | string } | null;
      try {
        issueJson = JSON.parse(issueRes.body) as {
          success?: boolean;
          data?: { url?: string } | string;
        };
      } catch {
        throw new Error(`Resposta inválida ao preparar acesso (HTTP ${issueRes.status}).`);
      }

      const issuedUrl =
        issueJson?.success &&
        issueJson.data &&
        typeof issueJson.data === 'object' &&
        typeof issueJson.data.url === 'string'
          ? issueJson.data.url.trim()
          : '';

      if (!issueRes.ok || !issuedUrl || !isSafeExternalHttpUrl(issuedUrl)) {
        const rawReason =
          typeof issueJson?.data === 'string' && issueJson.data.trim()
            ? issueJson.data.trim()
            : `Falha ao emitir acesso (HTTP ${issueRes.status})`;
        if (/epis[oó]dio\s+n[aã]o\s+protegido/i.test(rawReason)) {
          const recovered = await recoverUnprotectedTapEmbedUrl(
            fetchHttp,
            tapParams,
            epOrigin,
            epReferer
          );
          if (recovered) {
            saveTapInlineCache(cacheKey, recovered, '');
            return {
              embedUrl: recovered,
              proplayerUrl: '',
            };
          }
        }
        const reason = /tipo\s+ainda\s+n[aã]o\s+mapeado/i.test(rawReason)
          ? 'Servidor legado indisponível no provedor.'
          : rawReason;
        throw new Error(reason);
      }
      currentUrl = issuedUrl;
    }

    let proplayerUrl = '';

    if (isTopAnimesProPlayerUrl(currentUrl)) {
      proplayerUrl = toLiveTopAnimesUrl(currentUrl);
    } else {
      // Step 2: metilinksemvoce.site intermediary (Cookie Jar + manual 302 + __mpc challenge)
      if (isMetilinkHostUrl(currentUrl)) {
        let metiRes = await fetchWithCookieJar(fetchHttp, jar, currentUrl, {
          referer: `${TOPANIMES_DEFAULT_ORIGIN}/`,
          timeoutMs: 12000,
        });

        let dest = extractMetilinkDestination(metiRes.body, metiRes.finalUrl || currentUrl);
        if (!dest && isMetilinkHostUrl(metiRes.finalUrl || currentUrl)) {
          const challenge = parseMetilinkChallenge(metiRes.body, metiRes.finalUrl || currentUrl);
          if (challenge) {
            await sleepFn(challenge.delayMs + 220);
            metiRes = await fetchWithCookieJar(fetchHttp, jar, challenge.challengeUrl, {
              referer: metiRes.finalUrl || currentUrl,
              timeoutMs: 12000,
            });
            dest = extractMetilinkDestination(metiRes.body, metiRes.finalUrl || challenge.challengeUrl);
          }
        }

        if (
          !dest &&
          isMetilinkHostUrl(metiRes.finalUrl || currentUrl) &&
          jar.hasCookie(currentUrl, 'xbr_mp_verified_v1')
        ) {
          metiRes = await fetchWithCookieJar(fetchHttp, jar, currentUrl, {
            referer: `${TOPANIMES_DEFAULT_ORIGIN}/`,
            timeoutMs: 12000,
          });
          dest = extractMetilinkDestination(metiRes.body, metiRes.finalUrl || currentUrl);
        }

        if (dest && isSafeExternalHttpUrl(dest)) {
          currentUrl = dest;
        } else if (
          metiRes.finalUrl &&
          !isMetilinkHostUrl(metiRes.finalUrl) &&
          isSafeExternalHttpUrl(metiRes.finalUrl)
        ) {
          currentUrl = metiRes.finalUrl;
        } else {
          throw new Error('Não foi possível avançar pelo intermediário de proteção.');
        }
      }

      // Step 3: the timer protector, on whatever domain it is now (PHPSESSID Cookie Jar + HTTP 425 polling)
      if (isProtectorStageUrl(currentUrl)) {
        jar.setCookie(hostOf(currentUrl), PROTECTOR_TIMER_COOKIE, '1');
        const subsRes = await fetchWithCookieJar(fetchHttp, jar, currentUrl, {
          referer: '',
          timeoutMs: 12000,
        });
        const subsFinalUrl = subsRes.finalUrl || currentUrl;
        const unlockInfo = extractSubsbrUnlockInfo(subsRes.body, subsFinalUrl);
        if (!unlockInfo) {
          throw new Error('Token de liberação não encontrado no protetor.');
        }

        if (unlockInfo.directProplayerUrl && isSafeExternalHttpUrl(unlockInfo.directProplayerUrl)) {
          proplayerUrl = toLiveTopAnimesUrl(unlockInfo.directProplayerUrl);
        } else if (unlockInfo.unlockUrl) {
          for (let attempt = 0; attempt < 8; attempt += 1) {
            const uRes = await fetchWithCookieJar(fetchHttp, jar, unlockInfo.unlockUrl, {
              accept: 'application/json',
              referer: subsFinalUrl,
              timeoutMs: 12000,
              maxRedirects: 2,
            });

            let uJson: { ok?: boolean; proplayer?: string; wait?: number } | null = null;
            try {
              uJson = JSON.parse(uRes.body) as {
                ok?: boolean;
                proplayer?: string;
                wait?: number;
              };
            } catch {
              // ignore non-JSON body
            }

            if (uJson?.ok && uJson.proplayer && isSafeExternalHttpUrl(uJson.proplayer)) {
              proplayerUrl = toLiveTopAnimesUrl(uJson.proplayer);
              break;
            }

            if (uRes.status === 425 && uJson && Number(uJson.wait) > 0) {
              const waitSec = Math.min(45, Math.max(1, Number(uJson.wait)));
              await sleepFn(waitSec * 1000 + 200);
              continue;
            }

            throw new Error(`Protetor recusou a liberação (HTTP ${uRes.status}).`);
          }
        }
      } else if (isTopAnimesProPlayerUrl(currentUrl)) {
        proplayerUrl = toLiveTopAnimesUrl(currentUrl);
      }
    }

    if (!proplayerUrl) {
      throw new Error('Link final do player não foi retornado pelo protetor.');
    }

    // Step 4: Fetch /player.php (without Referer) and extract #ppFrame iframe src
    let embedUrl = proplayerUrl;
    try {
      const ppRes = await fetchHttp(proplayerUrl, {
        referer: '',
        timeoutMs: 12000,
      });
      if (ppRes.ok) {
        const extractedFrame = extractProPlayerIframeSrc(
          ppRes.body,
          ppRes.finalUrl || proplayerUrl
        );
        if (extractedFrame) {
          embedUrl = extractedFrame;
        }
      }
    } catch {
      // keep proplayerUrl fallback if extraction failed
    }

    if (embedUrl !== proplayerUrl) {
      saveTapInlineCache(cacheKey, embedUrl, proplayerUrl);
    }

    // Learn antivirus2 template for this series so subsequent episodes resolve in ~0.4s
    if (epInfo && tapParams) {
      const learned = extractAntivirusSeriesTemplate(embedUrl, epInfo.episodeNum);
      if (learned) {
        saveAntivirusSeriesTemplate(epInfo.seriesSlug, tapParams.num, learned);
      }
    }

    return {
      embedUrl,
      proplayerUrl,
      fromCache: false,
      fromTemplate: false,
    };
  })();

  if (!options.skipCache) {
    tapInFlight.set(cacheKey, runPromise);
  }
  try {
    return await runPromise;
  } finally {
    if (tapInFlight.get(cacheKey) === runPromise) {
      tapInFlight.delete(cacheKey);
    }
  }
}
