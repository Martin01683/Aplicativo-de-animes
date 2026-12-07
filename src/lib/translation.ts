import {
  DEEPL_DEFAULT_TIMEOUT_MS,
  isDeeplTranslatorAvailable,
  translateTextsWithDeepl,
  type DeeplSourceLang,
} from './deeplTranslate.ts';
import {
  cleanSynopsisWhitespace,
  cleanTranslatedTitle,
  hasCjkOrJapaneseScript,
  hasJapaneseKana,
  normalizeTitleForTranslation,
  prepareTitleBatchJobs,
  readTitleCache,
  runGoogleTitleBatchJob,
  splitTextForTranslation,
  TITLE_BATCH_CONCURRENCY,
  translateEnglishBatchToPtBr,
  translateEnglishToPtBr,
  translateTextToPtBr,
  writeTitleCache,
  type TitleBatchItem,
  type TitleBatchJob,
} from './googleTranslate.ts';
import type { HttpFetcher } from './httpTypes.ts';
import type { EpisodeSynopsisSource } from './types.ts';

/**
 * Machine-translation chain used after TheTVDB has no native PT-BR text:
 *
 *   TheTVDB PT-BR  >  DeepL (web endpoint, no API key)  >  Google Translate  >  original text
 *
 * The first step lives in the TheTVDB provider; this module owns the middle two. Every function
 * resolves with `null` / an omitted entry when neither engine produced a translation, so callers
 * can keep the original (English) text as the last resort.
 */

export type TranslationEngine = 'deepl' | 'google';

export interface TranslatedText {
  text: string;
  engine: TranslationEngine;
}

/** Maps the engine that translated a synopsis to the source tag the UI shows. */
export function synopsisSourceForEngine(
  engine: TranslationEngine,
  provider: 'thetvdb' | 'anilist' | 'myanimelist' = 'thetvdb'
): EpisodeSynopsisSource {
  if (provider === 'anilist') {
    return engine === 'deepl' ? 'anilist-deepl' : 'anilist-google-translate';
  }
  if (provider === 'myanimelist') {
    return engine === 'deepl' ? 'myanimelist-deepl' : 'myanimelist-google-translate';
  }
  return engine === 'deepl' ? 'thetvdb-deepl' : 'thetvdb-google-translate';
}

/** Formats a user-facing caption describing the source and translation engine of a synopsis. */
export function formatSynopsisSourceCaption(
  source?: EpisodeSynopsisSource | null
): string | null {
  switch (source) {
    case 'thetvdb-pt-br':
      return 'TheTVDB · PT-BR';
    case 'thetvdb-deepl':
      return 'TheTVDB · Traduzido via DeepL';
    case 'thetvdb-google-translate':
      return 'TheTVDB · Traduzido via Google Tradutor';
    case 'thetvdb-en':
      return 'TheTVDB · Original (EN)';
    case 'anilist-deepl':
      return 'AniList · Traduzido via DeepL';
    case 'anilist-google-translate':
      return 'AniList · Traduzido via Google Tradutor';
    case 'anilist-en':
      return 'AniList · Original (EN)';
    case 'myanimelist-deepl':
      return 'MyAnimeList · Traduzido via DeepL';
    case 'myanimelist-google-translate':
      return 'MyAnimeList · Traduzido via Google Tradutor';
    case 'myanimelist-en':
      return 'MyAnimeList · Original (EN)';
    case 'provider':
      return 'Provedor';
    default:
      return null;
  }
}

/** Synopsis chunk size per DeepL request, comfortably below its 1500-unit anonymous cap. */
const DEEPL_SYNOPSIS_CHUNK_CHARS = 1400;

/** Shorter than this, an unchanged answer is plausibly legitimate (a name, an interjection). */
const MIN_UNTRANSLATED_ECHO_CHARS = 40;

// ---------------------------------------------------------------------------------------------
// Synopses (long English text)
// ---------------------------------------------------------------------------------------------

