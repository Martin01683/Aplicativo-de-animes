import * as cheerio from 'cheerio';
import {
  extractExplicitSeasonNumber,
  parseEpisodeNumberFromLabel,
  type LiveChartAnimeScheduleHint,
} from '../../episodeAvailability.ts';
import type { HttpFetcher } from '../../httpTypes.ts';
import type {
  AnimeEpisodeLink,
  AudioType,
  CalendarDayNotice,
  CalendarDaySection,
  CalendarDubLanguage,
  CatalogMediaItem,
  LiveChartScheduleMode,
  ScheduleNotice,
  ScheduleReleaseInfo,
  WeeklyCalendarResponse,
} from '../../types.ts';
import { translateScheduleNoticeToPtBr } from '../../translation.ts';
import { isSafeExternalHttpUrl } from '../../urlSafety.ts';
import { buildLiveChartScheduleUri, scoreTitleSimilarity } from '../idCodec.ts';
import { liveChartRequestLimiter } from '../livechartRateLimit.ts';

const LIVECHART_ORIGIN = 'https://www.livechart.me';
const LIVECHART_SCHEDULE_URL = `${LIVECHART_ORIGIN}/schedule?layout=compact_grid`;

const WEEKDAY_NAMES_PT = [
  'Domingo',
  'Segunda',
  'Terça',
  'Quarta',
  'Quinta',
  'Sexta',
  'Sábado',
];

const MONTH_ABBR_PT = [
  'jan',
  'fev',
  'mar',
  'abr',
  'mai',
  'jun',
  'jul',
  'ago',
  'set',
  'out',
  'nov',
  'dez',
];

const SERVICE_NAME_ALIASES: Array<[RegExp, string]> = [
  [/^(?:yt|youtube)$/i, 'YouTube'],
  [/^crunchyroll$/i, 'Crunchyroll'],
  [/^netflix$/i, 'Netflix'],
  [/^(?:prime\s*video|amazon\s*prime(?:\s*video)?)$/i, 'Prime Video'],
  [/^disney\+?$/i, 'Disney+'],
  [/^hidive$/i, 'HIDIVE'],
  [/^wetv$/i, 'WeTV'],
  [/^hulu$/i, 'Hulu'],
  [/^bilibili$/i, 'Bilibili'],
  [/^iqiyi$/i, 'iQIYI'],
  [/^adn$/i, 'ADN'],
  [/^ani-one/i, 'Ani-One'],
  [/^muse/i, 'Muse'],
  [/^abema/i, 'Abema'],
  [/^tubi$/i, 'Tubi'],
  [/^peacock$/i, 'Peacock'],
  [/^max$/i, 'Max'],
];

function cleanText(val: string | undefined): string {
  return String(val || '').replace(/\s+/g, ' ').trim();
}

function normalizeServiceName(raw: string): string {
  const cleaned = cleanText(raw);
  if (!cleaned) return '';
  for (const [pattern, normalized] of SERVICE_NAME_ALIASES) {
    if (pattern.test(cleaned)) return normalized;
  }
  return cleaned;
}

function upgradeLiveChartPoster(src: string | undefined, srcset?: string): string {
  if (srcset) {
    const candidates = srcset
      .split(',')
      .map((part) => part.trim().split(/\s+/)[0])
      .filter(Boolean);
    const large = candidates.find((u) => /\/large\./i.test(u)) || candidates[candidates.length - 1];
    if (large) {
      const abs = large.startsWith('//') ? `https:${large}` : large;
      if (isSafeExternalHttpUrl(abs)) return abs;
    }
  }
  let val = cleanText(src);
  if (!val) return '';
  if (val.startsWith('//')) val = `https:${val}`;
  if (val.startsWith('/')) val = `${LIVECHART_ORIGIN}${val}`;
  val = val.replace(/\/small\.(jpg|jpeg|webp|png)(\?.*)?$/i, '/large.$1$2');
  return isSafeExternalHttpUrl(val) ? val : '';
}

export interface ParsedLiveChartReleaseLabel {
  episodeLabel?: string;
  releaseLabel: string;
  hasDub: boolean;
  hasSub: boolean;
  isJapaneseBroadcast: boolean;
  serviceName?: string;
  audioType: AudioType;
}

/**
 * Parses LiveChart.me release state strings such as:
 * - "EP8 · Sub - Crunchyroll"
 * - "EP8 · Dub, Sub - Prime Video"
 * - "EP8 · Dub, Sub - Netflix"
 * - "EP7 · Streaming (INTL): Sub - Disney+"
 * - "EP13 · Streaming (JP) - YT"
 * - "EP8 · TV (JP): CEN"
 * - "EP1362 · TV (JP)"
 * - "All 12 EPs · Streaming: Dub, Sub - Netflix"
 * - "THTR (JP)"
 */
export function parseLiveChartReleaseLabel(raw: string): ParsedLiveChartReleaseLabel {
  const normalized = cleanText(raw);
  if (!normalized) {
    return {
      releaseLabel: '',
      hasDub: false,
      hasSub: false,
      isJapaneseBroadcast: false,
      audioType: null,
    };
  }

  let episodePart = '';
  let detailPart = normalized;

  const dotIdx = normalized.indexOf('·');
  if (dotIdx >= 0) {
    episodePart = cleanText(normalized.slice(0, dotIdx));
    detailPart = cleanText(normalized.slice(dotIdx + 1));
  } else if (/^(?:EP\s*\d|All\s+\d+\s+EPs?)/i.test(normalized)) {
    episodePart = normalized;
    detailPart = '';
  }

  let formattedEpisode = episodePart;
  if (/^EP(\d+(?:[–-]\d+)?)$/i.test(episodePart)) {
    formattedEpisode = episodePart.replace(/^EP/i, 'EP ');
  } else if (/^All\s+(\d+)\s+EPs?$/i.test(episodePart)) {
    formattedEpisode = episodePart.replace(/^All\s+(\d+)\s+EPs?$/i, 'Todos $1 EPs');
  }

  const hasDub = /\bDub\b/i.test(detailPart);
  const hasSub = /\bSub\b|\bSimulcast\b/i.test(detailPart);
  const isJapaneseBroadcast =
    /\b(?:TV|Streaming|THTR)\s*\(JP\)/i.test(detailPart) ||
    /\bTHTR\b/i.test(detailPart) ||
    (!hasDub && !hasSub && /\b(?:TV|Streaming)\s*\(China\)/i.test(detailPart));

  let serviceName: string | undefined;
  const dashIdx = detailPart.lastIndexOf(' - ');
  if (dashIdx >= 0) {
    const candidate = cleanText(detailPart.slice(dashIdx + 3));
    if (candidate) serviceName = normalizeServiceName(candidate);
  } else if (/\bTV\s*\(JP\)/i.test(detailPart)) {
    serviceName = 'TV (JP)';
  } else if (/\bTHTR\s*\(JP\)/i.test(detailPart)) {
    serviceName = 'Cinema (JP)';
  } else if (/\bStreaming\s*\(JP\)/i.test(detailPart)) {
    serviceName = 'Streaming (JP)';
  } else if (/\bStreaming\s*\(China\)/i.test(detailPart)) {
    serviceName = 'Streaming (CN)';
  }

  if (!formattedEpisode && /\bTHTR\s*\(JP\)/i.test(detailPart)) {
    formattedEpisode = 'Estreia Cinema';
  }

  const audioType: AudioType = hasDub ? 'DUB' : hasSub ? 'LEG' : null;

  return {
    episodeLabel: formattedEpisode || undefined,
    releaseLabel: detailPart || normalized,
    hasDub,
    hasSub,
    isJapaneseBroadcast,
    serviceName,
    audioType,
  };
}

/** LiveChart's "Preferred languages" (cookie `pl`), in order. */
const DEFAULT_LIVECHART_LANGUAGES = ['pt-br', 'pt', 'en-us'];
const LIVECHART_LANGUAGE_CODE: Record<Exclude<CalendarDubLanguage, 'any'>, string> = {
  'pt-br': 'pt-br',
  en: 'en-us',
  'es-419': 'es-419',
};

/**
 * LiveChart.me preference cookie. `ps` is "Preferred release schedules" (sbm: best match,
 * subtitles preferred; abm: best match, audio preferred; er: earliest release). In dub mode the
 * chosen dub language goes first, so LiveChart picks the dub in that language when there is one.
 */
