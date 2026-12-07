import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CatalogView, type ArchiveCategoryState } from './CatalogView';
import type { CatalogMediaItem, WatchHistoryEntry } from '../lib/types';

const EMPTY_ARCHIVE: ArchiveCategoryState = {
  items: [],
  currentPage: 1,
  totalPages: 1,
  loading: false,
  initialized: true,
};

function renderCatalogView(overrides: Partial<Parameters<typeof CatalogView>[0]> = {}) {
  const history: WatchHistoryEntry[] = [
    {
      url: 'https://topanimes.net/episodio/romelia-war-chronicle-episodio-10/',
      title: 'Romelia War Chronicle — EP 10 — Arrogância e Vergonha',
      seriesTitle: 'Romelia War Chronicle',
      seriesUrl: 'https://topanimes.net/animes/romelia-war-chronicle/',
      poster: 'https://img.example.com/romelia.jpg',
      kind: 'episode',
      watchedAt: '2026-12-06T22:57:00Z',
      positionSec: 13,
      durationSec: 1440,
      completed: false,
      episodeNumber: 10,
    },
    {
      url: 'https://topanimes.net/episodio/exiled-heavy-knight-episodio-23/',
      title: 'The Exiled Heavy Knight Knows How to Game the System — EP 23 — Deus da Morte de três braços',
      seriesTitle: 'The Exiled Heavy Knight Knows How to Game the System',
      seriesUrl: 'https://topanimes.net/animes/exiled-heavy-knight/',
      poster: 'https://img.example.com/knight.jpg',
      kind: 'episode',
      watchedAt: '2026-12-04T20:00:00Z',
      positionSec: 1400,
      durationSec: 1440,
      completed: true,
      episodeNumber: 23,
    },
  ];

  const releases: CatalogMediaItem[] = [
    {
      id: 'rel-1',
      title: 'Seitokai ni mo Ana wa Aru!',
      episodeLabel: 'Episódio 9 (Sem Censura)',
      url: 'https://topanimes.net/episodio/seitokai-episodio-9/',
      kind: 'episode',
      poster: 'https://img.example.com/seitokai.jpg',
      audioType: 'LEG',
      quality: 'FHD',
      sourceServerName: 'TopAnimes',
    },
  ];

  return render(
    <CatalogView
      catalog={{
        calendar: [],
        releases,
        animes: [],
        movies: [],
        series: [],
        sourceMode: 'live',
        fetchedAt: new Date().toISOString(),
      }}
      loading={false}
      error=""
      activeSection="releases"
      releases={releases}
      releasesPage={1}
      releasesTotalPages={1}
      loadingMoreReleases={false}
      archiveCategory="animes"
      archiveState={{
        animes: EMPTY_ARCHIVE,
        dublado: EMPTY_ARCHIVE,
        legendado: EMPTY_ARCHIVE,
        movies: EMPTY_ARCHIVE,
        series: EMPTY_ARCHIVE,
        donghua: EMPTY_ARCHIVE,
        cartoon: EMPTY_ARCHIVE,
        'live-action': EMPTY_ARCHIVE,
      }}
      featuredAnimes={[]}
      sliderMovies={[]}
      catalogFilters={{ genres: [], years: [], types: [] }}
      selectedGenre=""
      selectedYear=""
      selectedGlossary=""
      filteredCatalog={EMPTY_ARCHIVE}
      weeklyCalendarDays={[]}
      selectedCalendarDay=""
      calendarScheduleMode="streams"
      calendarLayout="grid"
      calendarDubLanguage="pt-br"
      loadingWeeklyCalendar={false}
      calendarError=""
      favorites={[]}
      mutedFavoriteUrls={[]}
      history={history}
      alerts={[]}
      onRetryCatalog={vi.fn()}
      onLoadMoreReleases={vi.fn()}
      onSelectArchiveCategory={vi.fn()}
      onLoadMoreArchiveCategory={vi.fn()}
      onSelectGenre={vi.fn()}
      onSelectYear={vi.fn()}
      onSelectGlossary={vi.fn()}
      onClearCatalogFilters={vi.fn()}
      onLoadMoreFiltered={vi.fn()}
      onSelectCalendarDay={vi.fn()}
      onChangeCalendarScheduleMode={vi.fn()}
      onChangeCalendarLayout={vi.fn()}
      onChangeCalendarDubLanguage={vi.fn()}
      onRefreshCalendar={vi.fn()}
      onOpenItem={vi.fn()}
      onToggleFavorite={vi.fn()}
      onToggleMuteFavorite={vi.fn()}
      onOpenDownloadSettings={vi.fn()}
      onClearHistory={vi.fn()}
      onRemoveHistoryEntry={vi.fn()}
      onRemoveHistoryAnime={vi.fn()}
      onSelectSection={vi.fn()}
      libraryTab="history"
      onChangeLibraryTab={vi.fn()}
      onOpenLibraryTab={vi.fn()}
      offlineDownloads={[]}
      onOpenOfflineEpisode={vi.fn()}
      onCancelOfflineDownload={vi.fn()}
      onDeleteOfflineDownload={vi.fn()}
      onDeleteOfflineDownloadsBatch={vi.fn()}
      onClearOfflineQueue={vi.fn()}
      onDeleteAllOfflineDownloads={vi.fn()}
      defaultAudioFilter="ALL"
      {...overrides}
    />
  );
}