async function translateSynopsisWithDeepl(
  fetchHttp: HttpFetcher,
  englishText: string,
): Promise<string | null> {
  if (!isDeeplTranslatorAvailable()) return null;

  const chunks = splitTextForTranslation(englishText, DEEPL_SYNOPSIS_CHUNK_CHARS);
  if (chunks.length === 0) return null;

  const translatedChunks: string[] = [];
  for (const chunk of chunks) {
    // Paragraphs travel as separate array entries so the answer keeps its paragraph breaks.
    const paragraphs = chunk
      .split(/\n{2,}/)
      .map((paragraph) => paragraph.trim())
      .filter(Boolean);
    const translated = await translateTextsWithDeepl(fetchHttp, paragraphs, { sourceLang: 'en' });
    // All-or-nothing: if any chunk fails, Google translates the whole synopsis so it keeps a
    // single, consistent voice.
    if (!translated) return null;

    const joined = translated.join('\n\n');
    const echoed =
      cleanSynopsisWhitespace(chunk).length >= MIN_UNTRANSLATED_ECHO_CHARS &&
      cleanSynopsisWhitespace(joined) === cleanSynopsisWhitespace(chunk);
    if (echoed) return null; // DeepL handed the English text back untouched

    translatedChunks.push(joined);
  }

  return cleanSynopsisWhitespace(translatedChunks.join('\n\n')) || null;
}

/**
 * Translates an English synopsis to PT-BR: DeepL first, then Google Translate.
 * Returns the text together with the engine that produced it, or `null` if both failed.
 */
export async function translateSynopsisToPtBr(
  fetchHttp: HttpFetcher,
  englishText: string,
): Promise<TranslatedText | null> {
  const viaDeepl = await translateSynopsisWithDeepl(fetchHttp, englishText);
  if (viaDeepl) return { text: viaDeepl, engine: 'deepl' };

  const viaGoogle = await translateEnglishToPtBr(fetchHttp, englishText);
  return viaGoogle ? { text: viaGoogle, engine: 'google' } : null;
}

// ---------------------------------------------------------------------------------------------
// Titles (short text, often Japanese)
// ---------------------------------------------------------------------------------------------

/** Cleans a DeepL title and rejects answers that are unusable or visibly untranslated. */
function acceptDeeplTitle(source: string, output: string | undefined): string | null {
  if (!output) return null;
  const cleaned = cleanTranslatedTitle(output);
  if (!cleaned) return null;
  // CJK text that comes back unchanged was not translated: let Google have a go instead.
  if (hasCjkOrJapaneseScript(source) && cleaned === source.trim()) return null;
  return cleaned;
}

/**
 * Translates one short text (an episode title) to PT-BR: DeepL first, then Google Translate.
 * Shares the title cache with the Google-only helpers, whatever engine produced the entry.
 */
export async function translateTitleToPtBr(
  fetchHttp: HttpFetcher,
  rawText: string,
  sourceLang: 'auto' | 'en' | 'ja' = 'auto',
  timeoutMs = 5000,
  useCache = true,
): Promise<string | null> {
  const raw = rawText.trim();
  if (!raw) return null;
  const normalized = normalizeTitleForTranslation(raw);
  if (!normalized) return null;

  if (useCache) {
    const cached = readTitleCache(raw) || readTitleCache(normalized);
    if (cached) return cached;
  }

  if (isDeeplTranslatorAvailable()) {
    const resolvedSource: DeeplSourceLang =
      sourceLang === 'auto' && hasJapaneseKana(normalized) ? 'ja' : sourceLang;
    const translated = await translateTextsWithDeepl(fetchHttp, [normalized], {
      sourceLang: resolvedSource,
      timeoutMs: Math.min(timeoutMs, DEEPL_DEFAULT_TIMEOUT_MS),
    });
    const title = acceptDeeplTitle(normalized, translated?.[0]);
    if (title) {
      if (useCache) {
        writeTitleCache(raw, title);
        if (normalized !== raw) writeTitleCache(normalized, title);
      }
      return title;
    }
  }

  return translateTextToPtBr(fetchHttp, rawText, sourceLang, timeoutMs, useCache);
}

/** One batch job: DeepL for the whole batch, then Google for whatever DeepL did not resolve. */
async function translateTitleJobWithFallback(
  fetchHttp: HttpFetcher,
  job: TitleBatchJob,
  result: Map<string, string>,
  options: { useCache: boolean; timeoutMs: number },
): Promise<void> {
  let unresolved: TitleBatchItem[] = job.batch;

  if (isDeeplTranslatorAvailable()) {
    const translated = await translateTextsWithDeepl(
      fetchHttp,
      job.batch.map((item) => item.normalized),
      { sourceLang: job.sl, timeoutMs: Math.min(options.timeoutMs, DEEPL_DEFAULT_TIMEOUT_MS) },
    );
    if (translated && translated.length === job.batch.length) {
      unresolved = [];
      job.batch.forEach((item, index) => {
        const title = acceptDeeplTitle(item.normalized, translated[index]);
        if (title) {
          result.set(item.raw, title);
          if (options.useCache) writeTitleCache(item.raw, title);
        } else {
          unresolved.push(item);
        }
      });
    }
  }

  if (unresolved.length > 0) {
    await runGoogleTitleBatchJob(fetchHttp, { sl: job.sl, batch: unresolved }, result, options);
  }
}

