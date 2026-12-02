import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import {
  DEEPL_ONESHOT_FREE_ENDPOINT,
  resetDeeplTranslatorState,
} from '../../deeplTranslate.ts';
import type { HttpFetcher } from '../../httpTypes.ts';
import {
  clearLiveChartNoticesCache,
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