describe('CatalogView unified episode card hierarchy', () => {
  it('renders anime title BEFORE episode subtitle consistently on both Continuar Assistindo and Novos Lançamentos without duplicating the episode in metadata', () => {
    const { container } = renderCatalogView({ activeSection: 'releases' });

    const headings = Array.from(container.querySelectorAll('h3'));
    const cwHeading = headings.find((h) => h.textContent?.includes('Romelia War Chronicle'));
    const releaseHeading = headings.find((h) => h.textContent?.includes('Seitokai ni mo Ana wa Aru!'));

    expect(cwHeading).toBeTruthy();
    expect(releaseHeading).toBeTruthy();

    // Both cards use the exact same [data-card-episode-label] element positioned AFTER <h3>
    const cwCard = cwHeading!.closest('button')!;
    const cwEpisode = cwCard.querySelector('[data-card-episode-label]');
    expect(cwEpisode?.textContent).toBe('EP 10 — Arrogância e Vergonha');
    expect(
      Boolean(cwHeading!.compareDocumentPosition(cwEpisode!) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true);

    const releaseCard = releaseHeading!.closest('button')!;
    const releaseEpisode = releaseCard.querySelector('[data-card-episode-label]');
    expect(releaseEpisode?.textContent).toBe('Episódio 9 (Sem Censura)');
    expect(
      Boolean(
        releaseHeading!.compareDocumentPosition(releaseEpisode!) & Node.DOCUMENT_POSITION_FOLLOWING
      )
    ).toBe(true);

    // Secondary metadata line must NOT duplicate the episode label
    const releaseMeta = releaseCard.querySelector('[data-card-meta-line]');
    expect(releaseMeta?.textContent).toBe('FHD · TopAnimes');
    expect(releaseMeta?.textContent).not.toContain('Episódio 9');
  });

  it('renders anime title BEFORE episode subtitle in Listas > Histórico using the same unified layout', () => {
    const { container } = renderCatalogView({
      activeSection: 'library',
      libraryTab: 'history',
    });

    const headings = Array.from(container.querySelectorAll('h3'));
    const knightHeading = headings.find((h) =>
      h.textContent?.includes('The Exiled Heavy Knight Knows How to Game the System')
    );
    expect(knightHeading).toBeTruthy();

    const knightCard = knightHeading!.closest('button')!;
    const knightEpisode = knightCard.querySelector('[data-card-episode-label]');
    expect(knightEpisode?.textContent).toBe('EP 23 — Deus da Morte de três braços');
    expect(
      Boolean(
        knightHeading!.compareDocumentPosition(knightEpisode!) & Node.DOCUMENT_POSITION_FOLLOWING
      )
    ).toBe(true);
  });
});
