import { fireEvent, render, screen, within } from '@testing-library/react';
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
      onOpenSeedingSettings={vi.fn()}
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

describe('CatalogView A–Z index', () => {
  it('tells the name on the sites of a work that is named with another letter', () => {
    const card = { url: '', kind: 'anime' as const, poster: 'https://img/poster.jpg', audioType: 'LEG' as const };
    const { container, getByText, getAllByText } = renderCatalogView({
      activeSection: 'catalog',
      selectedGlossary: 'D',
      filteredCatalog: {
        ...EMPTY_ARCHIVE,
        initialized: true,
        items: [
          { ...card, id: '1', title: 'The Irregular Witch', indexedAs: 'Dekoboko Majo no Oyako Jijou' },
          { ...card, id: '2', title: 'Death Note' },
        ],
      },
    });
    fireEvent.click(getByText('Nos Provedores'));
    expect(getByText('The Irregular Witch').closest('button')).toBe(
      getByText('Dekoboko Majo no Oyako Jijou').closest('button')
    );
    expect(getAllByText('Death Note')).toHaveLength(1);
    expect(container.textContent).toContain('Títulos com "D"');
  });
});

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
    expect(releaseEpisode?.textContent).toBe('Episódio 9');
    expect(releaseCard.querySelector('[data-episode-uncensored="true"]')?.textContent).toBe(
      'Sem censura'
    );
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

  it('displays season >= 2 on the anime title (<h3>) rather than inside the episode label on Continuar Assistindo and Novos Lançamentos cards', () => {
    const { container } = renderCatalogView({
      activeSection: 'releases',
      history: [
        {
          url: 'https://topanimes.net/episodio/frieren-2-episodio-1/',
          title: 'T2 · EP 1 — Vamos então?',
          seriesTitle: 'Frieren e a Jornada para o Além',
          seriesUrl: 'https://topanimes.net/animes/frieren/',
          poster: 'https://img.example.com/frieren-s2.jpg',
          kind: 'episode',
          watchedAt: '2026-12-20T10:00:00Z',
          positionSec: 120,
          durationSec: 1440,
          completed: false,
          seasonNumber: 2,
          episodeNumber: 1,
        },
      ],
      releases: [
        {
          id: 'rel-frieren-s2',
          title: 'Sousou no Frieren',
          episodeLabel: 'T2 · EP 3 — Novo Caminho',
          url: 'https://topanimes.net/episodio/frieren-2-episodio-3/',
          kind: 'episode',
          poster: 'https://img.example.com/frieren-s2.jpg',
          audioType: 'LEG',
        },
      ],
    });

    const headings = Array.from(container.querySelectorAll('h3'));
    const cwHeading = headings.find((h) => h.textContent?.includes('Frieren e a Jornada para o Além'));
    expect(cwHeading?.textContent).toBe('Frieren e a Jornada para o Além — 2ª Temporada');
    const cwEpisode = cwHeading!.closest('button')!.querySelector('[data-card-episode-label]');
    expect(cwEpisode?.textContent).toBe('EP 1 — Vamos então?');

    const relHeading = headings.find((h) => h.textContent?.includes('Sousou no Frieren'));
    expect(relHeading?.textContent).toBe('Sousou no Frieren — 2ª Temporada');
    const relEpisode = relHeading!.closest('button')!.querySelector('[data-card-episode-label]');
    expect(relEpisode?.textContent).toBe('EP 3 — Novo Caminho');
  });
});

describe('cards of works', () => {
  const card = (more: Partial<CatalogMediaItem>): CatalogMediaItem => ({
    id: 'fool-night',
    title: 'Fool Night',
    url: 'https://topanimes.org/animes/fool-night/',
    kind: 'anime',
    poster: '',
    audioType: null,
    year: '2026',
    rating: '8.27',
    sourceServerName: 'TopAnimes',
    ...more,
  });
  const showInHome = (item: CatalogMediaItem) => {
    renderCatalogView({
      catalog: {
        calendar: [],
        releases: [],
        animes: [item],
        movies: [],
        sourceMode: 'live',
        fetchedAt: '2026-12-23T00:00:00Z',
      },
    });
    return screen.getByRole('heading', { name: item.title }).closest('button')!;
  };

  it('do not say which site has it', () => {
    const shown = showInHome(card({}));
    expect(shown.querySelector('[data-card-meta-line]')?.textContent).toBe('2026 · ★ 8.27');
  });

  it.each([
    { hasLeg: true, hasDub: true, audios: 'DUB · LEG' },
    { hasLeg: true, hasDub: false, audios: 'LEG' },
    { hasLeg: false, hasDub: true, audios: 'DUB' },
  ])('say every audio it has: $audios', ({ hasLeg, hasDub, audios }) => {
    const providerAvailability = { available: true, hasLeg, hasDub, providerNames: ['TopAnimes'] };
    expect(within(showInHome(card({ providerAvailability }))).getByText(audios)).toBeTruthy();
  });
});

describe('an image that does not load', () => {
  const [first, next] = ['https://artworks.thetvdb.com/1.jpg', 'https://image.tmdb.org/1.jpg'];
  const imageAfterFailure = () => {
    fireEvent.error(screen.getByRole('img', { name: 'Fool Night' }));
    return screen.getByRole('img', { name: 'Fool Night' }).getAttribute('src');
  };

  it('of an episode gives way to that of the next source', () => {
    const release = { id: '1', title: 'Fool Night', url: 'https://topanimes.org/episodio/fool-night-episodio-1/', kind: 'episode' as const, audioType: 'LEG' as const };
    renderCatalogView({ releases: [{ ...release, poster: first, fallbackPoster: next }] });
    expect(imageAfterFailure()).toBe(next);
  });

  it('of a film in "Filmes em Destaque" gives way to that of the next source', () => {
    const film = { id: '1', title: 'Fool Night', url: 'https://topanimes.org/filmes/fool-night/', backdrop: first, fallbackBackdrop: next };
    renderCatalogView({ activeSection: 'catalog', archiveCategory: 'movies', sliderMovies: [film] });
    const providers = screen.queryByText('Nos Provedores');
    if (providers) fireEvent.click(providers);
    expect(imageAfterFailure()).toBe(next);
  });
});
