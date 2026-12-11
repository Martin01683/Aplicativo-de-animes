import type { HttpFetcher } from './httpTypes.ts';
import type { StreamQuality, SubtitleTrack } from './types.ts';
import { isSafeExternalHttpUrl } from './urlSafety.ts';

const NEWPLAY_HOST_RE = /(?:^|\.)js\.booonceivu\.shop$/i;
const NEWPLAY_PROXY_REWRITE_RE =
  /^https:\/\/(?:api\.anikage\.workers\.dev|plyr\.anikage\.cc\.cd)(?=\/|$)/i;

export interface NewplayHubData {
  anilistId?: number;
  malId?: number;
  episode?: number;
  animeTitle?: string;
  servers?: Record<string, Record<string, string>>;
}

export interface NewplayDecodedConfig {
  vid?: {
    stream?: string;
  };
  subs?: {
    exist?: boolean;
    tracks?: Array<{
      id?: string;
      label?: string;
      lang?: string;
      url?: string;
      file?: string;
    }>;
  };
  skip?: {
    exist?: boolean;
    intro?: string;
    outro?: string;
  };
}

export interface NewplayCandidate {
  group: string;
  name: string;
  streamUrl: string;
  subtitles: SubtitleTrack[];
  priority: number;
}

export function isNewplayHubUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const u = new URL(rawUrl.trim());
    return NEWPLAY_HOST_RE.test(u.hostname);
  } catch {
    return false;
  }
}

export function rewriteNewplayProxyUrl(rawUrl: string, hubOrigin: string): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  const cleanOrigin = hubOrigin.replace(/\/+$/, '');
  if (NEWPLAY_PROXY_REWRITE_RE.test(trimmed)) {
    return trimmed.replace(NEWPLAY_PROXY_REWRITE_RE, cleanOrigin);
  }
  return trimmed;
}

export function parseNewplayHubData(html: string): NewplayHubData | null {
  if (!html || !html.includes('DATA')) return null;
  const startMatch = html.match(/var\s+DATA\s*=\s*(\{)/);
  if (!startMatch || startMatch.index === undefined) return null;
  const openIdx = startMatch.index + startMatch[0].length - 1;

  // Balanced JSON object scan respecting string literals & escapes
  let depth = 0;
  let inString = false;
  let escaped = false;
  let endIdx = -1;

  for (let i = openIdx; i < html.length; i += 1) {
    const ch = html[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        endIdx = i;
        break;
      }
    }
  }

  if (endIdx <= openIdx) return null;
  try {
    const parsed = JSON.parse(html.slice(openIdx, endIdx + 1)) as NewplayHubData;
    if (!parsed || typeof parsed !== 'object' || !parsed.servers) return null;
    return parsed;
  } catch {
    return null;
  }
}

