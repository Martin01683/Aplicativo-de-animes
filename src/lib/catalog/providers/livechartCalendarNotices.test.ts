import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetDeeplTranslatorState } from '../../deeplTranslate.ts';
import type { HttpFetcher } from '../../httpTypes.ts';
import type { CalendarDayNotice, WeeklyCalendarResponse } from '../../types.ts';
import { liveChartRequestLimiter } from '../livechartRateLimit.ts';
import {
  clearLiveChartNoticesCache,
  clearLiveChartScheduleAudioCache,
  fetchLiveChartWeeklySchedule,
} from './livechartProvider.ts';

const sec = (iso: string) => Math.floor(Date.parse(iso) / 1000);
/** Tuesday, 22 Dec 2026, 20:00 in São Paulo. */
const NOW_MS = Date.parse('2026-12-22T23:00:00Z');

interface Card {
  animeId: number;
  title: string;
  scheduleId: number;
  label: string;
  airingAt: string;
}

interface DayNote {
  animeId: number;
  scheduleId: number;
  release: string;
  title: string;
  message: string;
}

/** One day of LiveChart's weekly schedule, with the notes its header button opens. */
function day(date: string, cards: Card[], notes: DayNote[] = []): string {
  const items = notes
    .map(
      (note) => `
        <div class="lcm3-list-item lcm3-list-item--segmented">
          <a href="/anime/${note.animeId}/schedules/${note.scheduleId}" class="lcm3-list-item__interaction-delegate"></a>
          <svg class="lcm3-list-item__leading-icon lc-icon lcm3-icon-color-error"><use href="#ic-sentiment_negative--rw4g0f0s24"></use></svg>
          <div class="flex flex-col grow shrink overflow-hidden">
            <span class="flex gap-4dp lcm3-list-item__overline truncate"><span class="shrink-1 truncate">${note.release}</span><span class="shrink-0">·</span><span class="shrink-1 truncate">${note.title}</span></span>
            <span class="lcm3-list-item__label-text truncate">${note.message}</span>
          </div>
        </div>`
    )
    .join('');
  const dialog = notes.length
    ? `<dialog class="lcm3-dialog-host" id="notes-${date}">
        <div class="lcm3-dialog__header">Scheduling Notes: <time datetime="${date}">${date}</time></div>
        <div class="lcm3-dialog__content"><div class="lcm3-list lcm3-list--segmented">${items}</div>
          <div class="mt-16dp">Scheduling information, including scheduling notes, is maintained independently by LiveChart.me.</div></div>
      </dialog>`
    : '';
  const articles = cards
    .map(
      (card) => `
        <article class="lc-compact-anime-card" data-anime-item-id="${card.animeId}"
          data-anime-item-romanized-native-title="${card.title}">
          <a href="/anime/${card.animeId}/schedules/${card.scheduleId}" class="lc-compact-anime-card__release-state">
            <div>${card.label}</div>
            <time data-controller="countdown" data-timestamp="${sec(card.airingAt)}"></time>
          </a>
        </article>`
    )
    .join('');
  return `<div data-controller="schedule-day mark-filterable-collection">
      <div class="lc-schedule-heading"><time datetime="${date}">${date}</time>${dialog}</div>${articles}</div>`;
}

interface ReleaseSchedule {
  id: number;
  label: string;
  airsAt: string;
  audio?: string[];
  note?: { at: string; message: string };
}

/** LiveChart's /anime/<id>/schedules page: one card per release schedule. */
function schedulesPage(animeId: number, titles: { romanized: string; english?: string }, schedules: ReleaseSchedule[]) {
  const cards = schedules
    .map((schedule) => {
      const tracks = Object.fromEntries((schedule.audio || ['ja']).map((code) => [code, [[code], [code]]]));
      const note = schedule.note
        ? `<a class="p-8dp grid lc-grid-template-scheduling-note-gist">
            <svg class="lc-scheduling-note-gist__icon lcm3-icon-color-error"><use href="#ic-sentiment_negative--x"></use></svg>
            <div class="lc-scheduling-note-gist__supporting-text">Scheduling note · <time datetime="${schedule.note.at}">x</time></div>
            <div class="lc-scheduling-note-gist__message">${schedule.note.message}</div></a>`
        : '';
      return `<article data-controller="release-schedule" class="lc-release-schedule-card self-start lcm3-card lcm3-card--elevated">
          <a href="/anime/${animeId}/schedules/${schedule.id}" class="lcm3-card__interaction-delegate"></a>
          <time data-controller="countdown" data-timestamp="${sec(schedule.airsAt)}" data-label="${schedule.label}" class="lc-text-countdown">${schedule.label}: ~d</time>
          <span data-release-schedule-info-target="auralTracklist" data-tracklist-data="${JSON.stringify(tracks).replace(/"/g, '&quot;')}"></span>
          ${note}
        </article>`;
    })
    .join('');
  return `<div data-controller="anime-details" data-anime-details-id="${animeId}"
      data-anime-details-romanized-native-title="${titles.romanized}"
      ${titles.english ? `data-anime-details-english-title="${titles.english}"` : ''}>${cards}</div>`;
}