/**
 * Batch-translates episode titles to PT-BR: each batch goes to DeepL first (positional array in,
 * array out) and anything DeepL could not resolve is retried through Google Translate.
 * Never throws; titles neither engine could translate are simply left out of the map.
 */
export async function translateTitlesBatchWithFallback(
  fetchHttp: HttpFetcher,
  rawTitles: string[],
  options: { useCache?: boolean; maxTitles?: number; timeoutMs?: number } = {},
): Promise<Map<string, string>> {
  const useCache = options.useCache !== false;
  const timeoutMs = options.timeoutMs ?? 5000;
  const { result, jobs } = prepareTitleBatchJobs(rawTitles, options);

  for (let i = 0; i < jobs.length; i += TITLE_BATCH_CONCURRENCY) {
    await Promise.all(
      jobs
        .slice(i, i + TITLE_BATCH_CONCURRENCY)
        .map((job) =>
          translateTitleJobWithFallback(fetchHttp, job, result, { useCache, timeoutMs }),
        ),
    );
  }

  return result;
}

const scheduleNoticeTranslationCache = new Map<string, { value: TranslatedText; expiresAt: number }>();
const SCHEDULE_NOTICE_TRANSLATION_TTL_MS = 30 * 60 * 1000;
const MAX_SCHEDULE_NOTICE_CACHE = 200;

/**
 * Translates a short English scheduling notice (e.g. "Recap episode in Japan",
 * "Delayed by 1 week due to special programming") to PT-BR using DeepL first and
 * falling back automatically to Google Translate.
 */
export async function translateScheduleNoticeToPtBr(
  fetchHttp: HttpFetcher,
  rawEnglishNotice: string,
  options: { useCache?: boolean; timeoutMs?: number } = {},
): Promise<TranslatedText | null> {
  const clean = cleanSynopsisWhitespace(rawEnglishNotice);
  if (!clean) return null;
  const useCache = options.useCache !== false;
  const cacheKey = clean.toLowerCase();

  if (useCache) {
    const hit = scheduleNoticeTranslationCache.get(cacheKey);
    if (hit && hit.expiresAt > Date.now()) {
      return hit.value;
    }
    if (hit) scheduleNoticeTranslationCache.delete(cacheKey);
  }

  const writeCache = (val: TranslatedText) => {
    if (!useCache) return;
    if (scheduleNoticeTranslationCache.size >= MAX_SCHEDULE_NOTICE_CACHE) {
      const oldest = scheduleNoticeTranslationCache.keys().next().value;
      if (oldest !== undefined) scheduleNoticeTranslationCache.delete(oldest);
    }
    scheduleNoticeTranslationCache.set(cacheKey, {
      value: val,
      expiresAt: Date.now() + SCHEDULE_NOTICE_TRANSLATION_TTL_MS,
    });
  };

  const timeoutMs = options.timeoutMs ?? 4500;

  if (isDeeplTranslatorAvailable()) {
    const translated = await translateTextsWithDeepl(fetchHttp, [clean], {
      sourceLang: 'en',
      timeoutMs: Math.min(timeoutMs, DEEPL_DEFAULT_TIMEOUT_MS),
    });
    const out = cleanSynopsisWhitespace(translated?.[0] || '');
    if (out && out.toLowerCase() !== clean.toLowerCase()) {
      const result: TranslatedText = { text: out, engine: 'deepl' };
      writeCache(result);
      return result;
    }
  }

  const viaGoogle = await translateEnglishToPtBr(fetchHttp, clean);
  const cleanGoogle = cleanSynopsisWhitespace(viaGoogle || '');
  if (cleanGoogle && cleanGoogle.toLowerCase() !== clean.toLowerCase()) {
    const result: TranslatedText = { text: cleanGoogle, engine: 'google' };
    writeCache(result);
    return result;
  }

  return null;
}

const overviewTranslationCache = new Map<string, { text: string; expiresAt: number }>();
const OVERVIEW_TRANSLATION_TTL_MS = 60 * 60 * 1000;
const MAX_OVERVIEW_TRANSLATION_CACHE = 400;

/**
 * Batch-translates English episode overviews to PT-BR: packs multiple short overviews into
 * DeepL requests (staying under DeepL's 1500-char limit), falling back to Google Translate
 * for any items DeepL could not resolve.
 */
