import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HttpFetcher } from '../../httpTypes.ts';
import { liveChartRequestLimiter } from '../livechartRateLimit.ts';
import type { CatalogMediaItem, WeeklyCalendarResponse } from '../../types.ts';
import {
  clearLiveChartScheduleAudioCache,
  dubLanguageMatches,
  fetchLiveChartReleaseScheduleAudio,
  fetchLiveChartWeeklySchedule,
  parseLiveChartReleaseScheduleAudio,
  parseLiveChartScheduleHtml,
} from './livechartProvider.ts';

/** One release schedule card as LiveChart's /anime/<id>/schedules page renders it. */
function scheduleCard(animeId: number, scheduleId: number, audio: string[]): string {
  const tracks = Object.fromEntries(audio.map((code) => [code, [[code.toUpperCase()], [code]]]));
  const tracklist = JSON.stringify(tracks).replace(/"/g, '&quot;');
  return `
    <article data-controller="release-schedule" class="lc-release-schedule-card">
      <a href="/anime/${animeId}/schedules/${scheduleId}" class="lcm3-card__interaction-delegate"></a>
      <time data-controller="countdown" data-timestamp="1796652000" data-label="EP7">EP7</time>
      <div data-controller="release-schedule-info">
        <span data-release-schedule-info-target="auralTracklist" data-controller="tracklist"
          data-tracklist-data="${tracklist}" data-tracklist-original-language-codes="[]">${audio.join(' ')}</span>
        <span data-release-schedule-info-target="textualTracklist" data-controller="tracklist"
          data-tracklist-data="{&quot;pt-br&quot;:[[&quot;PT-BR&quot;],[&quot;Portuguese&quot;]]}">PT-BR</span>
      </div>
      <div class="contents" data-controller="release-schedule-follow-button anchor-positioning"
        data-release-schedule-follow-button-id="${scheduleId}"
        data-release-schedule-follow-button-anime-id="${animeId}"></div>
    </article>`;
}

function schedulesPage(animeId: number, cards: Array<[scheduleId: number, audio: string[]]>): string {
  return `<main>${cards.map(([id, audio]) => scheduleCard(animeId, id, audio)).join('\n')}</main>`;
}

// PSYREN (13426): Crunchyroll subbed simulcast, plus one dub schedule per language.
const PSYREN_SCHEDULES = schedulesPage(13426, [
  [19468, ['ja']],
  [20037, ['en']],
  [20041, ['pt-br']],
]);

function fakeFetcher(pages: Array<{ match: RegExp; body: string; status?: number }>) {
  const calls: string[] = [];
  const fetchHttp: HttpFetcher = async (url) => {
    calls.push(url);
    const page = pages.find((p) => p.match.test(url));
    const status = page ? page.status ?? 200 : 404;
    return { status, ok: status >= 200 && status < 300, finalUrl: url, body: page?.body ?? '' };
  };
  return { fetchHttp, calls };
}

describe('LiveChart release schedule audio languages', () => {
  beforeEach(() => {
    clearLiveChartScheduleAudioCache();
    liveChartRequestLimiter.reset();
  });

  it('parses the audio languages of each release schedule on /anime/<id>/schedules', () => {
    const audio = parseLiveChartReleaseScheduleAudio(
      `${PSYREN_SCHEDULES}${scheduleCard(13426, 20500, ['ja', 'en', 'pt-br'])}`
    );
    expect(audio.get(19468)).toEqual(['ja']);
    expect(audio.get(20037)).toEqual(['en']);
    expect(audio.get(20041)).toEqual(['pt-br']);
    expect(audio.get(20500)).toEqual(['ja', 'en', 'pt-br']);
    expect(audio.size).toBe(4);
  });

  it('matches dub languages: PT-BR takes pt-br/pt, English any en variant, Spanish anything but Spain', () => {
    expect(dubLanguageMatches(['pt-br'], 'pt-br')).toBe(true);
    expect(dubLanguageMatches(['ja', 'pt'], 'pt-br')).toBe(true);
    expect(dubLanguageMatches(['pt-pt'], 'pt-br')).toBe(false);
    expect(dubLanguageMatches(['en', 'ja'], 'pt-br')).toBe(false);
    expect(dubLanguageMatches(['en-us'], 'en')).toBe(true);
    expect(dubLanguageMatches(['en'], 'en')).toBe(true);
    expect(dubLanguageMatches(['pt-br'], 'en')).toBe(false);
    expect(dubLanguageMatches(['es-419'], 'es-419')).toBe(true);
    expect(dubLanguageMatches(['es-mx'], 'es-419')).toBe(true);
    expect(dubLanguageMatches(['es'], 'es-419')).toBe(true);
    expect(dubLanguageMatches(['es-es'], 'es-419')).toBe(false);
    expect(dubLanguageMatches([], 'any')).toBe(true);
  });

  it('reads the release schedule id from each weekly grid card', () => {
    const html = `
      <div data-controller="schedule-day">
        <article class="lc-compact-anime-card" data-anime-item-id="13508"
          data-anime-item-romanized-native-title="Horemajo">
          <a href="/anime/13508/schedules/20077" class="lc-compact-anime-card__release-state">
            <div><strong>EP10</strong> · Sub - Crunchyroll</div>
            <time data-controller="countdown" data-timestamp="1796646600"></time>
          </a>
        </article>
      </div>`;
    const parsed = parseLiveChartScheduleHtml(html, {
      tzOffsetMinutes: -180,
      nowMs: Date.parse('2026-12-07T12:00:00Z'),
    });
    expect(parsed.days[0].items[0].scheduleMeta?.scheduleId).toBe(20077);
  });

  it('keeps a schedules page for later, and fetches it again when a card names a schedule it does not list', async () => {
    let body = PSYREN_SCHEDULES;
    const calls: string[] = [];
    const fetchHttp: HttpFetcher = async (url) => {
      calls.push(url);
      return { status: 200, ok: true, finalUrl: url, body };
    };

    const first = await fetchLiveChartReleaseScheduleAudio(fetchHttp, 13426, { needScheduleIds: [20041] });
    expect(first?.get(20041)).toEqual(['pt-br']);
    expect(calls).toEqual(['https://www.livechart.me/anime/13426/schedules']);

    // A new PT-BR dub schedule shows up on LiveChart after the page was cached.
    body = `${PSYREN_SCHEDULES}${scheduleCard(13426, 20999, ['pt-br'])}`;
    const second = await fetchLiveChartReleaseScheduleAudio(fetchHttp, 13426, { needScheduleIds: [20037, 20999] });
    expect(second?.get(20999)).toEqual(['pt-br']);
    expect(calls).toHaveLength(2);

    await fetchLiveChartReleaseScheduleAudio(fetchHttp, 13426, { needScheduleIds: [20037, 20041] });
    expect(calls).toHaveLength(2);
  });

  describe('kept on the device', () => {
    let stored: Map<string, string>;
    beforeEach(() => {
      stored = new Map();
      vi.stubGlobal('localStorage', {
        getItem: (key: string) => stored.get(key) ?? null,
        setItem: (key: string, value: string) => void stored.set(key, value),
        removeItem: (key: string) => void stored.delete(key),
      });
    });
    afterEach(() => {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    });

    /** A new app start: the provider module loads again, over the same storage. */
    async function restartedProvider() {
      vi.resetModules();
      return import('./livechartProvider.ts');
    }
    const psyrenSite = () => fakeFetcher([{ match: /\/anime\/13426\/schedules$/, body: PSYREN_SCHEDULES }]);

    it('keeps the audio languages it checked when the app starts again', async () => {
      await fetchLiveChartReleaseScheduleAudio(psyrenSite().fetchHttp, 13426, { needScheduleIds: [20041] });

      const provider = await restartedProvider();
      const offline = fakeFetcher([]);
      const audio = await provider.fetchLiveChartReleaseScheduleAudio(offline.fetchHttp, 13426, {
        needScheduleIds: [20041],
      });
      expect(audio?.get(20041)).toEqual(['pt-br']);
      expect(offline.calls).toHaveLength(0);
    });

    it('keeps a checked page for 7 days', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      const site = psyrenSite();
      await fetchLiveChartReleaseScheduleAudio(site.fetchHttp, 13426, { needScheduleIds: [20041] });

      vi.setSystemTime(Date.now() + 6 * 24 * 60 * 60 * 1000);
      await fetchLiveChartReleaseScheduleAudio(site.fetchHttp, 13426, { needScheduleIds: [20041] });
      expect(site.calls).toHaveLength(1);

      vi.setSystemTime(Date.now() + 24 * 60 * 60 * 1000 + 1);
      await fetchLiveChartReleaseScheduleAudio(site.fetchHttp, 13426, { needScheduleIds: [20041] });
      expect(site.calls).toHaveLength(2);
    });

    it('forgets what it kept when the caches are cleared', async () => {
      await fetchLiveChartReleaseScheduleAudio(psyrenSite().fetchHttp, 13426, { needScheduleIds: [20041] });
      clearLiveChartScheduleAudioCache();

      const provider = await restartedProvider();
      const site = psyrenSite();
      await provider.fetchLiveChartReleaseScheduleAudio(site.fetchHttp, 13426, { needScheduleIds: [20041] });
      expect(site.calls).toHaveLength(1);
    });

    it("keeps them under one key named like the app's other saved data", async () => {
      await fetchLiveChartReleaseScheduleAudio(psyrenSite().fetchHttp, 13426, { needScheduleIds: [20041] });
      expect([...stored.keys()]).toEqual(['anisync:livechart_schedule_audio:v1']);
    });
  });

  it('parses release schedules even when LiveChart adds extra Stimulus controllers to the article', () => {
    const html = `
      <main>
        <article data-controller="release-schedule anchor-positioning" class="lc-release-schedule-card">
          <a href="/anime/13426/schedules/20041"></a>
          <span data-release-schedule-info-target="auralTracklist"
            data-tracklist-data="{&quot;pt-br&quot;:[[&quot;PT-BR&quot;],[&quot;Portuguese&quot;]]}">PT-BR</span>
        </article>
      </main>`;
    const audio = parseLiveChartReleaseScheduleAudio(html);
    expect(audio.get(20041)).toEqual(['pt-br']);
    expect(audio.size).toBe(1);
  });

  it('reads the release schedule id from Timetable layout fallback cards too', () => {
    const html = `
      <div class="lc-timetable-day">
        <div class="lc-timetable-day__heading"><time datetime="2026-12-07"></time></div>
        <div class="lc-timetable-timeslot" data-timestamp="1796646600">
          <div class="lc-timetable-anime-block" data-anime-item-id="13571"
            data-anime-item-romanized-native-title="Ranma1/2 3rd Season">
            <a href="/anime/13571/schedules/30001" class="lc-timetable-anime-block__label">EP11 · Dub, Sub - Netflix</a>
          </div>
        </div>
      </div>`;
    const parsed = parseLiveChartScheduleHtml(html, {
      tzOffsetMinutes: -180,
      nowMs: Date.parse('2026-12-07T12:00:00Z'),
    });
    expect(parsed.days[0].items[0].scheduleMeta?.scheduleId).toBe(30001);
  });

  it('prunes expired anime entries before persisting to localStorage and restores after cache clear', async () => {
    const stored = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
      removeItem: (key: string) => void stored.delete(key),
    });
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const site = fakeFetcher([
        { match: /\/anime\/13426\/schedules$/, body: PSYREN_SCHEDULES },
        { match: /\/anime\/13571\/schedules$/, body: schedulesPage(13571, [[30001, ['ja', 'pt-br']]]) },
      ]);
      await fetchLiveChartReleaseScheduleAudio(site.fetchHttp, 13426, { needScheduleIds: [20041] });

      // Advance past the 7-day TTL and fetch another anime: the expired 13426 entry should be pruned.
      vi.setSystemTime(Date.now() + 8 * 24 * 60 * 60 * 1000);
      await fetchLiveChartReleaseScheduleAudio(site.fetchHttp, 13571, { needScheduleIds: [30001] });
      const raw = stored.get('anisync:livechart_schedule_audio:v1') || '[]';
      const parsed = JSON.parse(raw) as Array<[number, number, unknown]>;
      expect(parsed.map(([id]) => id)).toEqual([13571]);

      // Clearing memory cache should allow restoring fresh storage data without restarting the module.
      const savedCopy = raw;
      clearLiveChartScheduleAudioCache();
      stored.set('anisync:livechart_schedule_audio:v1', savedCopy);
      const offline = fakeFetcher([]);
      const restored = await fetchLiveChartReleaseScheduleAudio(offline.fetchHttp, 13571, {
        needScheduleIds: [30001],
      });
      expect(restored?.get(30001)).toEqual(['ja', 'pt-br']);
      expect(offline.calls).toHaveLength(0);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it('returns null when the schedules page fails, and does not keep the failure', async () => {
    const failing = fakeFetcher([{ match: /\/anime\/13426\/schedules$/, body: '', status: 500 }]);
    expect(await fetchLiveChartReleaseScheduleAudio(failing.fetchHttp, 13426)).toBeNull();

    const working = fakeFetcher([{ match: /\/anime\/13426\/schedules$/, body: PSYREN_SCHEDULES }]);
    const audio = await fetchLiveChartReleaseScheduleAudio(working.fetchHttp, 13426);
    expect(audio?.get(20041)).toEqual(['pt-br']);
    expect(working.calls).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// Weekly schedule: DUB only for the chosen dub language.
// ---------------------------------------------------------------------------

const NOW_MS = Date.parse('2026-12-07T12:00:00Z');
const at = (isoUtc: string) => Math.floor(Date.parse(isoUtc) / 1000);

interface GridCard {
  animeId: number;
  title: string;
  scheduleId: number;
  label: string;
  airingAt: number;
}

function gridPage(cards: GridCard[]): string {
  const articles = cards
    .map(
      (c) => `
        <article class="lc-compact-anime-card" data-anime-item-id="${c.animeId}"
          data-anime-item-romanized-native-title="${c.title}">
          <a href="/anime/${c.animeId}/schedules/${c.scheduleId}" class="lc-compact-anime-card__release-state">
            <div>${c.label}</div>
            <time data-controller="countdown" data-timestamp="${c.airingAt}"></time>
          </a>
        </article>`
    )
    .join('\n');
  return `<div data-controller="schedule-day">${articles}</div>`;
}

/**
 * Answers like livechart.me: the weekly grid by the cookie's schedule preference
 * (ps=sbm streaming, ps=abm dub), and each anime's /schedules page.
 */
function liveChartSite(site: {
  streams: GridCard[];
  dub?: GridCard[];
  schedules: Record<number, Array<[scheduleId: number, audio: string[]]>>;
  failingSchedules?: number[];
  /** Anime whose schedules page gets LiveChart's 429 on the first request. */
  blockedOnce?: number[];
  /** HTTP status of the Streaming grid when it fails. */
  streamsStatus?: number;
}) {
  const requests: Array<{ url: string; cookie: string; at: number }> = [];
  const blocked = new Set(site.blockedOnce);
  const fetchHttp: HttpFetcher = async (url, opts) => {
    const cookie = opts?.headers?.Cookie || '';
    requests.push({ url, cookie, at: Date.now() });
    const ok = (body: string) => ({ status: 200, ok: true, finalUrl: url, body });
    if (url.startsWith('https://www.livechart.me/schedule?')) {
      if (cookie.includes('ps%3Dabm')) return ok(gridPage(site.dub || []));
      if (site.streamsStatus) return { status: site.streamsStatus, ok: false, finalUrl: url, body: '' };
      return ok(gridPage(site.streams));
    }
    const animeId = Number(url.match(/\/anime\/(\d+)\/schedules$/)?.[1]);
    if (blocked.delete(animeId)) {
      return { status: 429, ok: false, finalUrl: url, body: '<title>Just a moment...</title>' };
    }
    if (site.failingSchedules?.includes(animeId)) {
      return { status: 500, ok: false, finalUrl: url, body: '' };
    }
    const cards = site.schedules[animeId];
    if (cards) return ok(schedulesPage(animeId, cards));
    return { status: 404, ok: false, finalUrl: url, body: '' };
  };
  return { fetchHttp, requests };
}

function allItems(calendar: WeeklyCalendarResponse): CatalogMediaItem[] {
  return calendar.days.flatMap((day) => day.items);
}

function itemFor(calendar: WeeklyCalendarResponse, title: string): CatalogMediaItem {
  const found = allItems(calendar).filter((item) => item.title === title);
  expect(found, `cards for ${title}`).toHaveLength(1);
  return found[0];
}

const RANMA: GridCard = {
  animeId: 13571,
  title: 'Ranma1/2 3rd Season',
  scheduleId: 30001,
  label: '<strong>EP11</strong> · Dub, Sub - Netflix',
  airingAt: at('2026-12-07T15:00:00Z'),
};
const CHIIKAWA: GridCard = {
  animeId: 10860,
  title: 'Chiikawa',
  scheduleId: 20220,
  label: '<strong>EP30</strong> · Streaming: Dub, Sub - YT',
  airingAt: at('2026-12-07T16:00:00Z'),
};
const KOORI: GridCard = {
  animeId: 13999,
  title: 'Koori no Jouheki 2nd Season',
  scheduleId: 30002,
  label: '<strong>EP11</strong> · Dub, Sub - Netflix',
  airingAt: at('2026-12-07T17:00:00Z'),
};
const BLACK_CLOVER: GridCard = {
  animeId: 13232,
  title: 'Black Clover 2nd Season',
  scheduleId: 19000,
  label: '<strong>EP8</strong> · Sub - Crunchyroll',
  airingAt: at('2026-12-07T18:00:00Z'),
};
const STREAMING_SCHEDULES: Record<number, Array<[number, string[]]>> = {
  13571: [[30001, ['ja', 'en', 'pt-br']]],
  10860: [[20220, ['en', 'ja']]],
  13999: [[30002, ['ja', 'pt-br']]],
};

describe('LiveChart weekly schedule: DUB only for the chosen dub language', () => {
  beforeEach(() => {
    clearLiveChartScheduleAudioCache();
    liveChartRequestLimiter.reset();
  });

  it('Streaming + PT-BR keeps DUB only on releases with PT-BR audio', async () => {
    const site = liveChartSite({
      streams: [RANMA, CHIIKAWA, KOORI, BLACK_CLOVER],
      schedules: STREAMING_SCHEDULES,
    });
    const calendar = await fetchLiveChartWeeklySchedule(site.fetchHttp, {
      mode: 'streams',
      tzOffsetMinutes: -180,
      dubLanguage: 'pt-br',
      nowMs: NOW_MS,
    });

    expect(itemFor(calendar, 'Ranma1/2 3rd Season').scheduleMeta?.hasDub).toBe(true);
    expect(itemFor(calendar, 'Ranma1/2 3rd Season').audioType).toBe('DUB');
    expect(itemFor(calendar, 'Koori no Jouheki 2nd Season').scheduleMeta?.hasDub).toBe(true);
    // English-only YouTube dub: no DUB, still a subtitled release.
    const chiikawa = itemFor(calendar, 'Chiikawa');
    expect(chiikawa.scheduleMeta?.hasDub).toBe(false);
    expect(chiikawa.scheduleMeta?.hasSub).toBe(true);
    expect(chiikawa.audioType).toBe('LEG');
    expect(calendar.dubLanguage).toBe('pt-br');
    expect(calendar.dubCheckIncomplete).toBeUndefined();
    // Only cards that say "Dub" are looked up.
    expect(site.requests.some((r) => r.url.includes('/anime/13232/'))).toBe(false);
  });

  it('Streaming + Inglês keeps DUB only on releases with English audio', async () => {
    const site = liveChartSite({
      streams: [RANMA, CHIIKAWA, KOORI],
      schedules: STREAMING_SCHEDULES,
    });
    const calendar = await fetchLiveChartWeeklySchedule(site.fetchHttp, {
      mode: 'streams',
      tzOffsetMinutes: -180,
      dubLanguage: 'en',
      nowMs: NOW_MS,
    });

    expect(itemFor(calendar, 'Chiikawa').scheduleMeta?.hasDub).toBe(true);
    expect(itemFor(calendar, 'Ranma1/2 3rd Season').scheduleMeta?.hasDub).toBe(true);
    expect(itemFor(calendar, 'Koori no Jouheki 2nd Season').scheduleMeta?.hasDub).toBe(false);
  });

  it('drops DUB when the schedules page cannot be read, still returns the calendar, and says a check failed', async () => {
    const site = liveChartSite({
      streams: [RANMA, BLACK_CLOVER],
      schedules: STREAMING_SCHEDULES,
      failingSchedules: [13571],
    });
    const calendar = await fetchLiveChartWeeklySchedule(site.fetchHttp, {
      mode: 'streams',
      tzOffsetMinutes: -180,
      dubLanguage: 'pt-br',
      nowMs: NOW_MS,
    });

    expect(allItems(calendar)).toHaveLength(2);
    expect(itemFor(calendar, 'Ranma1/2 3rd Season').scheduleMeta?.hasDub).toBe(false);
    expect(calendar.dubCheckIncomplete).toBe(true);
  });

  it('"Qualquer" keeps every DUB label and makes a single request', async () => {
    const site = liveChartSite({ streams: [RANMA, CHIIKAWA], schedules: STREAMING_SCHEDULES });
    const calendar = await fetchLiveChartWeeklySchedule(site.fetchHttp, {
      mode: 'streams',
      tzOffsetMinutes: -180,
      dubLanguage: 'any',
      nowMs: NOW_MS,
    });

    expect(itemFor(calendar, 'Chiikawa').scheduleMeta?.hasDub).toBe(true);
    expect(site.requests).toHaveLength(1);
  });

  describe('LiveChart request limit (~15 in 10 s)', () => {
    beforeEach(() => {
      vi.useFakeTimers();
      liveChartRequestLimiter.reset();
    });
    afterEach(() => {
      liveChartRequestLimiter.reset();
      vi.useRealTimers();
    });

    /** Most requests that started inside any 10 s stretch. */
    const busiest10s = (times: number[]) =>
      Math.max(...times.map((start) => times.filter((t) => t >= start && t < start + 10_000).length));

    it('checks 20 dubs without ever sending LiveChart more than 14 requests in 10 s', async () => {
      const dubbed = Array.from({ length: 20 }, (_, i): GridCard => ({
        animeId: 15000 + i,
        title: `Dubbed Anime ${i + 1}`,
        scheduleId: 40000 + i,
        label: '<strong>EP1</strong> · Dub, Sub - Netflix',
        airingAt: at('2026-12-08T15:00:00Z') + i * 60,
      }));
      const site = liveChartSite({
        streams: dubbed,
        schedules: Object.fromEntries(
          dubbed.map((c): [number, Array<[number, string[]]>] => [c.animeId, [[c.scheduleId, ['ja', 'pt-br']]]])
        ),
      });

      const pending = fetchLiveChartWeeklySchedule(site.fetchHttp, {
        mode: 'streams',
        tzOffsetMinutes: -180,
        dubLanguage: 'pt-br',
        nowMs: NOW_MS,
      });
      await vi.advanceTimersByTimeAsync(20_000);
      const calendar = await pending;

      expect(site.requests).toHaveLength(21);
      expect(busiest10s(site.requests.map((r) => r.at))).toBeLessThanOrEqual(14);
      expect(allItems(calendar).every((item) => item.scheduleMeta?.hasDub)).toBe(true);
      expect(calendar.dubCheckIncomplete).toBeUndefined();
    });

    it('asks again for a schedules page LiveChart blocked, after the block, and keeps its DUB', async () => {
      const site = liveChartSite({
        streams: [RANMA, KOORI],
        schedules: STREAMING_SCHEDULES,
        blockedOnce: [13571],
      });

      const pending = fetchLiveChartWeeklySchedule(site.fetchHttp, {
        mode: 'streams',
        tzOffsetMinutes: -180,
        dubLanguage: 'pt-br',
        nowMs: NOW_MS,
      });
      await vi.advanceTimersByTimeAsync(10_000);
      const calendar = await pending;

      const ranmaPages = site.requests.filter((r) => r.url.endsWith('/anime/13571/schedules'));
      expect(ranmaPages).toHaveLength(2);
      expect(ranmaPages[1].at - ranmaPages[0].at).toBeGreaterThanOrEqual(10_000);
      expect(itemFor(calendar, 'Ranma1/2 3rd Season').scheduleMeta?.hasDub).toBe(true);
      expect(calendar.dubCheckIncomplete).toBeUndefined();
    });
  });

  describe('Dublados', () => {
    const PSYREN_STREAM: GridCard = {
      animeId: 13426,
      title: 'PSYREN',
      scheduleId: 19468,
      label: '<strong>EP7</strong> · Sub - Crunchyroll',
      airingAt: at('2026-12-07T14:30:00Z'),
    };
    const PSYREN_PTBR_DUB: GridCard = {
      ...PSYREN_STREAM,
      scheduleId: 20041,
      label: '<strong>EP6</strong> · Streaming: Dub - Crunchyroll',
      airingAt: at('2026-12-08T14:30:00Z'),
    };
    const SASAKI_STREAM: GridCard = {
      animeId: 13600,
      title: 'Sasaki to Pii-chan Season 2',
      scheduleId: 19500,
      label: '<strong>EP12</strong> · Sub - Crunchyroll',
      airingAt: at('2026-12-09T13:00:00Z'),
    };
    const SASAKI_EN_DUB: GridCard = {
      ...SASAKI_STREAM,
      scheduleId: 19977,
      label: '<strong>EP8</strong> · Streaming: Dub - Crunchyroll',
      airingAt: at('2026-12-10T20:00:00Z'),
    };
    // Its PT-BR dub is "Time TBD" this week, so the dub grid has no card for it.
    const JUUKISHI_STREAM: GridCard = {
      animeId: 12823,
      title: 'Tsuihou sareta Tensei Juukishi',
      scheduleId: 18838,
      label: '<strong>EP24</strong> · Sub - Crunchyroll',
      airingAt: at('2026-12-10T16:00:00Z'),
    };
    const pokemon = (episode: number, day: number): GridCard => ({
      animeId: 14000,
      title: 'Pocket Monsters: Diamond & Pearl',
      scheduleId: 21000,
      label: `<strong>EP${episode}</strong> · Streaming: Dub, Sub - YT`,
      airingAt: at(`2026-12-${String(day).padStart(2, '0')}T21:00:00Z`),
    });
    const POKEMON = [pokemon(96, 7), pokemon(97, 8), pokemon(98, 9)];

    const site = (trouble: { failingSchedules?: number[]; streamsStatus?: number } = {}) =>
      liveChartSite({
        ...trouble,
        streams: [PSYREN_STREAM, SASAKI_STREAM, JUUKISHI_STREAM, ...POKEMON],
        dub: [PSYREN_PTBR_DUB, SASAKI_EN_DUB, ...POKEMON],
        schedules: {
          13426: [
            [19468, ['ja']],
            [20037, ['en']],
            [20041, ['pt-br']],
          ],
          13600: [
            [19500, ['ja']],
            [19977, ['en']],
          ],
          12823: [
            [18838, ['ja']],
            [21067, ['pt-br']],
          ],
          14000: [[21000, ['ja', 'en', 'pt-br']]],
        },
      });

    it('PT-BR: dub day and time when there is a PT-BR dub, the Streaming card otherwise', async () => {
      const s = site();
      const calendar = await fetchLiveChartWeeklySchedule(s.fetchHttp, {
        mode: 'dub',
        tzOffsetMinutes: -180,
        dubLanguage: 'pt-br',
        nowMs: NOW_MS,
      });

      const psyren = itemFor(calendar, 'PSYREN');
      expect(psyren.episodeLabel).toBe('EP 6');
      expect(psyren.airingAt).toBe(PSYREN_PTBR_DUB.airingAt);
      expect(psyren.scheduleMeta?.hasDub).toBe(true);

      // English dub only: back to its Streaming episode and time, without DUB.
      const sasaki = itemFor(calendar, 'Sasaki to Pii-chan Season 2');
      expect(sasaki.episodeLabel).toBe('EP 12');
      expect(sasaki.airingAt).toBe(SASAKI_STREAM.airingAt);
      expect(sasaki.scheduleMeta?.hasDub).toBe(false);

      // Missing from the dub grid: still in the calendar with its Streaming card.
      const juukishi = itemFor(calendar, 'Tsuihou sareta Tensei Juukishi');
      expect(juukishi.airingAt).toBe(JUUKISHI_STREAM.airingAt);
      expect(juukishi.scheduleMeta?.hasDub).toBe(false);

      // Several dubbed episodes in the week: each once, all DUB.
      const pokemonCards = allItems(calendar).filter((item) => item.title.startsWith('Pocket Monsters'));
      expect(pokemonCards.map((item) => item.episodeLabel)).toEqual(['EP 96', 'EP 97', 'EP 98']);
      expect(pokemonCards.every((item) => item.scheduleMeta?.hasDub)).toBe(true);

      expect(allItems(calendar)).toHaveLength(6);
      expect(calendar.scheduleMode).toBe('dub');
    });

    it('Inglês: asks LiveChart for English dubs first, and keeps only English dubs', async () => {
      const s = site();
      const calendar = await fetchLiveChartWeeklySchedule(s.fetchHttp, {
        mode: 'dub',
        tzOffsetMinutes: -180,
        dubLanguage: 'en',
        nowMs: NOW_MS,
      });

      const dubGridRequest = s.requests.find((r) => r.cookie.includes('ps%3Dabm'));
      expect(dubGridRequest?.cookie).toContain(encodeURIComponent('pl=en-us.pt-br.pt&'));
      const streamsGridRequest = s.requests.find((r) => r.cookie.includes('ps%3Dsbm'));
      expect(streamsGridRequest?.cookie).toContain(encodeURIComponent('pl=pt-br.pt.en-us&'));

      const sasaki = itemFor(calendar, 'Sasaki to Pii-chan Season 2');
      expect(sasaki.episodeLabel).toBe('EP 8');
      expect(sasaki.scheduleMeta?.hasDub).toBe(true);
      // This fake site still returns PSYREN's PT-BR dub: not English, so the Streaming card.
      expect(itemFor(calendar, 'PSYREN').episodeLabel).toBe('EP 7');
    });

    it('asks once per load for an anime whose schedules page fails, however many cards it has', async () => {
      const s = site({ failingSchedules: [14000] });
      const calendar = await fetchLiveChartWeeklySchedule(s.fetchHttp, {
        mode: 'dub',
        tzOffsetMinutes: -180,
        dubLanguage: 'pt-br',
        nowMs: NOW_MS,
      });

      expect(s.requests.filter((r) => r.url.endsWith('/anime/14000/schedules'))).toHaveLength(1);
      const pokemonCards = allItems(calendar).filter((item) => item.title.startsWith('Pocket Monsters'));
      expect(pokemonCards).toHaveLength(3);
      expect(pokemonCards.some((item) => item.scheduleMeta?.hasDub)).toBe(false);
      expect(itemFor(calendar, 'PSYREN').scheduleMeta?.hasDub).toBe(true);
      expect(calendar.dubCheckIncomplete).toBe(true);
    });

    it("asks once per load for an anime whose schedules page does not list its cards' schedule", async () => {
      // The page lists another schedule than the one Pokémon's three cards (in both grids) name.
      const s = liveChartSite({
        streams: POKEMON,
        dub: POKEMON,
        schedules: { 14000: [[21999, ['ja', 'pt-br']]] },
      });
      const calendar = await fetchLiveChartWeeklySchedule(s.fetchHttp, {
        mode: 'dub',
        tzOffsetMinutes: -180,
        dubLanguage: 'pt-br',
        nowMs: NOW_MS,
      });

      expect(s.requests.filter((r) => r.url.endsWith('/anime/14000/schedules'))).toHaveLength(1);
      const pokemonCards = allItems(calendar).filter((item) => item.title.startsWith('Pocket Monsters'));
      expect(pokemonCards).toHaveLength(3);
      expect(pokemonCards.some((item) => item.scheduleMeta?.hasDub)).toBe(false);
    });

    it('uses the dub grid alone when the Streaming grid fails, and says the load is incomplete', async () => {
      const s = site({ streamsStatus: 503 });
      const calendar = await fetchLiveChartWeeklySchedule(s.fetchHttp, {
        mode: 'dub',
        tzOffsetMinutes: -180,
        dubLanguage: 'pt-br',
        nowMs: NOW_MS,
      });

      expect(itemFor(calendar, 'PSYREN').episodeLabel).toBe('EP 6');
      expect(itemFor(calendar, 'PSYREN').scheduleMeta?.hasDub).toBe(true);
      expect(itemFor(calendar, 'Sasaki to Pii-chan Season 2').scheduleMeta?.hasDub).toBe(false);
      expect(calendar.dubCheckIncomplete).toBe(true);
    });

    it('drops non-matching dub cards of an anime that also has a confirmed dub card in the chosen language', async () => {
      const psyrenEnDub: GridCard = {
        ...PSYREN_STREAM,
        scheduleId: 20037,
        label: '<strong>EP7</strong> · Streaming: Dub - Crunchyroll',
        airingAt: at('2026-12-09T14:30:00Z'),
      };
      const s = liveChartSite({
        streams: [PSYREN_STREAM],
        dub: [PSYREN_PTBR_DUB, psyrenEnDub],
        schedules: {
          13426: [
            [19468, ['ja']],
            [20037, ['en']],
            [20041, ['pt-br']],
          ],
        },
      });

      const calendar = await fetchLiveChartWeeklySchedule(s.fetchHttp, {
        mode: 'dub',
        tzOffsetMinutes: -180,
        dubLanguage: 'pt-br',
        nowMs: NOW_MS,
      });

      const psyrenCards = allItems(calendar).filter((item) => item.title === 'PSYREN');
      expect(psyrenCards).toHaveLength(1);
      expect(psyrenCards[0].episodeLabel).toBe('EP 6');
      expect(psyrenCards[0].scheduleMeta?.hasDub).toBe(true);
    });
  });
});