function getLiveChartPreferenceCookie(
  mode: LiveChartScheduleMode,
  dubLanguage: CalendarDubLanguage = 'any'
): string {
  const ps = mode === 'dub' ? 'abm' : mode === 'jp' ? 'er' : 'sbm';
  const first = mode === 'dub' && dubLanguage !== 'any' ? LIVECHART_LANGUAGE_CODE[dubLanguage] : null;
  const languages = first
    ? [first, ...DEFAULT_LIVECHART_LANGUAGES.filter((code) => code !== first)]
    : DEFAULT_LIVECHART_LANGUAGES;
  const globalVal = encodeURIComponent(`ps=${ps}&pl=${languages.join('.')}&ptl=rom`);
  return `lc.uset.global=${globalVal}`;
}

function formatDayMetaFromUtcDate(
  shiftedDate: Date,
  todayIso: string
): { id: string; label: string; dateIso: string; dateLabel: string; isToday: boolean } {
  const yyyy = shiftedDate.getUTCFullYear();
  const mm = String(shiftedDate.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(shiftedDate.getUTCDate()).padStart(2, '0');
  const dateIso = `${yyyy}-${mm}-${dd}`;
  const weekday = WEEKDAY_NAMES_PT[shiftedDate.getUTCDay()] || 'Dia';
  const monthAbbr = MONTH_ABBR_PT[shiftedDate.getUTCMonth()] || '';
  const dateLabel = `${shiftedDate.getUTCDate()} ${monthAbbr}`;
  const isToday = dateIso === todayIso;
  return {
    id: isToday ? 'hoje' : dateIso,
    label: isToday ? 'Hoje' : weekday,
    dateIso,
    dateLabel,
    isToday,
  };
}

function parseTimestampFromRangesAttr(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const match = raw.match(/\[\[\s*(\d{9,12})\s*,/);
  if (!match?.[1]) return undefined;
  const ts = Number.parseInt(match[1], 10);
  return Number.isFinite(ts) && ts > 0 ? ts : undefined;
}

function extractCompactGridEntries($: cheerio.CheerioAPI): Array<{
  fallbackDateIso?: string;
  item: CatalogMediaItem;
}> {
  const entries: Array<{ fallbackDateIso?: string; item: CatalogMediaItem }> = [];
  const dayContainers = $('[data-controller*="schedule-day"]');

  const parseCard = (cardEl: Parameters<cheerio.CheerioAPI>[0], fallbackDateIso?: string) => {
    const $c = $(cardEl);
    const idRaw = cleanText($c.attr('data-anime-item-id'));
    const livechartId = Number.parseInt(idRaw, 10);
    if (!Number.isFinite(livechartId) || livechartId <= 0) return;

    const romTitle = cleanText($c.attr('data-anime-item-romanized-native-title'));
    const engTitle = cleanText($c.attr('data-anime-item-english-title'));
    const nativeTitle = cleanText($c.attr('data-anime-item-native-title'));
    const linkTitle = cleanText($c.find('a[href*="/anime/"]').first().text());
    const title = romTitle || engTitle || linkTitle;
    if (!title) return;

    const totalEpsRaw = Number.parseInt(cleanText($c.attr('data-anime-item-total-episodes')), 10);
    const totalEpisodes = Number.isFinite(totalEpsRaw) && totalEpsRaw > 0 ? totalEpsRaw : undefined;

    const img = $c.find('img.lc-compact-anime-card__poster, img').first();
    const poster = upgradeLiveChartPoster(
      img.attr('src') || img.attr('data-src'),
      img.attr('srcset')
    );

    const relState = $c.find('.lc-compact-anime-card__release-state').first();
    const relRaw = cleanText(relState.find('div').first().text());
    const parsedRel = parseLiveChartReleaseLabel(relRaw);
    const scheduleIdRaw = cleanText(relState.attr('href')).match(/\/anime\/\d+\/schedules\/(\d+)/)?.[1];
    const scheduleId = scheduleIdRaw ? Number.parseInt(scheduleIdRaw, 10) : undefined;

    const tsAttr =
      relState.find('time[data-timestamp]').first().attr('data-timestamp') ||
      $c.find('time[data-timestamp]').first().attr('data-timestamp');
    const parsedTs = tsAttr ? Number.parseInt(tsAttr, 10) : NaN;
    const airingAt =
      Number.isFinite(parsedTs) && parsedTs > 0
        ? parsedTs
        : parseTimestampFromRangesAttr(
            $c.find('[data-viewing-progression-episode-ranges-value]').attr(
              'data-viewing-progression-episode-ranges-value'
            )
          );

    const streamHref = cleanText(
      $c.find('a[target="_blank"][href^="http"]').first().attr('href')
    );
    const serviceUrl = streamHref && isSafeExternalHttpUrl(streamHref) ? streamHref : undefined;

    let mediaFormat: string | undefined;
    let year: string | undefined;
    let rating: string | undefined;
    $c.find('ul li').each((_, liEl) => {
      const txt = cleanText($(liEl).text());
      if (!txt) return;
      if (/^(?:19|20)\d{2}$/.test(txt)) {
        year = year || txt;
      } else if (/^\d+(?:\.\d+)?$/.test(txt) && Number.parseFloat(txt) <= 10) {
        rating = rating || txt;
      } else if (!mediaFormat && txt.length <= 20) {
        mediaFormat = txt;
      }
    });

    const uri = buildLiveChartScheduleUri(livechartId, title, engTitle || undefined);
    const scheduleMeta: ScheduleReleaseInfo = {
      livechartId,
      ...(scheduleId && scheduleId > 0 ? { scheduleId } : {}),
      releaseLabel: parsedRel.releaseLabel,
      hasDub: parsedRel.hasDub,
      hasSub: parsedRel.hasSub,
      isJapaneseBroadcast: parsedRel.isJapaneseBroadcast,
      serviceName: parsedRel.serviceName,
      serviceUrl,
      totalEpisodes,
      englishTitle: engTitle || undefined,
      nativeTitle: nativeTitle || undefined,
      format: mediaFormat,
    };

    entries.push({
      fallbackDateIso,
      item: {
        id: `lc-${livechartId}-${airingAt || 0}`,
        title,
        episodeLabel: parsedRel.episodeLabel,
        url: uri,
        kind: 'anime',
        poster,
        audioType: parsedRel.audioType,
        rating,
        year,
        mediaFormat,
        airingAt,
        catalogSource: 'livechart',
        externalIds: { livechartId },
        statusBadge: parsedRel.serviceName || parsedRel.releaseLabel || undefined,
        scheduleMeta,
      },
    });
  };

  if (dayContainers.length > 0) {
    dayContainers.each((_, dayEl) => {
      const $d = $(dayEl);
      const dateAttr = cleanText($d.find('.lc-schedule-heading time[datetime]').first().attr('datetime'));
      const fallbackDateIso = /^\d{4}-\d{2}-\d{2}$/.test(dateAttr) ? dateAttr : undefined;
      $d.find('article.lc-compact-anime-card').each((__, cardEl) => {
        parseCard(cardEl, fallbackDateIso);
      });
    });
  } else {
    $('article.lc-compact-anime-card').each((_, cardEl) => {
      parseCard(cardEl, undefined);
    });
  }

  return entries;
}

function extractTimetableEntries($: cheerio.CheerioAPI): Array<{
  fallbackDateIso?: string;
  item: CatalogMediaItem;
}> {
  const entries: Array<{ fallbackDateIso?: string; item: CatalogMediaItem }> = [];

  $('.lc-timetable-day').each((_, dayEl) => {
    const $d = $(dayEl);
    const dateAttr = cleanText($d.find('.lc-timetable-day__heading time[datetime]').first().attr('datetime'));
    const fallbackDateIso = /^\d{4}-\d{2}-\d{2}$/.test(dateAttr) ? dateAttr : undefined;

    $d.find('.lc-timetable-timeslot').each((__, slotEl) => {
      const $slot = $(slotEl);
      const slotTsRaw = Number.parseInt(cleanText($slot.attr('data-timestamp')), 10);
      const slotTs = Number.isFinite(slotTsRaw) && slotTsRaw > 0 ? slotTsRaw : undefined;

      $slot.find('.lc-timetable-anime-block').each((___, blockEl) => {
        const $b = $(blockEl);
        const livechartId = Number.parseInt(cleanText($b.attr('data-anime-item-id')), 10);
        if (!Number.isFinite(livechartId) || livechartId <= 0) return;

        const romTitle = cleanText($b.attr('data-anime-item-romanized-native-title'));
        const engTitle = cleanText($b.attr('data-anime-item-english-title'));
        const linkTitle = cleanText($b.find('.lc-timetable-anime-block__title').first().text());
        const title = romTitle || linkTitle || engTitle;
        if (!title) return;

        const totalEpsRaw = Number.parseInt(cleanText($b.attr('data-anime-item-total-episodes')), 10);
        const totalEpisodes = Number.isFinite(totalEpsRaw) && totalEpsRaw > 0 ? totalEpsRaw : undefined;

        const img = $b.find('img.lc-timetable-anime-block__poster, img').first();
        const poster = upgradeLiveChartPoster(
          img.attr('src') || img.attr('data-src'),
          img.attr('srcset')
        );

        const relRaw = cleanText($b.find('.lc-timetable-anime-block__label').first().text());
        const parsedRel = parseLiveChartReleaseLabel(relRaw);
        const scheduleHref = cleanText(
          $b.find('a[href*="/schedules/"]').first().attr('href') || $b.attr('href')
        );
        const scheduleIdRaw = scheduleHref.match(/\/anime\/\d+\/schedules\/(\d+)/)?.[1];
        const scheduleId = scheduleIdRaw ? Number.parseInt(scheduleIdRaw, 10) : undefined;

        const streamHref = cleanText(
          $b.find('a.lc-timetable-anime-block__action-button[href^="http"]').first().attr('href')
        );
        const serviceUrl = streamHref && isSafeExternalHttpUrl(streamHref) ? streamHref : undefined;

        const airingAt =
          slotTs ||
          parseTimestampFromRangesAttr(
            $b.find('[data-progress-action-button-episode-ranges-value]').attr(
              'data-progress-action-button-episode-ranges-value'
            )
          );

        const uri = buildLiveChartScheduleUri(livechartId, title, engTitle || undefined);
        const scheduleMeta: ScheduleReleaseInfo = {
          livechartId,
          ...(scheduleId && scheduleId > 0 ? { scheduleId } : {}),
          releaseLabel: parsedRel.releaseLabel,
          hasDub: parsedRel.hasDub,
          hasSub: parsedRel.hasSub,
          isJapaneseBroadcast: parsedRel.isJapaneseBroadcast,
          serviceName: parsedRel.serviceName,
          serviceUrl,
          totalEpisodes,
          englishTitle: engTitle || undefined,
        };

        entries.push({
          fallbackDateIso,
          item: {
            id: `lc-${livechartId}-${airingAt || 0}`,
            title,
            episodeLabel: parsedRel.episodeLabel,
            url: uri,
            kind: 'anime',
            poster,
            audioType: parsedRel.audioType,
            airingAt,
            catalogSource: 'livechart',
            externalIds: { livechartId },
            statusBadge: parsedRel.serviceName || parsedRel.releaseLabel || undefined,
            scheduleMeta,
          },
        });
      });
    });
  });

  return entries;
}

interface LiveChartScheduleEntry {
  fallbackDateIso?: string;
  item: CatalogMediaItem;
}

interface LiveChartScheduleGrouping {
  mode?: LiveChartScheduleMode;
  /** Local timezone offset in minutes relative to UTC (e.g. -180 for BRT / UTC-3). */
  tzOffsetMinutes?: number;
  nowMs?: number;
}

/** Schedule cards of a LiveChart.me /schedule page (Compact Grid, else Timetable layout). */
type NoteSentiment = NonNullable<ScheduleNotice['sentiment']>;

/** LiveChart shows how a note sounds only through its icon. */
function sentimentOfNoteIcon($icon: ReturnType<cheerio.CheerioAPI>): NoteSentiment {
  const look = `${$icon.attr('class') || ''} ${$icon.find('use').first().attr('href') || ''}`.toLowerCase();
  if (look.includes('color-error') || look.includes('negative')) return 'negative';
  if (look.includes('color-success') || look.includes('positive')) return 'positive';
  return 'neutral';
}

/** A note of one day of the weekly schedule, behind the button beside the day's name. */
interface LiveChartDayNote {
  dateIso: string;
  livechartId: number;
  scheduleId?: number;
  title: string;
  /** "Simulcast: Subbed", "Streaming: Dubbed", "Broadcast (Japan)". */
  release: string;
  originalMessage: string;
  sentiment: NoteSentiment;
  sourceUrl: string;
}

function extractDayNotes($: cheerio.CheerioAPI): LiveChartDayNote[] {
  const notes: LiveChartDayNote[] = [];
  $('dialog[id^="notes-"]').each((_, dialogEl) => {
    const dateIso = ($(dialogEl).attr('id') || '').match(/^notes-(\d{4}-\d{2}-\d{2})$/)?.[1];
    if (!dateIso) return;
    $(dialogEl)
      .find('.lcm3-list-item')
      .each((__, itemEl) => {
        const $item = $(itemEl);
        const link = cleanText($item.find('a[href*="/anime/"]').first().attr('href')).match(
          /\/anime\/(\d+)(?:\/schedules\/(\d+))?/
        );
        const about = $item
          .find('.lcm3-list-item__overline > span')
          .map((___, el) => cleanText($(el).text()))
          .get();
        const title = about[about.length - 1];
        const originalMessage = cleanText($item.find('.lcm3-list-item__label-text').first().text());
        if (!link || !title || !originalMessage) return;
        notes.push({
          dateIso,
          livechartId: Number.parseInt(link[1], 10),
          ...(link[2] ? { scheduleId: Number.parseInt(link[2], 10) } : {}),
          title,
          release: about.length > 1 ? about[0] : '',
          originalMessage,
          sentiment: sentimentOfNoteIcon($item.find('svg').first()),
          sourceUrl: `${LIVECHART_ORIGIN}${link[0]}`,
        });
      });
  });
  return notes;
}

interface LiveChartSchedulePage {
  entries: LiveChartScheduleEntry[];
  dayNotes: LiveChartDayNote[];
}

function readLiveChartSchedulePage(html: string): LiveChartSchedulePage {
  const $ = cheerio.load(html);
  const entries = extractCompactGridEntries($);
  return {
    entries: entries.length > 0 ? entries : extractTimetableEntries($),
    dayNotes: extractDayNotes($),
  };
}

/**
 * Parses LiveChart.me /schedule HTML (both Compact Grid and Timetable layouts)
 * and groups entries cleanly by local day sorted chronologically by airing time.
 */
export function parseLiveChartScheduleHtml(
  html: string,
  options: LiveChartScheduleGrouping = {}
): WeeklyCalendarResponse {
  return groupLiveChartEntriesByDay(readLiveChartSchedulePage(html).entries, options);
}

function groupLiveChartEntriesByDay(
  rawEntries: LiveChartScheduleEntry[],
  options: LiveChartScheduleGrouping,
  dayNotices: readonly DayNoticeEntry[] = []
): WeeklyCalendarResponse {
  const mode = options.mode || 'streams';
  const tzOffsetMin = Number.isFinite(options.tzOffsetMinutes)
    ? (options.tzOffsetMinutes as number)
    : -180;
  const nowMs = options.nowMs ?? Date.now();
  const tzShiftMs = tzOffsetMin * 60 * 1000;

  const todayShifted = new Date(nowMs + tzShiftMs);
  const todayIso = `${todayShifted.getUTCFullYear()}-${String(
    todayShifted.getUTCMonth() + 1
  ).padStart(2, '0')}-${String(todayShifted.getUTCDate()).padStart(2, '0')}`;

  type DayMeta = { id: string; label: string; dateIso: string; dateLabel: string; isToday: boolean };
  const byDateIso = new Map<
    string,
    {
      meta: DayMeta;
      items: CatalogMediaItem[];
      notices: CalendarDayNotice[];
      seenKeys: Set<string>;
    }
  >();
  /** The day something falls on for the reader: by its time, or by LiveChart's own date. */
  const dayOf = (atSec: number | undefined, liveChartDateIso: string | undefined) => {
    let meta: DayMeta;
    if (atSec && atSec > 0) {
      meta = formatDayMetaFromUtcDate(new Date(atSec * 1000 + tzShiftMs), todayIso);
    } else if (liveChartDateIso) {
      const [y, m, d] = liveChartDateIso.split('-').map((n) => Number.parseInt(n, 10));
      const synthetic = new Date(Date.UTC(y, (m || 1) - 1, d || 1, 12, 0, 0));
      meta = formatDayMetaFromUtcDate(synthetic, todayIso);
    } else {
      meta = formatDayMetaFromUtcDate(todayShifted, todayIso);
    }
    let bucket = byDateIso.get(meta.dateIso);
    if (!bucket) {
      bucket = { meta, items: [], notices: [], seenKeys: new Set<string>() };
      byDateIso.set(meta.dateIso, bucket);
    }
    return bucket;
  };

  for (const { dateIso, notice } of dayNotices) {
    dayOf(notice.timestampSec, dateIso).notices.push(notice);
  }

  for (const entry of rawEntries) {
    const bucket = dayOf(entry.item.airingAt, entry.fallbackDateIso);

    const dedupeKey = `${entry.item.externalIds?.livechartId || entry.item.title}::${entry.item.episodeLabel || ''}::${entry.item.airingAt || 0}`;
    if (bucket.seenKeys.has(dedupeKey)) continue;
    bucket.seenKeys.add(dedupeKey);
    bucket.items.push(entry.item);
  }

  const sortedDateKeys = Array.from(byDateIso.keys()).sort((a, b) => a.localeCompare(b));
  const days: CalendarDaySection[] = sortedDateKeys.map((key) => {
    const bucket = byDateIso.get(key)!;
    bucket.items.sort((a, b) => {
      const ta = a.airingAt ?? Number.MAX_SAFE_INTEGER;
      const tb = b.airingAt ?? Number.MAX_SAFE_INTEGER;
      if (ta !== tb) return ta - tb;
      return a.title.localeCompare(b.title);
    });
    return {
      id: bucket.meta.id,
      label: bucket.meta.label,
      dateIso: bucket.meta.dateIso,
      dateLabel: bucket.meta.dateLabel,
      isToday: bucket.meta.isToday,
      items: bucket.items,
      ...(bucket.notices.length > 0 ? { notices: bucket.notices } : {}),
    };
  });

  // Put "Hoje" first if present and drop any past days older than yesterday
  const todayIdx = days.findIndex((d) => d.isToday);
  const orderedDays = todayIdx > 0 ? [...days.slice(todayIdx), ...days.slice(0, todayIdx)] : days;

  return {
    days: orderedDays.slice(0, 7),
    sourceMode: orderedDays.length > 0 ? 'live' : 'snapshot',
    scheduleMode: mode,
    fetchedAt: new Date(nowMs).toISOString(),
    catalogSources: ['livechart'],
  };
}

/**
 * Audio languages of each release schedule listed on a LiveChart.me `/anime/<id>/schedules`
 * page, keyed by schedule id (lower-case codes such as "ja", "en", "pt-br", "es-419").
 *
 * The weekly grid only says "Dub" without a language; this page is where the language is.
 * Crunchyroll lists one schedule per dub language, while Netflix, Prime Video, Disney+ and
 * YouTube put every audio track on one schedule.
 */
export function parseLiveChartReleaseScheduleAudio(html: string): Map<number, string[]> {
  const audioBySchedule = new Map<number, string[]>();
  if (!html || !html.includes('auralTracklist')) return audioBySchedule;
  const $ = cheerio.load(html);
  $('[data-controller~="release-schedule"]').each((_, el) => {
    const $s = $(el);
    const idRaw =
      cleanText($s.find('a[href*="/schedules/"]').first().attr('href')).match(/\/schedules\/(\d+)/)?.[1] ||
      cleanText($s.find('[data-release-schedule-follow-button-id]').first().attr('data-release-schedule-follow-button-id'));
    const scheduleId = Number.parseInt(idRaw || '', 10);
    if (!Number.isFinite(scheduleId) || scheduleId <= 0) return;

    let codes: string[] = [];
    try {
      const tracks: unknown = JSON.parse(
        $s.find('[data-release-schedule-info-target="auralTracklist"]').first().attr('data-tracklist-data') || '{}'
      );
      if (tracks && typeof tracks === 'object' && !Array.isArray(tracks)) {
        codes = Object.keys(tracks)
          .map((code) => code.trim().toLowerCase())
          .filter(Boolean);
      }
    } catch {
      codes = [];
    }
    audioBySchedule.set(scheduleId, codes);
  });
  return audioBySchedule;
}

/** Whether a release's audio tracks include a dub in the chosen language. */
export function dubLanguageMatches(
  audioCodes: readonly string[],
  lang: CalendarDubLanguage
): boolean {
  if (lang === 'any') return true;
  return audioCodes.some((raw) => {
    const code = raw.toLowerCase();
    if (lang === 'pt-br') return code === 'pt-br' || code === 'pt';
    if (lang === 'en') return code === 'en' || code.startsWith('en-');
    // Every Spanish dub but Spain's: es-419, es-mx and LiveChart's unspecified "es".
    return code === 'es' || (code.startsWith('es-') && code !== 'es-es');
  });
}

// A release schedule's audio languages hardly ever change, and LiveChart allows only ~15
// requests per 10 s, so checked pages are kept for a week, on the device too (localStorage:
// the Android app's WebView). A schedule added since is fetched again through `needScheduleIds`.
const LIVECHART_SCHEDULE_AUDIO_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_LIVECHART_SCHEDULE_AUDIO_CACHE = 300;
const LIVECHART_SCHEDULE_AUDIO_STORAGE_KEY = 'anisync:livechart_schedule_audio:v1';
const liveChartScheduleAudioCache = new Map<
  number,
  { audio: Map<number, string[]>; expiresAt: number }
>();
const inFlightLiveChartScheduleAudio = new Map<number, Promise<Map<number, string[]> | null>>();
let liveChartScheduleAudioRestored = false;

/** Per anime: [animeId, expiresAt, [scheduleId, audio codes][]]. */
type StoredScheduleAudio = Array<[number, number, Array<[number, string[]]>]>;

function scheduleAudioStorage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' && localStorage !== null ? localStorage : null;
  } catch {
    return null;
  }
}

/** Brings back, once per app start, the pages an earlier start kept. */
function restoreLiveChartScheduleAudio(): void {
  if (liveChartScheduleAudioRestored) return;
  liveChartScheduleAudioRestored = true;
  try {
    const raw = scheduleAudioStorage()?.getItem(LIVECHART_SCHEDULE_AUDIO_STORAGE_KEY);
    if (!raw) return;
    const stored = JSON.parse(raw) as StoredScheduleAudio;
    if (!Array.isArray(stored)) return;
    const now = Date.now();
    for (const entry of stored) {
      if (liveChartScheduleAudioCache.size >= MAX_LIVECHART_SCHEDULE_AUDIO_CACHE) break;
      if (!Array.isArray(entry)) continue;
      const [animeId, expiresAt, schedules] = entry;
      if (
        typeof animeId !== 'number' ||
        !Number.isFinite(animeId) ||
        animeId <= 0 ||
        typeof expiresAt !== 'number' ||
        expiresAt <= now
      ) {
        continue;
      }
      const normalizedId = Math.floor(animeId);
      if (!Array.isArray(schedules) || liveChartScheduleAudioCache.has(normalizedId)) continue;
      const audio = new Map<number, string[]>();
      for (const schedule of schedules) {
        if (
          Array.isArray(schedule) &&
          typeof schedule[0] === 'number' &&
          Number.isFinite(schedule[0]) &&
          schedule[0] > 0 &&
          Array.isArray(schedule[1])
        ) {
          audio.set(
            Math.floor(schedule[0]),
            schedule[1].filter((code): code is string => typeof code === 'string')
          );
        }
      }
      if (audio.size > 0) liveChartScheduleAudioCache.set(normalizedId, { audio, expiresAt });
    }
  } catch {
    // A damaged copy is ignored: those pages are fetched again.
  }
}

function persistLiveChartScheduleAudio(): void {
  try {
    const now = Date.now();
    const stored: StoredScheduleAudio = [];
    for (const [animeId, { audio, expiresAt }] of liveChartScheduleAudioCache.entries()) {
      if (expiresAt <= now) {
        liveChartScheduleAudioCache.delete(animeId);
        continue;
      }
      stored.push([animeId, expiresAt, [...audio.entries()]]);
    }
    scheduleAudioStorage()?.setItem(LIVECHART_SCHEDULE_AUDIO_STORAGE_KEY, JSON.stringify(stored));
  } catch {
    // Storage full or unavailable: the copy in memory still works.
  }
}

export function clearLiveChartScheduleAudioCache(): void {
  liveChartScheduleAudioCache.clear();
  inFlightLiveChartScheduleAudio.clear();
  liveChartScheduleAudioRestored = false;
  try {
    scheduleAudioStorage()?.removeItem(LIVECHART_SCHEDULE_AUDIO_STORAGE_KEY);
  } catch {
    // Nothing kept on this device.
  }
}

/**
 * Fetches (and keeps for 7 days) the audio languages of an anime's release schedules. Fetches
 * again when the kept page lacks one of `needScheduleIds` (a schedule added since). Resolves to
 * `null` when the page cannot be read; failures are not kept.
 */
export async function fetchLiveChartReleaseScheduleAudio(
  fetchHttp: HttpFetcher,
  livechartId: number,
  options: { useCache?: boolean; timeoutMs?: number; needScheduleIds?: readonly number[] } = {}
): Promise<Map<number, string[]> | null> {
  if (!Number.isFinite(livechartId) || livechartId <= 0) return null;
  const id = Math.floor(livechartId);
  const useCache = options.useCache !== false;

  if (useCache) {
    restoreLiveChartScheduleAudio();
    const hit = liveChartScheduleAudioCache.get(id);
    if (hit) {
      if (hit.expiresAt <= Date.now()) {
        liveChartScheduleAudioCache.delete(id);
      } else if ((options.needScheduleIds ?? []).every((scheduleId) => hit.audio.has(scheduleId))) {
        // Refresh LRU recency order on cache hit.
        liveChartScheduleAudioCache.delete(id);
        liveChartScheduleAudioCache.set(id, hit);
        return hit.audio;
      }
    }
    const pending = inFlightLiveChartScheduleAudio.get(id);
    if (pending) return pending;
  }

  const run = (async (): Promise<Map<number, string[]> | null> => {
    try {
      // A background check: LiveChart pages someone is waiting for go first.
      const res = await liveChartRequestLimiter.run(
        () =>
          fetchHttp(`${LIVECHART_ORIGIN}/anime/${id}/schedules`, {
            referer: `${LIVECHART_ORIGIN}/`,
            accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            timeoutMs: options.timeoutMs ?? 6000,
          }),
        'low'
      );
      if (!res.ok || !res.body) return null;
      const audio = parseLiveChartReleaseScheduleAudio(res.body);
      if (audio.size === 0) return null;
      if (useCache) {
        liveChartScheduleAudioCache.delete(id);
        if (liveChartScheduleAudioCache.size >= MAX_LIVECHART_SCHEDULE_AUDIO_CACHE) {
          const oldest = liveChartScheduleAudioCache.keys().next().value;
          if (oldest !== undefined) liveChartScheduleAudioCache.delete(oldest);
        }
        liveChartScheduleAudioCache.set(id, {
          audio,
          expiresAt: Date.now() + LIVECHART_SCHEDULE_AUDIO_TTL_MS,
        });
        persistLiveChartScheduleAudio();
      }
      return audio;
    } catch {
      return null;
    }
  })();

  if (useCache) inFlightLiveChartScheduleAudio.set(id, run);
  try {
    return await run;
  } finally {
    if (inFlightLiveChartScheduleAudio.get(id) === run) {
      inFlightLiveChartScheduleAudio.delete(id);
    }
  }
}

const LIVECHART_HINT_CACHE_TTL_MS = 15 * 60 * 1000;
let cachedLiveChartScheduleItems: { items: CatalogMediaItem[]; expiresAt: number } | null = null;
const inFlightLiveChartScheduleByFetcher = new WeakMap<HttpFetcher, Promise<CatalogMediaItem[]>>();

function rememberLiveChartItems(response: WeeklyCalendarResponse): void {
  const flat: CatalogMediaItem[] = [];
  for (const day of response.days) {
    for (const item of day.items) {
      flat.push(item);
    }
  }
  if (flat.length > 0) {
    cachedLiveChartScheduleItems = {
      items: flat,
      expiresAt: Date.now() + LIVECHART_HINT_CACHE_TTL_MS,
    };
  }
}

async function fetchLiveChartSchedulePage(
  fetchHttp: HttpFetcher,
  mode: LiveChartScheduleMode,
  dubLanguage: CalendarDubLanguage
): Promise<LiveChartSchedulePage> {
  const res = await liveChartRequestLimiter.run(() =>
    fetchHttp(LIVECHART_SCHEDULE_URL, {
      referer: `${LIVECHART_ORIGIN}/`,
      accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      headers: { Cookie: getLiveChartPreferenceCookie(mode, dubLanguage) },
      timeoutMs: 12000,
    })
  );
  if (!res.ok) {
    throw new Error(`LiveChart.me retornou HTTP ${res.status}.`);
  }
  return readLiveChartSchedulePage(res.body);
}

async function forEachWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++];
      await worker(item);
    }
  });
  await Promise.all(runners);
}

