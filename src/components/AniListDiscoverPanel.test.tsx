import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DiscoverCatalogResponse, DiscoverTaxonomyResponse } from '../lib/types';
import { resetCatalogTagSessionForTests } from '../lib/catalogTagSession';

const fetchDiscoverCatalogCachedMock = vi.fn();
const fetchDiscoverTaxonomyCachedMock = vi.fn();

vi.mock('../lib/prefetchCache', () => ({
  fetchDiscoverCatalogCached: (...args: unknown[]) => fetchDiscoverCatalogCachedMock(...args),
  fetchDiscoverTaxonomyCached: (...args: unknown[]) => fetchDiscoverTaxonomyCachedMock(...args),
}));

import { AniListDiscoverPanel } from './AniListDiscoverPanel';

function makePageResponse(overrides: Partial<DiscoverCatalogResponse> = {}): DiscoverCatalogResponse {
  return {
    items: [
      {
        id: 'anilist-1',
        title: 'Sousou no Frieren',
        url: 'https://topanimes.net/animes/sousou-no-frieren/',
        kind: 'anime',
        poster: 'https://img/frieren.jpg',
        audioType: 'LEG',
        rating: '9.1',
        year: '2023',
        providerAvailability: {
          available: true,
          hasLeg: true,
          hasDub: true,
          legUrl: 'https://topanimes.net/animes/sousou-no-frieren/',
          dubUrl: 'https://topanimes.net/animes/sousou-no-frieren-dublado/',
          providerNames: ['TopAnimes'],
        },
      },
    ],
    currentPage: 1,
    nextAniListPage: 2,
    hasNextPage: true,
    totalAniListItems: 2,
    indexedTitlesCount: 500,
    indexSourceMode: 'live',
    onlyAvailable: true,
    fetchedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeTaxonomyResponse(): DiscoverTaxonomyResponse {
  return {
    genres: [
      { value: 'Action', label: 'Ação' },
      { value: 'Fantasy', label: 'Fantasia' },
    ],
    tags: [
      {
        name: 'Isekai',
        label: 'Isekai',
        category: 'Theme-Fantasy',
        description: 'Transportado para outro mundo.',
      },
      {
        name: 'Witch',
        label: 'Bruxas',
        category: 'Cast-Traits',
        description: 'Personagens bruxas.',
      },
    ],
    sourceMode: 'live',
    fetchedAt: '2026-12-01T00:00:00.000Z',
  };
}

describe('AniListDiscoverPanel & AniListTagPicker', () => {
  beforeEach(() => {
    resetCatalogTagSessionForTests();
    window.sessionStorage.clear();
    fetchDiscoverCatalogCachedMock.mockReset();
    fetchDiscoverTaxonomyCachedMock.mockReset();
    fetchDiscoverTaxonomyCachedMock.mockResolvedValue(makeTaxonomyResponse());
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('shows inline error on reload failure, supports load-more retry, and cycles tri-state tag filters cleanly', async () => {
    const user = userEvent.setup();
    fetchDiscoverCatalogCachedMock
      .mockResolvedValueOnce(makePageResponse())
      .mockRejectedValueOnce(new Error('Falha ao paginar AniList'))
      .mockResolvedValueOnce(
        makePageResponse({
          currentPage: 2,
          nextAniListPage: null,
          hasNextPage: false,
          items: [
            {
              id: 'anilist-2',
              title: 'Dungeon Meshi',
              url: 'https://topanimes.net/animes/dungeon-meshi/',
              kind: 'anime',
              poster: 'https://img/meshi.jpg',
              audioType: 'LEG',
              providerAvailability: {
                available: true,
                hasLeg: true,
                hasDub: false,
                legUrl: 'https://topanimes.net/animes/dungeon-meshi/',
                providerNames: ['TopAnimes'],
              },
            },
          ],
        })
      )
      .mockRejectedValueOnce(new Error('AniList indisponível temporariamente'));

    render(
      <AniListDiscoverPanel
        active
        favorites={[]}
        onOpenItem={() => {}}
        onToggleFavorite={() => {}}
      />
    );

    // Initial page renders Frieren and shows clear "Mais Favoritados" ranking label (not ambiguous "Favoritos")
    expect(await screen.findByText('Sousou no Frieren')).toBeInTheDocument();
    const mostFavoritedBtn = screen.getByRole('button', { name: 'Mais Favoritados' });
    expect(mostFavoritedBtn).toHaveAttribute(
      'title',
      'Animes mais favoritados pela comunidade no AniList'
    );
    expect(screen.queryByRole('button', { name: 'Favoritos' })).not.toBeInTheDocument();

    // Load more fails -> shows error & manual retry button, then succeeds on retry
    await user.click(screen.getByRole('button', { name: /Carregar mais do AniList/i }));
    expect(await screen.findByTestId('anilist-discover-loadmore-error')).toHaveTextContent(
      'Falha ao paginar AniList'
    );
    await user.click(screen.getByRole('button', { name: /Tentar carregar mais novamente/i }));
    expect(await screen.findByText('Dungeon Meshi')).toBeInTheDocument();

    // Refresh fails while items > 0 -> displays inline error banner above grid
    await user.click(screen.getByRole('button', { name: 'Atualizar resultados do AniList' }));
    expect(await screen.findByTestId('anilist-discover-inline-error')).toHaveTextContent(
      'AniList indisponível temporariamente'
    );

    // Open tag picker, search in PT-BR without accents, cycle Witch: include -> exclude -> neutral, Escape restores focus
    fetchDiscoverCatalogCachedMock.mockResolvedValue(makePageResponse({ hasNextPage: false, nextAniListPage: null }));
    const pickerTrigger = screen.getByRole('button', {
      name: 'Selecionar gêneros e tags do AniList',
    });
    expect(pickerTrigger).toHaveAttribute('aria-haspopup', 'dialog');
    await user.click(pickerTrigger);

    const searchInput = screen.getByLabelText('Buscar gênero ou tag do AniList');
    await user.type(searchInput, 'bruxas');
    const witchBtn = await screen.findByRole('button', { name: /^Bruxas/i });

    await user.click(witchBtn);
    expect(witchBtn).toHaveAttribute('data-filter-state', 'include');
    await user.click(witchBtn);
    expect(witchBtn).toHaveAttribute('data-filter-state', 'exclude');
    await user.click(witchBtn);
    expect(witchBtn).toHaveAttribute('data-filter-state', 'none');

    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(pickerTrigger).toHaveFocus();
    });
  });
});
