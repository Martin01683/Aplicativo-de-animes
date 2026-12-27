import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import {
  DEEPL_ONESHOT_FREE_ENDPOINT,
  resetDeeplTranslatorState,
} from '../../deeplTranslate.ts';
import type { HttpFetcher } from '../../httpTypes.ts';
import {
  clearLiveChartNoticesCache,
  episodeOfScheduleNotice,
  fetchLiveChartAnimeSchedulingNotices,
  formatScheduleNoticeDisplay,
  parseLiveChartSchedulingNotesHtml,
} from './livechartProvider.ts';

describe('LiveChart scheduling notices parsing, translation, and formatting', () => {
  const sampleHtml = `
    <div class="lc-anime-card">
      <a class="lc-grid-template-scheduling-note-gist" href="/anime/13426/schedule#note-1">
        <span class="lc-scheduling-note-gist__icon lcm3-icon-color-error">
          <svg><use href="#sentiment_negative"></use></svg>
        </span>
        <time datetime="2026-12-05T14:30:00Z">11:30</time>
        <span class="lc-scheduling-note-gist__message">Recap episode in Japan</span>
      </a>
      <a class="lc-grid-template-scheduling-note-gist" href="/anime/13426/schedule#note-1">
        <span class="lc-scheduling-note-gist__icon lcm3-icon-color-error">
          <svg><use href="#sentiment_negative"></use></svg>
        </span>
        <time datetime="2026-12-05T14:30:00Z">11:30</time>
        <span class="lc-scheduling-note-gist__message">Recap episode in Japan</span>
      </a>
      <div class="lc-grid-template-scheduling-note-gist">
        <span class="lc-scheduling-note-gist__icon lcm3-icon-color-success">
          <svg><use href="#sentiment_positive"></use></svg>
        </span>
        <span class="lc-scheduling-note-gist__message">Double episode special next week</span>
      </div>
    </div>
  `;

  it('parses and deduplicates scheduling notices with timestamp, sentiment, and resolved sourceUrl', () => {
    const parsed = parseLiveChartSchedulingNotesHtml(
      sampleHtml,
      'https://www.livechart.me/anime/13426'
    );
    assert.equal(parsed.length, 2);
    assert.equal(parsed[0].originalMessage, 'Recap episode in Japan');
    assert.equal(parsed[0].timestampSec, Math.floor(Date.parse('2026-12-05T14:30:00Z') / 1000));
    assert.equal(parsed[0].sentiment, 'negative');
    assert.equal(parsed[0].sourceUrl, 'https://www.livechart.me/anime/13426/schedule#note-1');

    assert.equal(parsed[1].originalMessage, 'Double episode special next week');
    assert.equal(parsed[1].timestampSec, undefined);
    assert.equal(parsed[1].sentiment, 'positive');
  });

  it('translates notices via DeepL first and falls back to Google Translate when DeepL fails', async () => {
    clearLiveChartNoticesCache();
    resetDeeplTranslatorState();

    // 1. DeepL succeeds
    const deeplFetch: HttpFetcher = async (url, options = {}) => {
      if (url.includes('livechart.me/anime/13426')) {
        return { ok: true, status: 200, finalUrl: url, body: sampleHtml };
      }
      if (url.startsWith('https://itunes.apple.com/lookup')) {
        return { ok: false, status: 404, finalUrl: url, body: '' };
      }
      if (url === DEEPL_ONESHOT_FREE_ENDPOINT) {
        const texts = (JSON.parse(options.body || '{}') as { text: string[] }).text || [];
        return {
          ok: true,
          status: 200,
          finalUrl: url,
          body: JSON.stringify({
            translations: texts.map((text) => ({
              text:
                text === 'Recap episode in Japan'
                  ? 'Episódio de recapitulação no Japão'
                  : 'Especial de episódio duplo na próxima semana',
              detected_source_language: 'EN',
            })),
          }),
        };
      }
      return { ok: false, status: 404, finalUrl: url, body: '' };
    };

    const deeplNotices = await fetchLiveChartAnimeSchedulingNotices(deeplFetch, 13426, {
      useCache: false,
    });
    assert.equal(deeplNotices.length, 2);
    assert.equal(deeplNotices[0].message, 'Episódio de recapitulação no Japão');
    assert.equal(deeplNotices[0].originalMessage, 'Recap episode in Japan');
    assert.equal(deeplNotices[0].translationSource, 'deepl');

    // 2. DeepL fails -> Google Translate fallback translates to PT-BR
    resetDeeplTranslatorState();
    const googleFallbackFetch: HttpFetcher = async (url) => {
      if (url.includes('livechart.me/anime/13427')) {
        return { ok: true, status: 200, finalUrl: url, body: sampleHtml };
      }
      if (url === DEEPL_ONESHOT_FREE_ENDPOINT) {
        return { ok: false, status: 429, finalUrl: url, body: '' };
      }
      if (url.includes('translate.googleapis.com')) {
        const q = new URL(url).searchParams.get('q') || '';
        const pt =
          q === 'Recap episode in Japan'
            ? 'Episódio de resumo no Japão'
            : 'Especial de episódio duplo na próxima semana';
        return {
          ok: true,
          status: 200,
          finalUrl: url,
          body: JSON.stringify([[[pt, q]], null, 'en']),
        };
      }
      return { ok: false, status: 404, finalUrl: url, body: '' };
    };

    const googleNotices = await fetchLiveChartAnimeSchedulingNotices(googleFallbackFetch, 13427, {
      useCache: false,
    });
    assert.equal(googleNotices.length, 2);
    assert.equal(googleNotices[0].message, 'Episódio de resumo no Japão');
    assert.equal(googleNotices[0].translationSource, 'google');
    assert.equal(googleNotices[1].message, 'Especial de episódio duplo na próxima semana');
    assert.equal(googleNotices[1].translationSource, 'google');
  });

  it('formats local HH:mm prefix and optional cross-day date badge cleanly', () => {
    const sameDayTs = Math.floor(new Date(2026, 11, 5, 11, 30, 0).getTime() / 1000);
    const sameDayNow = new Date(2026, 11, 5, 9, 0, 0).getTime();
    const sameDayFormatted = formatScheduleNoticeDisplay(
      {
        message: 'Episódio de recapitulação no Japão',
        originalMessage: 'Recap episode in Japan',
        timestampSec: sameDayTs,
        sentiment: 'negative',
      },
      sameDayNow
    );
    assert.equal(sameDayFormatted.timePrefix, '11:30');
    assert.equal(sameDayFormatted.dateLabel, undefined);
    assert.equal(sameDayFormatted.text, '11:30: Episódio de recapitulação no Japão');

    const otherDayNow = new Date(2026, 11, 1, 9, 0, 0).getTime();
    const otherDayFormatted = formatScheduleNoticeDisplay(
      {
        message: 'Episódio de recapitulação no Japão',
        originalMessage: 'Recap episode in Japan',
        timestampSec: sameDayTs,
        sentiment: 'negative',
      },
      otherDayNow
    );
    assert.equal(otherDayFormatted.timePrefix, '11:30');
    assert.equal(otherDayFormatted.dateLabel, '05 dez');
    assert.equal(otherDayFormatted.text, '11:30: Episódio de recapitulação no Japão');
  });
});