/** How many anime schedules pages are fetched at once while checking dub languages. */
const DUB_LANGUAGE_LOOKUP_CONCURRENCY = 4;

/**
 * Per anime, a dub check one calendar load already settled: `null` when its schedules page
 * failed, or a fresh page that does not list a schedule its cards name. Asking LiveChart again
 * seconds later would only repeat the answer, so the rest of the load uses it.
 */
type SettledDubChecks = Map<number, Map<number, string[]> | null>;

/**
 * Keeps "Dub" only on cards whose release has audio in `dubLanguage`, looked up on each
 * anime's schedules page, once per anime. A card that cannot be checked loses its DUB: never
 * invent a dub.
 */
async function confirmDubLanguage(
  fetchHttp: HttpFetcher,
  entries: readonly LiveChartScheduleEntry[],
  dubLanguage: CalendarDubLanguage,
  useCache: boolean,
  settled: SettledDubChecks
): Promise<void> {
  if (dubLanguage === 'any') return;
  const dubCardsByAnime = new Map<number, CatalogMediaItem[]>();
  for (const { item } of entries) {
    const meta = item.scheduleMeta;
    if (!meta?.hasDub) continue;
    const cards = dubCardsByAnime.get(meta.livechartId) || [];
    cards.push(item);
    dubCardsByAnime.set(meta.livechartId, cards);
  }

  await forEachWithConcurrency(
    [...dubCardsByAnime.entries()],
    DUB_LANGUAGE_LOOKUP_CONCURRENCY,
    async ([livechartId, cards]) => {
      const scheduleIds = [...new Set(cards.map((item) => item.scheduleMeta?.scheduleId))].filter(
        (scheduleId): scheduleId is number => scheduleId !== undefined
      );
      let audio = settled.get(livechartId);
      if (audio === undefined && scheduleIds.length > 0) {
        const read = await fetchLiveChartReleaseScheduleAudio(fetchHttp, livechartId, {
          useCache,
          needScheduleIds: scheduleIds,
        });
        // A kept page only comes back with every schedule asked for: one missing means a fresh
        // page that does not list it.
        if (!read || scheduleIds.some((scheduleId) => !read.has(scheduleId))) {
          settled.set(livechartId, read);
        }
        audio = read;
      }
      for (const item of cards) {
        const scheduleId = item.scheduleMeta?.scheduleId;
        const codes = scheduleId !== undefined ? audio?.get(scheduleId) : undefined;
        if (!codes || !dubLanguageMatches(codes, dubLanguage)) {
          item.scheduleMeta!.hasDub = false;
          if (item.audioType === 'DUB') item.audioType = item.scheduleMeta!.hasSub ? 'LEG' : null;
        }
      }
    }
  );
}