const PT: Record<string, string> = {
  'No episode': 'Sem episódio',
  'No episode next 2 weeks': 'Sem episódio nas próximas 2 semanas',
  'Special program': 'Programa especial',
};

function liveChartSite(site: {
  streams: string;
  dub?: string;
  schedules?: Record<number, string>;
  failing?: number[];
  neverAnswers?: number[];
}) {
  const requests: string[] = [];
  const fetchHttp: HttpFetcher = async (url, options) => {
    requests.push(url);
    const ok = (body: string) => ({ status: 200, ok: true, finalUrl: url, body });
    if (url.startsWith('https://www.livechart.me/schedule?')) {
      return ok((options?.headers?.Cookie || '').includes('ps%3Dabm') ? site.dub || '' : site.streams);
    }
    const animeId = Number(url.match(/livechart\.me\/anime\/(\d+)\/schedules$/)?.[1]);
    if (site.neverAnswers?.includes(animeId)) return new Promise(() => {});
    if (animeId && site.schedules?.[animeId] && !site.failing?.includes(animeId)) return ok(site.schedules[animeId]);
    if (url.includes('translate.googleapis.com')) {
      const q = new URL(url).searchParams.get('q') || '';
      return ok(JSON.stringify([[[PT[q] || q, q]], null, 'en']));
    }
    return { status: 500, ok: false, finalUrl: url, body: '' };
  };
  return { fetchHttp, requests };
}

const FRIEREN: Card = {
  animeId: 1,
  title: 'Sousou no Frieren',
  scheduleId: 11,
  label: '<strong>EP4</strong> · Sub - Crunchyroll',
  airingAt: '2026-12-22T14:00:00Z',
};
const RAYEARTH_NOTE: DayNote = {
  animeId: 12737,
  scheduleId: 20066,
  release: 'Simulcast: Subbed',
  title: 'Magic Knight Rayearth (2026)',
  message: 'No episode next 2 weeks',
};
const RAYEARTH_PAGE = schedulesPage(
  12737,
  { romanized: 'Mahou Kishi Rayearth (2026)', english: 'Magic Knight Rayearth (2026)' },
  [
    { id: 12794, label: 'EP11', airsAt: '2027-01-06T14:45:00Z', note: { at: '2026-12-23T14:45:00Z', message: 'No episode next 2 weeks' } },
    { id: 20066, label: 'EP11', airsAt: '2027-01-06T15:15:00Z', note: { at: '2026-12-23T15:15:00Z', message: 'No episode next 2 weeks' } },
    { id: 20080, label: 'EP9', airsAt: '2026-12-23T15:15:00Z', audio: ['pt-br'] },
    { id: 20081, label: 'EP7', airsAt: '2026-12-30T15:15:00Z', audio: ['en'], note: { at: '2026-12-23T15:15:00Z', message: 'No episode' } },
  ]
);

function noticesOf(calendar: WeeklyCalendarResponse, dateIso: string): CalendarDayNotice[] {
  return calendar.days.find((entry) => entry.dateIso === dateIso)?.notices || [];
}