function decodeBase64UrlToBytes(encoded: string): Uint8Array | null {
  let clean = encoded.trim();
  if (!clean) return null;
  try {
    clean = decodeURIComponent(clean);
  } catch {
    // keep raw if not URI-encoded
  }
  clean = clean.replace(/-/g, '+').replace(/_/g, '/');
  while (clean.length % 4 !== 0) {
    clean += '=';
  }
  try {
    if (typeof Buffer !== 'undefined') {
      return new Uint8Array(Buffer.from(clean, 'base64'));
    }
    const bin = atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

async function brotliDecompressBytes(bytes: Uint8Array): Promise<string | null> {
  // 1. Node.js native zlib (fast, synchronous, available in server & tests)
  if (typeof process !== 'undefined' && process.versions?.node) {
    try {
      const zlibSpec = ['node', 'zlib'].join(':');
      const zlib = (await import(/* @vite-ignore */ zlibSpec)) as {
        brotliDecompressSync: (buf: Uint8Array) => Buffer;
      };
      const buf = zlib.brotliDecompressSync(bytes);
      return buf.toString('utf8');
    } catch {
      // fall through to Web DecompressionStream
    }
  }

  // 2. Web / Capacitor WebView native DecompressionStream('br')
  if (typeof DecompressionStream !== 'undefined') {
    try {
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const stream = new Blob([copy])
        .stream()
        .pipeThrough(new DecompressionStream('br' as CompressionFormat));
      const ab = await new Response(stream).arrayBuffer();
      return new TextDecoder().decode(ab);
    } catch {
      return null;
    }
  }

  return null;
}

export async function decodeNewplayPayload(encoded: string): Promise<NewplayDecodedConfig | null> {
  const bytes = decodeBase64UrlToBytes(encoded);
  if (!bytes || bytes.byteLength < 2) return null;
  const text = await brotliDecompressBytes(bytes);
  if (!text) return null;
  try {
    const parsed = JSON.parse(text) as NewplayDecodedConfig;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function scoreSubtitleTrack(label: string, id: string): number {
  const combined = `${label} ${id}`.toLowerCase();
  if (/forced|sign|song/i.test(combined)) {
    return /portug|brazil|pt[-_]?br/i.test(combined) ? 45 : 5;
  }
  if (/portug.*brazil|brazil.*portug|pt[-_]?br|\bportugu[eê]s\s*\(brasil\)/i.test(combined)) {
    return 100;
  }
  if (/portug|\bpt\b/i.test(combined)) return 85;
  if (/spanish|espanhol|español|latino/i.test(combined)) return 40;
  if (/english|\bingl[eê]s\b|\ben\b/i.test(combined)) return 30;
  return 10;
}

function isPortugueseSubtitleLabel(label: string): boolean {
  return /portug|brazil|brasil|pt[-_]?br|\bpt\b/i.test(label);
}

function normalizeNewplaySubtitles(
  config: NewplayDecodedConfig,
  hubOrigin: string
): SubtitleTrack[] {
  const rawTracks = config.subs?.tracks;
  if (!Array.isArray(rawTracks) || rawTracks.length === 0) return [];
  const scored: Array<{ track: SubtitleTrack; score: number }> = [];
  const seen = new Set<string>();

  for (const item of rawTracks) {
    const rawUrl = String(item?.url || item?.file || '').trim();
    if (!rawUrl) continue;
    const url = rewriteNewplayProxyUrl(rawUrl, hubOrigin);
    if (!isSafeExternalHttpUrl(url) || seen.has(url)) continue;
    seen.add(url);

    const label = String(item?.label || item?.lang || item?.id || 'Legenda').trim();
    const id = String(item?.id || '').trim();
    const score = scoreSubtitleTrack(label, id);
    if (score < 25) continue;

    scored.push({
      score,
      track: {
        label,
        url,
        isDefault: score >= 100,
      },
    });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 6).map((s, idx) => ({
    ...s.track,
    isDefault: idx === 0 && isPortugueseSubtitleLabel(s.track.label),
  }));
}

function scoreNewplayServerName(group: string, name: string): number {
  const lower = name.toLowerCase();
  let score = group === 's-sub' || group === 'dub' ? 50 : 20;
  // Koto · Vidstream-2 uses unencrypted clean MPEG-TS + reliable VTT PT-BR subs
  if (lower.includes('koto') || lower.includes('vidstream')) score += 40;
  // Flix HD-2 generally has working PT-BR SRT subs + 1080p HLS
  else if (lower.includes('flix') && lower.includes('hd-2')) score += 35;
  else if (lower.includes('flix') && lower.includes('hd-1')) score += 30;
  else if (lower.includes('flix')) score += 25;
  // PM · Ani.pm on lapisazul /p/ often returns Cloudflare 403
  else if (lower.includes('ani.pm') || lower.includes('settlar')) score -= 30;
  return score;
}

export async function extractNewplayCandidates(
  hubUrl: string,
  html: string,
  preferDub = false
): Promise<NewplayCandidate[]> {
  const data = parseNewplayHubData(html);
  if (!data?.servers) return [];

  let hubOrigin: string;
  try {
    hubOrigin = new URL(hubUrl).origin;
  } catch {
    return [];
  }

  const groupOrder = preferDub ? ['dub', 's-sub', 'h-sub'] : ['s-sub', 'h-sub', 'dub'];
  const candidates: NewplayCandidate[] = [];
  const seenStreams = new Set<string>();

  for (const group of groupOrder) {
    const serverMap = data.servers[group];
    if (!serverMap || typeof serverMap !== 'object') continue;
    for (const [name, rawEntryUrl] of Object.entries(serverMap)) {
      if (typeof rawEntryUrl !== 'string') continue;
      const eIdx = rawEntryUrl.indexOf('/e/');
      if (eIdx === -1) continue;
      const encoded = rawEntryUrl.slice(eIdx + 3).split(/[?#]/)[0];
      const decoded = await decodeNewplayPayload(encoded);
      const rawStream = decoded?.vid?.stream?.trim();
      if (!rawStream) continue;
      const streamUrl = rewriteNewplayProxyUrl(rawStream, hubOrigin);
      if (!isSafeExternalHttpUrl(streamUrl) || seenStreams.has(streamUrl)) continue;
      seenStreams.add(streamUrl);

      candidates.push({
        group,
        name,
        streamUrl,
        subtitles: decoded ? normalizeNewplaySubtitles(decoded, hubOrigin) : [],
        priority: scoreNewplayServerName(group, name),
      });
    }
  }

  candidates.sort((a, b) => b.priority - a.priority);
  return candidates;
}

export async function resolveNewplayHubStreams(
  fetchHttp: HttpFetcher,
  hubUrl: string,
  html: string,
  options: { preferDub?: boolean } = {}
): Promise<{
  streams: StreamQuality[];
  subtitles: SubtitleTrack[];
  provider: string;
}> {
  const candidates = await extractNewplayCandidates(hubUrl, html, options.preferDub === true);
  if (!candidates.length) {
    return { streams: [], subtitles: [], provider: 'Newplay' };
  }

  let hubReferer = hubUrl;
  try {
    hubReferer = `${new URL(hubUrl).origin}/`;
  } catch {
    // keep hubUrl
  }

  // Probe up to top 4 candidates in parallel so we skip 403 mirrors (e.g. settlar.io)
  // and select the cleanest working HLS stream + verified Portuguese subtitles.
  const toProbe = candidates.slice(0, 4);
  const probeResults = await Promise.all(
    toProbe.map(async (cand) => {
      try {
        const res = await fetchHttp(cand.streamUrl, {
          referer: hubReferer,
          accept: '*/*',
          timeoutMs: 8000,
        });
        const valid = res.ok && /#EXTM3U/i.test(res.body || '');
        if (!valid) return null;

        // Verify the first PT subtitle if present so we don't expose 404 subtitles
        const validSubs: SubtitleTrack[] = [];
        for (const sub of cand.subtitles.slice(0, 3)) {
          try {
            const subRes = await fetchHttp(sub.url, {
              referer: hubReferer,
              accept: 'text/vtt,text/plain,*/*;q=0.8',
              timeoutMs: 5000,
            });
            const body = (subRes.body || '').trim();
            if (
              subRes.ok &&
              body.length > 40 &&
              !body.startsWith('{') &&
              !body.startsWith('<!')
            ) {
              validSubs.push(sub);
              if (isPortugueseSubtitleLabel(sub.label)) break;
            }
          } catch {
            // skip unreachable subtitle
          }
        }

        return {
          cand,
          validSubs,
          hasPtSub: validSubs.some((s) => isPortugueseSubtitleLabel(s.label)),
        };
      } catch {
        return null;
      }
    })
  );

  const working = probeResults.filter(
    (item): item is NonNullable<typeof item> => item !== null
  );
  if (!working.length) {
    return { streams: [], subtitles: [], provider: 'Newplay' };
  }

  // Prefer a working stream that already carries a verified PT subtitle;
  // otherwise keep highest priority stream and borrow verified PT subtitles from a sibling.
  working.sort((a, b) => {
    if (a.hasPtSub !== b.hasPtSub) return a.hasPtSub ? -1 : 1;
    return b.cand.priority - a.cand.priority;
  });

  const best = working[0];
  let subtitles = best.validSubs;
  if (!subtitles.length) {
    const siblingWithSubs = working.find((w) => w.validSubs.length > 0);
    if (siblingWithSubs) subtitles = siblingWithSubs.validSubs;
  }

  const streams: StreamQuality[] = working.map((w, idx) => ({
    label: idx === 0 ? '1080p (HLS)' : `HLS (${w.cand.name})`,
    height: 1080,
    url: w.cand.streamUrl,
    format: 'hls',
  }));

  return {
    streams,
    subtitles,
    provider: 'Newplay',
  };
}