function liveChartIdOf(entry: LiveChartScheduleEntry): number | undefined {
  return entry.item.scheduleMeta?.livechartId;
}

function isDubNote(note: LiveChartDayNote): boolean {
  return /\bdub/i.test(note.release);
}

/** The notes about a dub in `dubLanguage`; one that cannot be checked is left out, as DUB tags are. */
async function dubNotesInLanguage(
  fetchHttp: HttpFetcher,
  notes: readonly LiveChartDayNote[],
  dubLanguage: CalendarDubLanguage,
  useCache: boolean
): Promise<LiveChartDayNote[]> {
  const checked = await Promise.all(
    notes.map(async (note) => {
      if (!isDubNote(note) || note.scheduleId === undefined) return false;
      const audio = await fetchLiveChartReleaseScheduleAudio(fetchHttp, note.livechartId, {
        useCache,
        needScheduleIds: [note.scheduleId],
      });
      return dubLanguageMatches(audio?.get(note.scheduleId) || [], dubLanguage);
    })
  );
  return notes.filter((_, index) => checked[index]);
}

/** A calendar notice, with the day LiveChart puts it on. */
interface DayNoticeEntry {
  dateIso: string;
  notice: CalendarDayNotice;
}

/** How long the calendar waits for what its notes still lack (translation, episode, new date). */
const DAY_NOTE_DETAILS_BUDGET_MS = 2500;