describe("LiveChart weekly schedule: each day's scheduling notes", () => {
  beforeEach(() => {
    clearLiveChartScheduleAudioCache();
    clearLiveChartNoticesCache();
    resetDeeplTranslatorState();
    liveChartRequestLimiter.reset();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('brings the note to its day, in Portuguese, with the episode that waits and its new date', async () => {
    const site = liveChartSite({
      streams: day('2026-12-22', [FRIEREN]) + day('2026-12-23', [], [RAYEARTH_NOTE]),
      schedules: { 12737: RAYEARTH_PAGE },
    });
    const calendar = await fetchLiveChartWeeklySchedule(site.fetchHttp, { tzOffsetMinutes: -180, useCache: false, nowMs: NOW_MS });

    // A day that only has a note is still a day of the week.
    expect(calendar.days.map((entry) => [entry.dateIso, entry.items.length])).toEqual([
      ['2026-12-22', 1],
      ['2026-12-23', 0],
    ]);
    expect(calendar.days[1].label).toBe('Quarta');
    expect(noticesOf(calendar, '2026-12-22')).toEqual([]);
    const [notice, ...others] = noticesOf(calendar, '2026-12-23');
    expect(others).toEqual([]);
    expect(notice).toMatchObject({
      livechartId: 12737,
      title: 'Magic Knight Rayearth (2026)',
      romanizedTitle: 'Mahou Kishi Rayearth (2026)',
      message: 'Sem episódio nas próximas 2 semanas',
      originalMessage: 'No episode next 2 weeks',
      translationSource: 'google',
      sentiment: 'negative',
      episodeLabel: 'EP 11',
      timestampSec: sec('2026-12-23T15:15:00Z'),
      episodeAiringAt: sec('2027-01-06T15:15:00Z'),
      hasSub: true,
      hasDub: false,
      isJapaneseBroadcast: false,
      sourceUrl: 'https://www.livechart.me/anime/12737/schedules/20066',
    });
    // Opens the same page as a card of this anime would.
    expect(decodeURIComponent(notice.url)).toContain('12737~Mahou Kishi Rayearth (2026)~Magic Knight Rayearth (2026)');
  });

  it('puts the note on the day of the reader, not of the time zone LiveChart answered in', async () => {
    const site = liveChartSite({
      streams: day('2026-12-22', [FRIEREN]) + day('2026-12-26', [], [
        { animeId: 13448, scheduleId: 17597, release: 'Simulcast: Subbed', title: 'KERORO☆', message: 'Special program' },
      ]),
      schedules: {
        13448: schedulesPage(13448, { romanized: 'Keroro Gunsou☆' }, [
          { id: 17597, label: 'EP13', airsAt: '2027-01-09T01:00:00Z', note: { at: '2026-12-26T01:00:00Z', message: 'Special program' } },
        ]),
      },
    });
    const calendar = await fetchLiveChartWeeklySchedule(site.fetchHttp, { tzOffsetMinutes: -180, useCache: false, nowMs: NOW_MS });
    expect(noticesOf(calendar, '2026-12-25').map((notice) => notice.title)).toEqual(['KERORO☆']);
    expect(calendar.days.some((entry) => entry.dateIso === '2026-12-26')).toBe(false);
  });

  it('still brings the note when the page of its schedule fails, on the day LiveChart gave', async () => {
    const site = liveChartSite({
      streams: day('2026-12-22', [FRIEREN]) + day('2026-12-23', [], [RAYEARTH_NOTE]),
      schedules: { 12737: RAYEARTH_PAGE },
      failing: [12737],
    });
    const calendar = await fetchLiveChartWeeklySchedule(site.fetchHttp, { tzOffsetMinutes: -180, useCache: false, nowMs: NOW_MS });
    const [notice] = noticesOf(calendar, '2026-12-23');
    expect(notice.message).toBe('Sem episódio nas próximas 2 semanas');
    expect(notice.episodeLabel).toBeUndefined();
    expect(decodeURIComponent(notice.url)).toContain('12737~Magic Knight Rayearth (2026)');
  });

  it('does not hold the calendar back for a page that does not answer', async () => {
    vi.useFakeTimers({ now: NOW_MS });
    const site = liveChartSite({
      streams: day('2026-12-22', [FRIEREN]) + day('2026-12-23', [], [RAYEARTH_NOTE]),
      neverAnswers: [12737],
    });
    let calendar: WeeklyCalendarResponse | null = null;
    void fetchLiveChartWeeklySchedule(site.fetchHttp, { tzOffsetMinutes: -180, useCache: false, nowMs: NOW_MS }).then((value) => {
      calendar = value;
    });
    await vi.advanceTimersByTimeAsync(3000);
    expect(calendar).not.toBeNull();
    expect(noticesOf(calendar!, '2026-12-23')[0].message).toBe('Sem episódio nas próximas 2 semanas');
  });

  it('asks for each text and each anime once, and nothing at all in a week without notes', async () => {
    const note = (animeId: number, scheduleId: number): DayNote => ({
      animeId,
      scheduleId,
      release: 'Broadcast (Japan)',
      title: `Anime ${animeId}`,
      message: 'No episode',
    });
    const site = liveChartSite({
      streams: day('2026-12-22', [FRIEREN]) + day('2026-12-23', [], [note(21, 210), note(22, 220)]) + day('2026-12-24', [], [note(21, 210)]),
    });
    const calendar = await fetchLiveChartWeeklySchedule(site.fetchHttp, { tzOffsetMinutes: -180, useCache: false, nowMs: NOW_MS });
    expect(noticesOf(calendar, '2026-12-23').map((notice) => notice.message)).toEqual(['Sem episódio', 'Sem episódio']);
    expect(noticesOf(calendar, '2026-12-23')[0].isJapaneseBroadcast).toBe(true);
    expect(site.requests.filter((url) => url.includes('translate.googleapis.com'))).toHaveLength(1);
    expect(site.requests.filter((url) => url.endsWith('/anime/21/schedules'))).toHaveLength(1);

    const quiet = liveChartSite({ streams: day('2026-12-22', [FRIEREN]) });
    const quietWeek = await fetchLiveChartWeeklySchedule(quiet.fetchHttp, { tzOffsetMinutes: -180, useCache: false, nowMs: NOW_MS });
    expect(quietWeek.days[0].notices).toBeUndefined();
    expect(quiet.requests).toHaveLength(1);
  });

  it('costs nothing to an anime page, which only looks for the next episode', async () => {
    const site = liveChartSite({
      streams: day('2026-12-22', [FRIEREN]) + day('2026-12-23', [], [RAYEARTH_NOTE]),
      schedules: { 12737: RAYEARTH_PAGE },
    });
    // A fresh module: the week loaded by the other tests is kept in this one.
    vi.resetModules();
    const { findLiveChartScheduleHint } = await import('./livechartProvider.ts');
    const hint = await findLiveChartScheduleHint(site.fetchHttp, { livechartId: 1 });
    expect(hint?.episodeNumber).toBe(4);
    expect(site.requests).toEqual(['https://www.livechart.me/schedule?layout=compact_grid']);
  });

  describe('Dublados', () => {
    const DUB_CARD = (scheduleId: number): Card => ({
      animeId: 12737,
      title: 'Mahou Kishi Rayearth (2026)',
      scheduleId,
      label: '<strong>EP9</strong> · Streaming: Dub - Crunchyroll',
      airingAt: '2026-12-23T15:15:00Z',
    });
    const streams = day('2026-12-22', [FRIEREN]) + day('2026-12-23', [], [RAYEARTH_NOTE]);

    it('leaves out the note of the subtitled release when the dub airs that week', async () => {
      const site = liveChartSite({
        streams,
        dub: day('2026-12-22', [FRIEREN]) + day('2026-12-23', [DUB_CARD(20080)]),
        schedules: { 12737: RAYEARTH_PAGE, 1: schedulesPage(1, { romanized: 'Sousou no Frieren' }, []) },
      });
      const calendar = await fetchLiveChartWeeklySchedule(site.fetchHttp, {
        mode: 'dub',
        dubLanguage: 'pt-br',
        tzOffsetMinutes: -180,
        useCache: false,
        nowMs: NOW_MS,
      });
      expect(calendar.days.find((entry) => entry.dateIso === '2026-12-23')?.items).toHaveLength(1);
      expect(noticesOf(calendar, '2026-12-23')).toEqual([]);
    });

    it('goes by the subtitled release when the dub with the note is in another language', async () => {
      const site = liveChartSite({
        streams,
        dub:
          day('2026-12-22', [FRIEREN]) +
          day('2026-12-23', [], [{ ...RAYEARTH_NOTE, scheduleId: 20081, release: 'Streaming: Dubbed', message: 'No episode' }]),
        schedules: { 12737: RAYEARTH_PAGE },
      });
      const load = (dubLanguage: 'pt-br' | 'en') =>
        fetchLiveChartWeeklySchedule(site.fetchHttp, { mode: 'dub', dubLanguage, tzOffsetMinutes: -180, useCache: false, nowMs: NOW_MS });

      const ptBr = noticesOf(await load('pt-br'), '2026-12-23');
      expect(ptBr.map((notice) => [notice.message, notice.episodeLabel, notice.hasDub])).toEqual([
        ['Sem episódio nas próximas 2 semanas', 'EP 11', false],
      ]);
      const english = noticesOf(await load('en'), '2026-12-23');
      expect(english.map((notice) => [notice.message, notice.episodeLabel, notice.hasDub])).toEqual([
        ['Sem episódio', 'EP 7', true],
      ]);
    });
  });
});