describe('LiveChart scheduling notices: which episode they are about', () => {
  const sec = (iso: string) => Math.floor(Date.parse(iso) / 1000);

  /** The next-episode card of LiveChart's /anime/<id> page, with its note. */
  function nextEpisodeCard(options: { label: string; airsAt: string; noteAt: string; message: string }): string {
    return `
      <div class="p-8dp md:p-16dp lcm3-card lcm3-card--outlined" data-theme="library-mark">
        <a href="/anime/13504/schedules/17817" class="lcm3-card__interaction-delegate lcm3-touch-target"></a>
        <div class="flex w-full gap-8dp col-span-4 items-center justify-center">
          <div class="lcm3-text line-clamp-1 lcm3-text--body-md"><strong>${options.label}</strong> · TV (JP)</div>
        </div>
        <div class="flex flex-col md:flex-row">
          <div class="grow basis-0 text-center self-center">
            <div class="lc-countdown-grid" data-controller="countdown-bar" data-countdown-bar-timestamp="${sec(options.airsAt)}"></div>
          </div>
          <a href="/anime/13504/schedules/17817" class="flex-1 grid lc-grid-template-scheduling-note-gist gap-x-8dp min-w-0">
            <svg class="lc-scheduling-note-gist__icon lc-icon lcm3-icon-color-error"><use href="#ic-sentiment_negative--rw4g0f0s24"></use></svg>
            <div class="lc-scheduling-note-gist__supporting-text">Scheduling note · <time datetime="${options.noteAt}">Dec 29</time></div>
            <div class="lc-scheduling-note-gist__message">${options.message}</div>
          </a>
        </div>
      </div>`;
  }

  it('reads the postponed episode and its new date from the card the note sits on', () => {
    const [note] = parseLiveChartSchedulingNotesHtml(
      nextEpisodeCard({
        label: 'EP13',
        airsAt: '2027-01-05T12:25:00Z',
        noteAt: '2026-12-29T12:25:00Z',
        message: 'No episode',
      })
    );
    assert.equal(note.originalMessage, 'No episode');
    assert.equal(note.episodeLabel, 'EP 13');
    assert.equal(note.episodeAiringAt, sec('2027-01-05T12:25:00Z'));
    // Whose time it is: the calendar may show the streaming one, half an hour later.
    assert.equal(note.serviceName, 'TV (JP)');
  });

  it('counts the weeks when the card still waits for an earlier episode', () => {
    // EP 12 airs on 22 Dec; the week without an episode is the next one, so it is EP 13 that waits.
    const [note] = parseLiveChartSchedulingNotesHtml(
      nextEpisodeCard({
        label: 'EP12',
        airsAt: '2026-12-22T12:25:00Z',
        noteAt: '2026-12-29T12:25:00Z',
        message: 'No episode',
      })
    );
    assert.equal(note.episodeLabel, 'EP 13');
    assert.equal(note.episodeAiringAt, undefined);
  });

  it('names no episode when the note does not fall on a week of the schedule, or has no card', () => {
    const [offSchedule] = parseLiveChartSchedulingNotesHtml(
      nextEpisodeCard({
        label: 'EP12',
        airsAt: '2026-12-22T12:25:00Z',
        noteAt: '2026-12-25T18:00:00Z',
        message: 'Special program',
      })
    );
    assert.equal(offSchedule.episodeLabel, undefined);
    const [film] = parseLiveChartSchedulingNotesHtml(
      nextEpisodeCard({
        label: 'THTR (JP)',
        airsAt: '2027-01-05T12:25:00Z',
        noteAt: '2026-12-29T12:25:00Z',
        message: 'Postponed',
      })
    );
    assert.equal(film.episodeLabel, undefined);
    const [loose] = parseLiveChartSchedulingNotesHtml(`
      <a class="lc-grid-template-scheduling-note-gist">
        <time datetime="2026-12-29T12:25:00Z">Dec 29</time>
        <div class="lc-scheduling-note-gist__message">No episode</div>
      </a>`);
    assert.equal(loose.originalMessage, 'No episode');
    assert.equal(loose.episodeLabel, undefined);
    assert.equal(loose.serviceName, undefined);
  });

  it('sends the episode and its new date to the app with the translated notice', async () => {
    clearLiveChartNoticesCache();
    resetDeeplTranslatorState();
    const fetchHttp: HttpFetcher = async (url) => {
      if (url.includes('livechart.me/anime/13504')) {
        return {
          ok: true,
          status: 200,
          finalUrl: url,
          body: nextEpisodeCard({
            label: 'EP13',
            airsAt: '2027-01-05T12:25:00Z',
            noteAt: '2026-12-29T12:25:00Z',
            message: 'No episode',
          }),
        };
      }
      if (url.includes('translate.googleapis.com')) {
        const q = new URL(url).searchParams.get('q') || '';
        return { ok: true, status: 200, finalUrl: url, body: JSON.stringify([[['Sem episódio', q]], null, 'en']) };
      }
      return { ok: false, status: 429, finalUrl: url, body: '' };
    };
    const [notice] = await fetchLiveChartAnimeSchedulingNotices(fetchHttp, 13504, { useCache: false });
    assert.equal(notice.message, 'Sem episódio');
    assert.equal(notice.serviceName, 'TV (JP)');
    assert.equal(notice.episodeLabel, 'EP 13');
    assert.equal(notice.episodeAiringAt, sec('2027-01-05T12:25:00Z'));
  });

  it('tells the new date of a postponed episode, and nothing when it airs at the time of the notice', () => {
    const at = (month: number, day: number, hour: number, minute: number) =>
      Math.floor(new Date(2027, month, day, hour, minute, 0).getTime() / 1000);
    const nowMs = new Date(2027, 0, 2, 9, 0, 0).getTime();
    const postponed = formatScheduleNoticeDisplay(
      { message: 'Sem episódio', timestampSec: at(0, 5, 9, 25), episodeLabel: 'EP 13', episodeAiringAt: at(0, 12, 9, 25) },
      nowMs
    );
    assert.equal(postponed.text, '09:25: Sem episódio');
    assert.equal(postponed.newDateLabel, '12 jan, 09:25');
    const later = formatScheduleNoticeDisplay(
      { message: 'Começa mais tarde', timestampSec: at(0, 5, 9, 25), episodeLabel: 'EP 13', episodeAiringAt: at(0, 5, 9, 55) },
      nowMs
    );
    assert.equal(later.newDateLabel, '05 jan, 09:55');
    const sameTime = formatScheduleNoticeDisplay(
      { message: 'Episódio duplo', timestampSec: at(0, 5, 9, 25), episodeLabel: 'EP 13', episodeAiringAt: at(0, 5, 9, 25) },
      nowMs
    );
    assert.equal(sameTime.newDateLabel, undefined);
  });

  describe('the episode as the app numbers it', () => {
    const episode = (seasonNumber: number, episodeNumber: number, airsAt: string) => ({
      numberLabel: `EP ${episodeNumber}`,
      seasonNumber,
      episodeNumber,
      title: `Episódio ${episodeNumber}`,
      url: `anisync://episode/${seasonNumber}/${episodeNumber}`,
      airingAt: sec(airsAt),
    });
    const notice = {
      message: 'Sem episódio',
      timestampSec: sec('2026-12-29T12:25:00Z'),
      episodeLabel: 'EP 13',
      episodeAiringAt: sec('2027-01-05T12:25:00Z'),
    };

    it('is the first one that had not aired, whether or not the catalog has moved its date', () => {
      const newDates = [episode(1, 12, '2026-12-22T15:00:00Z'), episode(1, 13, '2027-01-05T15:00:00Z')];
      assert.equal(episodeOfScheduleNotice(notice, newDates), newDates[1]);
      // TheTVDB has not moved the dates yet: 5 Jan is still the date of EP 14 there.
      const oldDates = [
        episode(1, 12, '2026-12-22T15:00:00Z'),
        episode(1, 13, '2026-12-29T15:00:00Z'),
        episode(1, 14, '2027-01-05T15:00:00Z'),
      ];
      assert.equal(episodeOfScheduleNotice(notice, oldDates), oldDates[1]);
    });

    it('keeps the number of the app when LiveChart counts a "Part 2" from one', () => {
      const secondPart = { ...notice, episodeLabel: 'EP 12' };
      const episodes = [
        episode(3, 12, '2020-06-20T09:00:00Z'),
        episode(4, 12, '2026-07-05T09:00:00Z'),
        episode(4, 23, '2026-12-22T09:00:00Z'),
        episode(4, 24, '2027-01-05T09:00:00Z'),
        episode(4, 25, '2027-01-12T09:00:00Z'),
      ];
      assert.equal(episodeOfScheduleNotice(secondPart, episodes), episodes[3]);
      const notMoved = [episodes[1], episodes[2], episode(4, 24, '2026-12-29T09:00:00Z'), episode(4, 25, '2027-01-05T09:00:00Z')];
      assert.equal(episodeOfScheduleNotice(secondPart, notMoved), notMoved[2]);
    });

    it('can have no date yet, in the season that is airing', () => {
      const undated = { ...episode(4, 24, '2027-01-05T09:00:00Z'), airingAt: undefined };
      const aired = episode(4, 23, '2026-12-22T09:00:00Z');
      assert.equal(episodeOfScheduleNotice(notice, [aired, undated]), undated);
      const nextSeason = { ...undated, seasonNumber: 5, episodeNumber: 1 };
      assert.equal(episodeOfScheduleNotice(notice, [aired, nextSeason]), null);
    });

    it('may be weeks away when LiveChart has not said the new date', () => {
      const undecided = { ...notice, episodeAiringAt: undefined };
      const aired = episode(1, 12, '2026-12-22T15:00:00Z');
      const soon = episode(1, 13, '2027-01-12T15:00:00Z');
      assert.equal(episodeOfScheduleNotice(undecided, [aired, soon]), soon);
      assert.equal(episodeOfScheduleNotice(undecided, [aired, episode(2, 1, '2027-10-05T15:00:00Z')]), null);
    });

    it('is unknown when no episode fits, and never a special', () => {
      assert.equal(episodeOfScheduleNotice(notice, []), null);
      assert.equal(episodeOfScheduleNotice(notice, [episode(4, 13, '2026-07-05T09:00:00Z')]), null);
      assert.equal(episodeOfScheduleNotice(notice, [episode(0, 13, '2026-12-29T12:25:00Z')]), null);
      assert.equal(
        episodeOfScheduleNotice({ message: 'Especial', timestampSec: notice.timestampSec }, [
          episode(1, 12, '2026-12-22T15:00:00Z'),
        ]),
        null
      );
    });
  });
});