export async function translateEpisodeOverviewsBatchWithFallback(
  fetchHttp: HttpFetcher,
  rawOverviews: string[],
  options: { useCache?: boolean; timeoutMs?: number; maxOverviews?: number } = {},
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  const useCache = options.useCache !== false;
  const timeoutMs = options.timeoutMs ?? 6000;
  const maxOverviews = options.maxOverviews ?? 120;
  const now = Date.now();

  const uniquePending: Array<{ raw: string; clean: string }> = [];
  const seenClean = new Set<string>();

  for (const raw of rawOverviews) {
    const clean = cleanSynopsisWhitespace(raw);
    if (!clean) continue;
    if (useCache) {
      const cached = overviewTranslationCache.get(clean);
      if (cached && cached.expiresAt > now) {
        result.set(raw, cached.text);
        continue;
      }
      if (cached) overviewTranslationCache.delete(clean);
    }
    if (seenClean.has(clean)) continue;
    seenClean.add(clean);
    uniquePending.push({ raw, clean });
  }

  const saveCache = (clean: string, translated: string) => {
    if (!useCache) return;
    if (overviewTranslationCache.size >= MAX_OVERVIEW_TRANSLATION_CACHE) {
      const oldest = overviewTranslationCache.keys().next().value;
      if (oldest !== undefined) overviewTranslationCache.delete(oldest);
    }
    overviewTranslationCache.set(clean, {
      text: translated,
      expiresAt: Date.now() + OVERVIEW_TRANSLATION_TTL_MS,
    });
  };

  if (uniquePending.length === 0) return result;

  // For massive multi-hundred-episode series, cover both the beginning and latest episodes
  let scopedPending = uniquePending;
  if (maxOverviews > 0 && scopedPending.length > maxOverviews) {
    const half = Math.floor(maxOverviews / 2);
    scopedPending = [
      ...scopedPending.slice(0, half),
      ...scopedPending.slice(scopedPending.length - (maxOverviews - half)),
    ];
  }

  // Group into chunks safely under DeepL's 1400-char limit
  const chunks: Array<Array<{ raw: string; clean: string }>> = [];
  let currentChunk: Array<{ raw: string; clean: string }> = [];
  let currentChars = 0;

  for (const item of scopedPending) {
    const len = item.clean.length;
    if (currentChunk.length > 0 && (currentChars + len > 1250 || currentChunk.length >= 6)) {
      chunks.push(currentChunk);
      currentChunk = [];
      currentChars = 0;
    }
    currentChunk.push(item);
    currentChars += len;
  }
  if (currentChunk.length > 0) chunks.push(currentChunk);

  const translatedByClean = new Map<string, string>();

  const runChunk = async (chunk: Array<{ raw: string; clean: string }>) => {
    let unresolved = chunk;

    if (isDeeplTranslatorAvailable() && chunk.every((c) => c.clean.length <= DEEPL_SYNOPSIS_CHUNK_CHARS)) {
      const translated = await translateTextsWithDeepl(
        fetchHttp,
        chunk.map((c) => c.clean),
        { sourceLang: 'en', timeoutMs: Math.min(timeoutMs, DEEPL_DEFAULT_TIMEOUT_MS) },
      );
      if (translated && translated.length === chunk.length) {
        unresolved = [];
        chunk.forEach((item, idx) => {
          const out = cleanSynopsisWhitespace(translated[idx] || '');
          const echoed =
            item.clean.length >= MIN_UNTRANSLATED_ECHO_CHARS && out === item.clean;
          if (out && !echoed) {
            translatedByClean.set(item.clean, out);
            saveCache(item.clean, out);
          } else {
            unresolved.push(item);
          }
        });
      }
    }

    if (unresolved.length > 0) {
      const viaGoogle = await translateEnglishBatchToPtBr(
        fetchHttp,
        unresolved.map((item) => item.clean),
        { timeoutMs },
      );
      unresolved.forEach((item, idx) => {
        const out = cleanSynopsisWhitespace(viaGoogle[idx] || '');
        if (out) {
          translatedByClean.set(item.clean, out);
          saveCache(item.clean, out);
        }
      });
    }
  };

  const CHUNK_CONCURRENCY = 2;
  for (let i = 0; i < chunks.length; i += CHUNK_CONCURRENCY) {
    await Promise.all(chunks.slice(i, i + CHUNK_CONCURRENCY).map(runChunk));
  }

  // Map back to every original raw key (including duplicates with different whitespace)
  for (const raw of rawOverviews) {
    if (result.has(raw)) continue;
    const clean = cleanSynopsisWhitespace(raw);
    const translated = translatedByClean.get(clean);
    if (translated) {
      result.set(raw, translated);
    }
  }

  return result;
}