async function withinBudget<T>(work: Promise<T>, budgetMs: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), budgetMs);
  });
  try {
    return await Promise.race([work.catch(() => null), late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Runs `load` once per key, however many ask for it. */
function oncePerKey<K, V>(load: (key: K) => Promise<V>): (key: K) => Promise<V> {
  const started = new Map<K, Promise<V>>();
  return (key) => {
    const known = started.get(key);
    if (known) return known;
    const run = load(key);
    started.set(key, run);
    return run;
  };
}

/**
 * Turns the weekly schedule's notes into notices: in Portuguese, and with the episode that waits
 * and its new date, which only the anime's schedules page tells. A note never waits long for
 * those: without them it still says what LiveChart's own dialog says.
 */
async function describeDayNotes(
  fetchHttp: HttpFetcher,
  notes: readonly LiveChartDayNote[],
  useCache: boolean
): Promise<DayNoticeEntry[]> {
  const translate = oncePerKey((text: string) =>
    withinBudget(translateScheduleNoticeToPtBr(fetchHttp, text, { useCache }), DAY_NOTE_DETAILS_BUDGET_MS)
  );
  const pageOf = oncePerKey((livechartId: number) =>
    withinBudget(fetchLiveChartReleaseNotes(fetchHttp, livechartId, useCache), DAY_NOTE_DETAILS_BUDGET_MS)
  );
  return Promise.all(
    notes.map(async (note): Promise<DayNoticeEntry> => {
      const [translated, page] = await Promise.all([translate(note.originalMessage), pageOf(note.livechartId)]);
      const details = page?.notes.find(
        (candidate) =>
          candidate.scheduleId === note.scheduleId && candidate.originalMessage === note.originalMessage
      );
      const isDub = isDubNote(note);
      const isSub = /\bsub|\bsimulcast/i.test(note.release);
      return {
        dateIso: note.dateIso,
        notice: {
          livechartId: note.livechartId,
          title: note.title,
          ...(page?.romanizedTitle ? { romanizedTitle: page.romanizedTitle } : {}),
          url: buildLiveChartScheduleUri(
            note.livechartId,
            page?.romanizedTitle || note.title,
            page?.englishTitle
          ),
          message: translated?.text || note.originalMessage,
          originalMessage: note.originalMessage,
          translationSource: translated?.engine || 'original',
          sentiment: note.sentiment,
          sourceUrl: note.sourceUrl,
          ...(details?.timestampSec ? { timestampSec: details.timestampSec } : {}),
          ...(details?.episodeLabel ? { episodeLabel: details.episodeLabel } : {}),
          ...(details?.episodeAiringAt ? { episodeAiringAt: details.episodeAiringAt } : {}),
          hasDub: isDub,
          hasSub: isSub,
          isJapaneseBroadcast: !isDub && !isSub && /japan|\(jp\)/i.test(note.release),
        },
      };
    })
  );
}

/**
 * Weekly LiveChart.me schedule. With a `dubLanguage` other than 'any', DUB tags only mark
 * dubs in that language, and the dub mode shows, per anime, its dub cards in that language
 * when it has any this week and its Streaming cards otherwise. Each day also brings LiveChart's
 * notes ("No episode"), about the releases the calendar shows.
 */
export async function fetchLiveChartWeeklySchedule(
  fetchHttp: HttpFetcher,
  options: {
    mode?: LiveChartScheduleMode;
    tzOffsetMinutes?: number;
    /** Default 'any': DUB as LiveChart labels it, without checking the language. */
    dubLanguage?: CalendarDubLanguage;
    useCache?: boolean;
    nowMs?: number;
    /** Default true: false leaves out the days' notes, whose details take more requests. */
    withNotices?: boolean;
  } = {}
): Promise<WeeklyCalendarResponse> {
  const mode = options.mode || 'streams';
  const dubLanguage = options.dubLanguage || 'any';
  const useCache = options.useCache !== false;

  // Dub checks this load settled; a failed page leaves DUB off, and the calendar says so.
  const settled: SettledDubChecks = new Map();
  let streamsGridFailed = false;
  let entries: LiveChartScheduleEntry[];
  const describeNotes = async (notes: readonly LiveChartDayNote[]) =>
    options.withNotices === false ? [] : describeDayNotes(fetchHttp, notes, useCache);
  let dayNotices: DayNoticeEntry[];
  if (mode === 'dub' && dubLanguage !== 'any') {
    const [dubPage, streamsPage] = await Promise.all([
      fetchLiveChartSchedulePage(fetchHttp, 'dub', dubLanguage),
      fetchLiveChartSchedulePage(fetchHttp, 'streams', dubLanguage).catch(() => null),
    ]);
    const dubEntries = dubPage.entries;
    await confirmDubLanguage(fetchHttp, dubEntries, dubLanguage, useCache, settled);
    const dubNotes = await dubNotesInLanguage(fetchHttp, dubPage.dayNotes, dubLanguage, useCache);
    const animeWithDub = new Set<number | undefined>(dubNotes.map((note) => note.livechartId));
    if (streamsPage) {
      const dubbedEntries = dubEntries.filter((e) => e.item.scheduleMeta?.hasDub);
      const dubbedAnime = new Set(dubbedEntries.map(liveChartIdOf));
      const otherAnime = streamsPage.entries.filter((e) => !dubbedAnime.has(liveChartIdOf(e)));
      for (const livechartId of dubbedAnime) animeWithDub.add(livechartId);
      const otherNotes = streamsPage.dayNotes.filter((note) => !animeWithDub.has(note.livechartId));
      [dayNotices] = await Promise.all([
        describeNotes([...dubNotes, ...otherNotes]),
        confirmDubLanguage(fetchHttp, otherAnime, dubLanguage, useCache, settled),
      ]);
      entries = [...dubbedEntries, ...otherAnime];
    } else {
      streamsGridFailed = true;
      entries = dubEntries;
      dayNotices = await describeNotes([...dubNotes, ...dubPage.dayNotes.filter((note) => !isDubNote(note))]);
    }
  } else {
    const page = await fetchLiveChartSchedulePage(fetchHttp, mode, dubLanguage);
    entries = page.entries;
    [dayNotices] = await Promise.all([
      describeNotes(page.dayNotes),
      confirmDubLanguage(fetchHttp, entries, dubLanguage, useCache, settled),
    ]);
  }
  const pageFailed = [...settled.values()].some((audio) => audio === null);

  const parsed: WeeklyCalendarResponse = {
    ...groupLiveChartEntriesByDay(
      entries,
      {
        mode,
        tzOffsetMinutes: options.tzOffsetMinutes,
        nowMs: options.nowMs,
      },
      dayNotices
    ),
    ...(dubLanguage !== 'any' ? { dubLanguage } : {}),
    ...(pageFailed || streamsGridFailed ? { dubCheckIncomplete: true } : {}),
  };
  if (mode === 'streams') {
    rememberLiveChartItems(parsed);
  }
  return parsed;
}

/**
 * Looks up an anime in the cached LiveChart.me weekly schedule (fetching once every 15m if empty)
 * to retrieve the exact upcoming episode airing timestamp and total episode count.
 */
export async function findLiveChartScheduleHint(
  fetchHttp: HttpFetcher,
  options: {
    livechartId?: number;
    titles?: string[];
  }
): Promise<LiveChartAnimeScheduleHint | null> {
  const queryTitles = (options.titles || []).map((t) => cleanText(t)).filter(Boolean);
  if (!options.livechartId && queryTitles.length === 0) return null;

  let items =
    cachedLiveChartScheduleItems && cachedLiveChartScheduleItems.expiresAt > Date.now()
      ? cachedLiveChartScheduleItems.items
      : null;

  if (!items) {
    let pending = inFlightLiveChartScheduleByFetcher.get(fetchHttp);
    if (!pending) {
      pending = fetchLiveChartWeeklySchedule(fetchHttp, { mode: 'streams', withNotices: false })
        .then((fetched) => fetched.days.flatMap((d) => d.items))
        .catch(() => [] as CatalogMediaItem[])
        .finally(() => {
          if (inFlightLiveChartScheduleByFetcher.get(fetchHttp) === pending) {
            inFlightLiveChartScheduleByFetcher.delete(fetchHttp);
          }
        });
      inFlightLiveChartScheduleByFetcher.set(fetchHttp, pending);
    }
    items = await pending;
  }

  if (!items || items.length === 0) return null;

  const querySeason = queryTitles
    .map((t) => extractExplicitSeasonNumber(t))
    .find((s): s is number => s !== null);

  let bestItem: CatalogMediaItem | null = null;
  let bestScore = 0;
  let bestSeason: number | null = null;

  for (const item of items) {
    if (!item.airingAt || item.airingAt <= 0) continue;
    const candidates = [
      item.title,
      item.scheduleMeta?.englishTitle,
      item.scheduleMeta?.nativeTitle,
    ].filter((c): c is string => Boolean(c && c.trim()));
    const candSeason = candidates
      .map((c) => extractExplicitSeasonNumber(c))
      .find((s): s is number => s !== null);

    if (options.livechartId && item.externalIds?.livechartId === options.livechartId) {
      bestItem = item;
      bestSeason = candSeason ?? null;
      break;
    }

    if (querySeason && candSeason && querySeason !== candSeason) continue;

    let sim = 0;
    for (const q of queryTitles) {
      for (const c of candidates) {
        sim = Math.max(sim, scoreTitleSimilarity(q, c));
      }
    }
    if (sim >= 0.84 && sim > bestScore) {
      bestScore = sim;
      bestItem = item;
      bestSeason = candSeason ?? null;
    }
  }

  if (!bestItem || !bestItem.airingAt) return null;
  const epNum = parseEpisodeNumberFromLabel(bestItem.episodeLabel);
  if (!epNum) return null;

  return {
    livechartId: bestItem.externalIds?.livechartId,
    episodeNumber: epNum,
    airingAt: bestItem.airingAt,
    totalEpisodes: bestItem.scheduleMeta?.totalEpisodes,
    ...(bestSeason ? { seasonNumber: bestSeason } : {}),
    serviceName: bestItem.scheduleMeta?.serviceName,
    poster: bestItem.poster || undefined,
  };
}

export interface RawLiveChartSchedulingNote {
  originalMessage: string;
  timestampSec?: number;
  sentiment: NoteSentiment;
  sourceUrl?: string;
  serviceName?: string;
  episodeLabel?: string;
  episodeAiringAt?: number;
  /** Release schedule the note belongs to. */
  scheduleId?: number;
}

const DAY_SECONDS = 24 * 60 * 60;
const WEEK_SECONDS = 7 * DAY_SECONDS;

/**
 * The episode a scheduling note is about. A note sits on the card of a release schedule, which
 * names the next episode and when it airs. "No episode" on 29 Dec with EP 13 on 5 Jan: EP 13 was
 * put off to 5 Jan. With EP 12 still to air on 22 Dec, 29 Dec was the week of EP 13.
 */
function episodeOfSchedulingNote(
  episodeLabel: string | undefined,
  airingAt: number | undefined,
  noteAt: number | undefined
): Pick<RawLiveChartSchedulingNote, 'episodeLabel' | 'episodeAiringAt'> {
  if (!episodeLabel || !parseEpisodeNumberFromLabel(episodeLabel)) return {};
  if (!airingAt) return { episodeLabel };
  const late = noteAt ? noteAt - airingAt : 0;
  if (late < DAY_SECONDS / 2) return { episodeLabel, episodeAiringAt: airingAt };
  const weeks = Math.round(late / WEEK_SECONDS);
  const lastNumber = Number.parseInt(episodeLabel.match(/(\d+)$/)?.[1] || '', 10);
  if (weeks < 1 || Math.abs(late - weeks * WEEK_SECONDS) > DAY_SECONDS || !lastNumber) return {};
  return { episodeLabel: `EP ${lastNumber + weeks}` };
}

/** Every scheduling note of an anime's `/anime/<id>` or `/anime/<id>/schedules` page. */
function readSchedulingNotes($: cheerio.CheerioAPI, baseUrl: string): RawLiveChartSchedulingNote[] {
  const results: RawLiveChartSchedulingNote[] = [];

  $('.lc-grid-template-scheduling-note-gist').each((_, el) => {
    const $el = $(el);
    const message = cleanText($el.find('.lc-scheduling-note-gist__message').first().text());
    if (!message) return;

    const datetimeAttr = cleanText($el.find('time[datetime]').first().attr('datetime'));
    let timestampSec: number | undefined;
    if (datetimeAttr) {
      const parsedMs = Date.parse(datetimeAttr);
      if (Number.isFinite(parsedMs) && parsedMs > 0) {
        timestampSec = Math.floor(parsedMs / 1000);
      }
    }

    const sentiment = sentimentOfNoteIcon($el.find('.lc-scheduling-note-gist__icon').first());

    const hrefAttr = cleanText($el.attr('href'));
    let sourceUrl: string | undefined;
    if (hrefAttr) {
      try {
        const resolved = new URL(hrefAttr, baseUrl).toString();
        if (isSafeExternalHttpUrl(resolved)) {
          sourceUrl = resolved;
        }
      } catch {
        // ignore invalid href
      }
    }

    const $card = $el.closest('.lcm3-card');
    const $countdown = $card.find('[data-countdown-bar-timestamp], time[data-timestamp]').first();
    const airingAt = Number.parseInt(
      $countdown.attr('data-countdown-bar-timestamp') || $countdown.attr('data-timestamp') || '',
      10
    );
    // "EP13" on the schedules page, "EP13 · TV (JP)" on the anime's own.
    const release = parseLiveChartReleaseLabel(
      $countdown.attr('data-label') || $card.find('strong').first().parent().text()
    );
    const scheduleId = Number.parseInt(
      ($card.find('a[href*="/schedules/"]').first().attr('href') || '').match(/\/schedules\/(\d+)/)?.[1] || '',
      10
    );

    results.push({
      originalMessage: message,
      ...(timestampSec ? { timestampSec } : {}),
      sentiment,
      ...(sourceUrl ? { sourceUrl } : {}),
      ...(release.serviceName ? { serviceName: release.serviceName } : {}),
      ...episodeOfSchedulingNote(release.episodeLabel, airingAt > 0 ? airingAt : undefined, timestampSec),
      ...(scheduleId > 0 ? { scheduleId } : {}),
    });
  });

  return results;
}

/**
 * Extracts LiveChart.me scheduling notices (e.g. "Recap episode in Japan", delays, special
 * broadcast times) from `/anime/<id>` or `/anime/<id>/schedules` HTML pages.
 */
export function parseLiveChartSchedulingNotesHtml(
  html: string,
  baseUrl: string = LIVECHART_ORIGIN
): RawLiveChartSchedulingNote[] {
  if (!html || !html.includes('scheduling-note-gist')) return [];
  const seen = new Set<string>();
  return readSchedulingNotes(cheerio.load(html), baseUrl).filter((note) => {
    const key = `${note.timestampSec || 0}::${note.originalMessage.toLowerCase()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const LIVECHART_NOTICES_TTL_MS = 15 * 60 * 1000;
const MAX_LIVECHART_NOTICES_CACHE = 120;
const liveChartNoticesCache = new Map<number, { notices: ScheduleNotice[]; expiresAt: number }>();
const inFlightLiveChartNotices = new Map<number, Promise<ScheduleNotice[]>>();

export function clearLiveChartNoticesCache(): void {
  liveChartNoticesCache.clear();
  inFlightLiveChartNotices.clear();
  liveChartReleaseNotesCache.clear();
}

/** What an anime's schedules page tells about its notes, per release schedule. */
interface LiveChartReleaseNotes {
  romanizedTitle?: string;
  englishTitle?: string;
  notes: RawLiveChartSchedulingNote[];
}

const liveChartReleaseNotesCache = new Map<
  number,
  { page: Promise<LiveChartReleaseNotes | null>; expiresAt: number }
>();

async function fetchLiveChartReleaseNotes(
  fetchHttp: HttpFetcher,
  livechartId: number,
  useCache: boolean
): Promise<LiveChartReleaseNotes | null> {
  const kept = useCache ? liveChartReleaseNotesCache.get(livechartId) : undefined;
  if (kept && kept.expiresAt > Date.now()) return kept.page;

  const url = `${LIVECHART_ORIGIN}/anime/${livechartId}/schedules`;
  const page = (async (): Promise<LiveChartReleaseNotes | null> => {
    const res = await liveChartRequestLimiter.run(() =>
      fetchHttp(url, {
        referer: `${LIVECHART_ORIGIN}/`,
        accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        timeoutMs: 6000,
      })
    );
    if (!res.ok || !res.body) return null;
    const $ = cheerio.load(res.body);
    const $anime = $('[data-anime-details-romanized-native-title]').first();
    return {
      romanizedTitle: cleanText($anime.attr('data-anime-details-romanized-native-title')) || undefined,
      englishTitle: cleanText($anime.attr('data-anime-details-english-title')) || undefined,
      notes: readSchedulingNotes($, url),
    };
  })().catch(() => null);

  if (useCache) {
    liveChartReleaseNotesCache.delete(livechartId);
    if (liveChartReleaseNotesCache.size >= MAX_LIVECHART_NOTICES_CACHE) {
      const oldest = liveChartReleaseNotesCache.keys().next().value;
      if (oldest !== undefined) liveChartReleaseNotesCache.delete(oldest);
    }
    const entry = { page, expiresAt: Date.now() + LIVECHART_NOTICES_TTL_MS };
    liveChartReleaseNotesCache.set(livechartId, entry);
    // A page that failed is asked for again next time.
    void page.then((read) => {
      if (!read && liveChartReleaseNotesCache.get(livechartId) === entry) {
        liveChartReleaseNotesCache.delete(livechartId);
      }
    });
  }
  return page;
}

/**
 * Fetches active scheduling notices for a LiveChart.me anime ID and translates each English
 * notice to PT-BR using the app's existing DeepL -> Google Translate pipeline.
 */
export async function fetchLiveChartAnimeSchedulingNotices(
  fetchHttp: HttpFetcher,
  livechartId: number,
  options: { useCache?: boolean; timeoutMs?: number } = {}
): Promise<ScheduleNotice[]> {
  if (!Number.isFinite(livechartId) || livechartId <= 0) return [];
  const id = Math.floor(livechartId);
  const useCache = options.useCache !== false;
  const timeoutMs = options.timeoutMs ?? 4500;

  if (useCache) {
    const hit = liveChartNoticesCache.get(id);
    if (hit && hit.expiresAt > Date.now()) {
      return hit.notices;
    }
    if (hit) liveChartNoticesCache.delete(id);
    const pending = inFlightLiveChartNotices.get(id);
    if (pending) return pending;
  }

  const run = (async (): Promise<ScheduleNotice[]> => {
    try {
      const animePageUrl = `${LIVECHART_ORIGIN}/anime/${id}`;
      const res = await liveChartRequestLimiter.run(() =>
        fetchHttp(animePageUrl, {
          referer: `${LIVECHART_ORIGIN}/`,
          accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          timeoutMs,
        })
      );
      if (!res.ok || !res.body) return [];

      const rawNotes = parseLiveChartSchedulingNotesHtml(res.body, animePageUrl);
      if (rawNotes.length === 0) return [];

      const translated = await Promise.all(
        rawNotes.slice(0, 4).map(async (note): Promise<ScheduleNotice> => {
          const trans = await translateScheduleNoticeToPtBr(fetchHttp, note.originalMessage, {
            useCache,
            timeoutMs: Math.min(timeoutMs, 3500),
          }).catch(() => null);
          return {
            message: trans?.text || note.originalMessage,
            originalMessage: note.originalMessage,
            ...(note.timestampSec ? { timestampSec: note.timestampSec } : {}),
            sentiment: note.sentiment,
            translationSource: trans?.engine || 'original',
            ...(note.sourceUrl ? { sourceUrl: note.sourceUrl } : {}),
            ...(note.serviceName ? { serviceName: note.serviceName } : {}),
            ...(note.episodeLabel ? { episodeLabel: note.episodeLabel } : {}),
            ...(note.episodeAiringAt ? { episodeAiringAt: note.episodeAiringAt } : {}),
          };
        })
      );

      if (useCache) {
        if (liveChartNoticesCache.size >= MAX_LIVECHART_NOTICES_CACHE) {
          const oldest = liveChartNoticesCache.keys().next().value;
          if (oldest !== undefined) liveChartNoticesCache.delete(oldest);
        }
        liveChartNoticesCache.set(id, {
          notices: translated,
          expiresAt: Date.now() + LIVECHART_NOTICES_TTL_MS,
        });
      }

      return translated;
    } catch {
      return [];
    }
  })();

  if (useCache) {
    inFlightLiveChartNotices.set(id, run);
  }
  try {
    return await run;
  } finally {
    if (inFlightLiveChartNotices.get(id) === run) {
      inFlightLiveChartNotices.delete(id);
    }
  }
}

/** Catalogs may give only the day of an episode, in Japan's time or in the reader's. */
const EPISODE_DATE_SLACK_SECONDS = 1.5 * DAY_SECONDS;

/**
 * Which of the app's episodes a notice is about: the first one that had not aired by then. The
 * app counts by its own seasons, while LiveChart starts each "Part 2" from one; and TheTVDB may
 * still give the date the episode had before it was put off.
 */
export function episodeOfScheduleNotice<
  T extends Pick<AnimeEpisodeLink, 'seasonNumber' | 'episodeNumber' | 'airingAt'>,
>(notice: ScheduleNotice, episodes: readonly T[]): T | null {
  const noticeAt = notice.timestampSec || notice.episodeAiringAt;
  if (!notice.episodeLabel || !noticeAt) return null;
  const inOrder = episodes
    .filter((ep) => ep.seasonNumber !== 0 && ep.episodeNumber !== null)
    .sort(
      (a, b) =>
        (a.seasonNumber ?? 1) - (b.seasonNumber ?? 1) || (a.episodeNumber ?? 0) - (b.episodeNumber ?? 0)
    );
  let aired = -1;
  inOrder.forEach((ep, index) => {
    if (ep.airingAt && ep.airingAt < noticeAt - EPISODE_DATE_SLACK_SECONDS) aired = index;
  });
  const next = inOrder[aired + 1];
  if (!next) return null;
  if (!next.airingAt) return aired >= 0 && next.seasonNumber === inOrder[aired].seasonNumber ? next : null;
  const latest = notice.episodeAiringAt ?? noticeAt + 3 * WEEK_SECONDS;
  return next.airingAt <= latest + EPISODE_DATE_SLACK_SECONDS ? next : null;
}

/** "05 jan", in the reader's time zone. */
function formatNoticeDay(date: Date): string {
  const monthLabel = MONTH_ABBR_PT[date.getMonth()] || String(date.getMonth() + 1).padStart(2, '0');
  return `${String(date.getDate()).padStart(2, '0')} ${monthLabel}`;
}

function formatNoticeTime(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/**
 * Formats a schedule notice line for display (e.g. "11:30: Episódio de recapitulação no Japão",
 * plus the date label when the timestamp falls on another day, and the new date and time of an
 * episode that was put off).
 */
export function formatScheduleNoticeDisplay(
  notice: ScheduleNotice,
  nowMs: number = Date.now()
): { timePrefix?: string; dateLabel?: string; newDateLabel?: string; text: string } {
  const message = cleanText(notice.message || notice.originalMessage);
  if (!notice.timestampSec || !Number.isFinite(notice.timestampSec) || notice.timestampSec <= 0) {
    return { text: message };
  }
  const dt = new Date(notice.timestampSec * 1000);
  if (Number.isNaN(dt.getTime())) {
    return { text: message };
  }
  const timePrefix = formatNoticeTime(dt);

  const now = new Date(nowMs);
  const isSameDay =
    dt.getFullYear() === now.getFullYear() &&
    dt.getMonth() === now.getMonth() &&
    dt.getDate() === now.getDate();
  const dateLabel = isSameDay ? undefined : formatNoticeDay(dt);
  const airsAt =
    notice.episodeAiringAt && notice.episodeAiringAt > notice.timestampSec
      ? new Date(notice.episodeAiringAt * 1000)
      : null;

  return {
    timePrefix,
    ...(dateLabel ? { dateLabel } : {}),
    ...(airsAt ? { newDateLabel: `${formatNoticeDay(airsAt)}, ${formatNoticeTime(airsAt)}` } : {}),
    text: `${timePrefix}: ${message}`,
  };
}
