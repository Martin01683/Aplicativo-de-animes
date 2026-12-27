import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DiscoverCatalogResponse, DiscoverTaxonomyResponse } from '../lib/types';
import { resetCatalogTagSessionForTests } from '../lib/catalogTagSession';
import {
  consumeAndroidBackOverlay,
  resetAndroidBackOverlaysForTests,
} from '../lib/androidBackStack';

const fetchDiscoverCatalogCachedMock = vi.fn();
const fetchDiscoverTaxonomyCachedMock = vi.fn();
const verifyDiscoverItemAvailabilityMock = vi.fn();

vi.mock('../lib/prefetchCache', () => ({
  fetchDiscoverCatalogCached: (...args: unknown[]) => fetchDiscoverCatalogCachedMock(...args),
  fetchDiscoverTaxonomyCached: (...args: unknown[]) => fetchDiscoverTaxonomyCachedMock(...args),
  verifyDiscoverItemAvailability: (...args: unknown[]) =>
    verifyDiscoverItemAvailabilityMock(...args),
}));

import {
  AniListDiscoverPanel,
  computeAnchoredCardOffsetPx,
  computeAnchoredCardPosition,
} from './AniListDiscoverPanel';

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
    resetAndroidBackOverlaysForTests();
    window.sessionStorage.clear();
    fetchDiscoverCatalogCachedMock.mockReset();
    fetchDiscoverTaxonomyCachedMock.mockReset();
    verifyDiscoverItemAvailabilityMock.mockReset();
    verifyDiscoverItemAvailabilityMock.mockResolvedValue(null);
    fetchDiscoverTaxonomyCachedMock.mockResolvedValue(makeTaxonomyResponse());
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('shows "Verificando…" on titles the list does not know yet and updates each card after checking the providers', async () => {
    const user = userEvent.setup();
    const onOpenItem = vi.fn();
    const uncheckedAvailability = {
      available: false,
      hasLeg: false,
      hasDub: false,
      providerNames: [],
      unverified: true,
    };
    fetchDiscoverCatalogCachedMock.mockResolvedValue(
      makePageResponse({
        onlyAvailable: false,
        hasNextPage: false,
        nextAniListPage: null,
        items: [
          {
            id: 'anilist-4224',
            title: 'Toradora!',
            alternativeTitles: ['Toradora!'],
            url: 'anisync://anime/anilist/4224?t=Toradora!',
            kind: 'anime',
            poster: 'https://img/toradora.jpg',
            audioType: null,
            year: '2008',
            catalogSource: 'anilist',
            anilistStatus: 'FINISHED',
            externalIds: { aniListId: 4224 },
            providerAvailability: uncheckedAvailability,
          },
          {
            id: 'anilist-900003',
            title: 'Titulo Sem Provedor',
            alternativeTitles: ['Titulo Sem Provedor'],
            url: 'anisync://anime/anilist/900003?t=Titulo%20Sem%20Provedor',
            kind: 'anime',
            poster: 'https://img/sem-provedor.jpg',
            audioType: null,
            year: '1999',
            catalogSource: 'anilist',
            anilistStatus: 'FINISHED',
            externalIds: { aniListId: 900003 },
            providerAvailability: uncheckedAvailability,
          },
        ],
      })
    );

    let resolveToradora: (value: unknown) => void = () => {};
    verifyDiscoverItemAvailabilityMock.mockImplementation((item: { aniListId: number }) =>
      item.aniListId === 4224
        ? new Promise((resolve) => {
            resolveToradora = resolve;
          })
        : Promise.resolve({ available: false, hasLeg: false, hasDub: false, providerNames: [] })
    );

    render(
      <AniListDiscoverPanel
        active
        favorites={[]}
        onOpenItem={onOpenItem}
        onToggleFavorite={() => {}}
      />
    );

    expect(await screen.findByText('Toradora!')).toBeInTheDocument();
    expect(screen.getAllByText('Verificando…').length).toBeGreaterThanOrEqual(1);
    await waitFor(() => expect(screen.getByText('Indisponível')).toBeInTheDocument());
    expect(screen.getByText('Verificando…')).toBeInTheDocument();
    expect(verifyDiscoverItemAvailabilityMock).toHaveBeenCalledWith(
      { aniListId: 4224, titles: ['Toradora!'], kind: 'anime', year: 2008 },
      { audio: 'ALL', forceRefresh: false }
    );

    resolveToradora({
      available: true,
      hasLeg: true,
      hasDub: false,
      legUrl: 'https://www.hinatasoul.com/animes/toradora',
      providerNames: ['Hinata Soul'],
    });
    await waitFor(() => expect(screen.queryByText('Verificando…')).not.toBeInTheDocument());
    expect(screen.getByText('LEG')).toBeInTheDocument();

    await user.click(screen.getByText('Toradora!'));
    expect(onOpenItem).toHaveBeenCalledWith(
      'https://www.hinatasoul.com/animes/toradora',
      'anime',
      expect.anything()
    );
    expect(verifyDiscoverItemAvailabilityMock).toHaveBeenCalledTimes(2);
  });

  it('looks for the dub on the other site, and keeps what it has when that fails', async () => {
    const subtitled = (id: number, title: string) => ({
      id: `anilist-${id}`,
      title,
      alternativeTitles: [title],
      url: `https://topanimes.org/animes/${id}/`,
      kind: 'anime' as const,
      poster: 'https://img/poster.jpg',
      audioType: 'LEG' as const,
      year: '2020',
      externalIds: { aniListId: id },
      providerAvailability: {
        available: true,
        hasLeg: true,
        hasDub: false,
        legUrl: `https://topanimes.org/animes/${id}/`,
        providerNames: ['TopAnimes'],
        mayHaveOtherAudio: true,
      },
    });
    fetchDiscoverCatalogCachedMock.mockResolvedValue(
      makePageResponse({
        hasNextPage: false,
        nextAniListPage: null,
        items: [subtitled(113415, 'Jujutsu Kaisen'), subtitled(4081, 'Natsume Yuujinchou')],
      })
    );
    verifyDiscoverItemAvailabilityMock.mockImplementation(async ({ aniListId }: { aniListId: number }) =>
      aniListId === 113415
        ? {
            available: true,
            hasLeg: true,
            hasDub: true,
            legUrl: 'https://topanimes.org/animes/113415/',
            dubUrl: 'https://www.hinatasoul.com/anime-dublado/jujutsu-kaisen-dublado',
            providerNames: ['TopAnimes', 'Hinata Soul'],
          }
        : null
    );
    const onOpenItem = vi.fn();
    render(<AniListDiscoverPanel active favorites={[]} onOpenItem={onOpenItem} onToggleFavorite={() => {}} />);

    expect(await screen.findByText('DUB · LEG')).toBeInTheDocument();
    expect(screen.getByText('LEG')).toBeInTheDocument();
    expect(screen.queryByText('Verificando…')).not.toBeInTheDocument();
    expect(screen.queryByText('Indisponível')).not.toBeInTheDocument();
    await waitFor(() => expect(verifyDiscoverItemAvailabilityMock).toHaveBeenCalledTimes(2));

    await userEvent.setup().click(screen.getByText('Jujutsu Kaisen'));
    expect(onOpenItem).toHaveBeenCalledWith('https://topanimes.org/animes/113415/', 'anime', expect.anything());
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

  it('keeps "Somente disponíveis", the sort and the other filters when the panel is remounted in the same session', async () => {
    const user = userEvent.setup();
    fetchDiscoverCatalogCachedMock.mockResolvedValue(
      makePageResponse({ hasNextPage: false, nextAniListPage: null })
    );
    const panel = (
      <AniListDiscoverPanel active favorites={[]} onOpenItem={() => {}} onToggleFavorite={() => {}} />
    );

    const first = render(panel);
    expect(await screen.findByText('Sousou no Frieren')).toBeInTheDocument();
    const availability = screen.getByRole('switch', { name: /Somente disponíveis/i });
    expect(availability).toHaveAttribute('aria-checked', 'true');
    await user.click(availability);
    await user.click(screen.getByRole('button', { name: 'Mais Populares' }));
    await user.selectOptions(screen.getByLabelText('Filtrar por áudio disponível'), 'DUB');
    await user.selectOptions(screen.getByLabelText('Filtrar por temporada no AniList'), 'FALL');
    await user.selectOptions(screen.getByLabelText('Filtrar por ano no AniList'), '2024');
    first.unmount();

    // Trocar de seção ou de modo desmonta o painel; ao voltar, os filtros continuam
    fetchDiscoverCatalogCachedMock.mockClear();
    render(panel);
    expect(screen.getByRole('switch', { name: /Somente disponíveis/i })).toHaveAttribute(
      'aria-checked',
      'false'
    );
    expect(screen.getByRole('button', { name: 'Mais Populares' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(screen.getByLabelText('Filtrar por áudio disponível')).toHaveValue('DUB');
    expect(screen.getByLabelText('Filtrar por temporada no AniList')).toHaveValue('FALL');
    expect(screen.getByLabelText('Filtrar por ano no AniList')).toHaveValue('2024');
    await waitFor(() => expect(fetchDiscoverCatalogCachedMock).toHaveBeenCalled());
    expect(fetchDiscoverCatalogCachedMock.mock.calls[0][0]).toMatchObject({
      sort: 'POPULARITY_DESC',
      onlyAvailable: false,
      audio: 'DUB',
      season: 'FALL',
      year: '2024',
    });

    // "Limpar filtros" continua voltando os filtros ao padrão, e isso também fica salvo
    await user.click(screen.getByRole('button', { name: /Limpar filtros/i }));
    expect(screen.getByLabelText('Filtrar por temporada no AniList')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Em Alta' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('opens an inline percentage editor when clicking a tag chip outside X, and explains genres have no percentages', async () => {
    const user = userEvent.setup();
    fetchDiscoverCatalogCachedMock.mockResolvedValue(
      makePageResponse({ hasNextPage: false, nextAniListPage: null })
    );

    render(
      <AniListDiscoverPanel
        active
        favorites={[]}
        onOpenItem={() => {}}
        onToggleFavorite={() => {}}
      />
    );

    expect(await screen.findByText('Sousou no Frieren')).toBeInTheDocument();

    // Open picker and select genre Action + tags Isekai and Witch
    const pickerTrigger = screen.getByRole('button', {
      name: 'Selecionar gêneros e tags do AniList',
    });
    await user.click(pickerTrigger);

    await user.click(await screen.findByRole('button', { name: /^Ação/i }));
    const searchInput = screen.getByLabelText('Buscar gênero ou tag do AniList');
    await user.type(searchInput, 'isekai');
    await user.click(await screen.findByRole('button', { name: /^Isekai/i }));
    await user.clear(searchInput);
    await user.type(searchInput, 'bruxas');
    await user.click(await screen.findByRole('button', { name: /^Bruxas/i }));
    await user.keyboard('{Escape}');

    // Clicking the Isekai tag body (outside X) opens the inline percentage editor
    const isekaiTrigger = screen.getByRole('button', {
      name: /Definir porcentagem mínima da tag Isekai/i,
    });
    await user.click(isekaiTrigger);
    expect(screen.getByTestId('per-tag-rank-editor')).toHaveAttribute('data-editing-tag', 'Isekai');

    // All 0%..100% (step 10%) preset buttons are available; selecting 80% updates the badge and queries discover with tagMinRanks
    for (const step of [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100]) {
      expect(screen.getByRole('button', { name: `${step}%` })).toBeInTheDocument();
    }
    await user.click(screen.getByRole('button', { name: '80%' }));
    expect(screen.getByTestId('per-tag-rank-value')).toHaveTextContent('≥ 80%');

    // + and - step by 1% on tap and keep repeating when held down
    const incBtn = screen.getByTestId('per-tag-rank-inc');
    const decBtn = screen.getByTestId('per-tag-rank-dec');
    await user.pointer({ keys: '[MouseLeft>]', target: incBtn });
    expect(screen.getByTestId('per-tag-rank-value')).toHaveTextContent('≥ 81%');
    await new Promise((r) => setTimeout(r, 470));
    await user.pointer({ keys: '[/MouseLeft]', target: incBtn });
    const heldValue = Number.parseInt(
      (screen.getByTestId('per-tag-rank-value').textContent || '').replace(/\D+/g, ''),
      10
    );
    expect(heldValue).toBeGreaterThanOrEqual(83);

    await user.pointer({ keys: '[MouseLeft>]', target: decBtn });
    await user.pointer({ keys: '[/MouseLeft]', target: decBtn });
    expect(screen.getByTestId('per-tag-rank-value')).toHaveTextContent(`≥ ${heldValue - 1}%`);

    await user.click(screen.getByRole('button', { name: '80%' }));
    expect(screen.getByTestId('per-tag-rank-value')).toHaveTextContent('≥ 80%');
    await waitFor(
      () => {
        const lastCall =
          fetchDiscoverCatalogCachedMock.mock.calls[
            fetchDiscoverCatalogCachedMock.mock.calls.length - 1
          ];
        expect(lastCall?.[0]?.tagMinRanks).toEqual({ Isekai: 80 });
      },
      { timeout: 2000 }
    );

    // Clicking X on Witch removes it without switching the editor to Witch
    await user.click(screen.getByRole('button', { name: 'Remover tag Bruxas' }));
    expect(
      screen.queryByRole('button', { name: /Definir porcentagem mínima da tag Bruxas/i })
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('per-tag-rank-editor')).toHaveAttribute('data-editing-tag', 'Isekai');

    // Clicking the Action genre body (outside X) does not remove it and shows the explanation
    const actionBody = screen.getByRole('button', { name: /^Ação/i });
    await user.click(actionBody);
    const genreInfo = screen.getByTestId('genre-rank-info');
    expect(genreInfo).toHaveTextContent(/não possuem porcentagem/i);
    expect(genreInfo.className).toMatch(/\bsm:max-w-/);
    expect(screen.getByRole('button', { name: 'Remover gênero Ação' })).toBeInTheDocument();
  });

  it('shows tag descriptions and categories in the picker, in the selected tag card, and in excluded tag cards', async () => {
    const user = userEvent.setup();
    fetchDiscoverCatalogCachedMock.mockResolvedValue(
      makePageResponse({ hasNextPage: false, nextAniListPage: null })
    );

    render(
      <AniListDiscoverPanel
        active
        favorites={[]}
        onOpenItem={() => {}}
        onToggleFavorite={() => {}}
      />
    );

    expect(await screen.findByText('Sousou no Frieren')).toBeInTheDocument();

    // Open picker and verify tag description is visible in the list and preview card
    await user.click(
      screen.getByRole('button', { name: 'Selecionar gêneros e tags do AniList' })
    );

    const searchInput = screen.getByLabelText('Buscar gênero ou tag do AniList');
    await user.type(searchInput, 'bruxas');
    await user.click(await screen.findByRole('button', { name: 'Ver descrição de Bruxas' }));
    const pickerPreview = screen.getByTestId('anilist-tag-description-preview');
    expect(pickerPreview).toHaveTextContent('Bruxas');
    expect(pickerPreview).toHaveTextContent('Personagens bruxas.');

    // Exclude Bruxas (2 clicks: include -> exclude) and include Isekai (1 click)
    const witchBtn = screen.getByRole('button', { name: /^Bruxas/i });
    await user.click(witchBtn);
    await user.click(witchBtn);
    await user.clear(searchInput);
    await user.type(searchInput, 'isekai');
    await user.click(await screen.findByRole('button', { name: /^Isekai/i }));
    await user.keyboard('{Escape}');

    // Clicking the included Isekai chip shows its description card together with percentage controls
    await user.click(
      screen.getByRole('button', { name: /Definir porcentagem mínima da tag Isekai/i })
    );
    const editor = screen.getByTestId('per-tag-rank-editor');
    expect(editor.className).toMatch(/\bsm:max-w-/);
    expect(editor).toHaveTextContent('Transportado para outro mundo.');
    expect(screen.getByTestId('per-tag-description')).toHaveTextContent(
      'Transportado para outro mundo.'
    );

    // Clicking the excluded Bruxas chip body opens its description card together with percentage controls starting at 18%
    await user.click(
      screen.getByRole('button', { name: /Ver descrição da tag excluída Bruxas/i })
    );
    const excludedCard = screen.getByTestId('excluded-tag-description-card');
    expect(excludedCard.className).toMatch(/\bsm:max-w-/);
    expect(excludedCard).toHaveTextContent('Bruxas');
    expect(excludedCard).toHaveTextContent('Personagens bruxas.');
    expect(excludedCard).toHaveTextContent(/Excluída/i);
    expect(screen.getByTestId('excluded-tag-rank-value')).toHaveTextContent('≥ 18%');

    // Selecting 0% on the excluded tag updates its badge/value and sends excludeTagMinRanks: { Witch: 0 }
    await user.click(screen.getByRole('button', { name: '0%' }));
    expect(screen.getByTestId('excluded-tag-rank-value')).toHaveTextContent('≥ 0%');
    await waitFor(
      () => {
        const lastCall =
          fetchDiscoverCatalogCachedMock.mock.calls[
            fetchDiscoverCatalogCachedMock.mock.calls.length - 1
          ];
        expect(lastCall?.[0]?.excludeTagMinRanks).toEqual({ Witch: 0 });
      },
      { timeout: 2000 }
    );

    // Stepping +1% and resetting back to 18% default works cleanly
    const exclIncBtn = screen.getByTestId('excluded-tag-rank-inc');
    await user.pointer({ keys: '[MouseLeft>]', target: exclIncBtn });
    await user.pointer({ keys: '[/MouseLeft]', target: exclIncBtn });
    expect(screen.getByTestId('excluded-tag-rank-value')).toHaveTextContent('≥ 1%');
    await user.click(screen.getByTestId('excluded-tag-rank-reset'));
    expect(screen.getByTestId('excluded-tag-rank-value')).toHaveTextContent('≥ 18%');

    // Clicking X on the excluded chip removes it cleanly and closes the card
    await user.click(screen.getByRole('button', { name: 'Remover exclusão da tag Bruxas' }));
    expect(screen.queryByTestId('excluded-tag-description-card')).not.toBeInTheDocument();
  });

  it('closes the open tag picker window when Android system Back button is pressed', async () => {
    const user = userEvent.setup();
    fetchDiscoverCatalogCachedMock.mockResolvedValue(
      makePageResponse({ hasNextPage: false, nextAniListPage: null })
    );

    render(
      <AniListDiscoverPanel
        active
        favorites={[]}
        onOpenItem={() => {}}
        onToggleFavorite={() => {}}
      />
    );

    expect(await screen.findByText('Sousou no Frieren')).toBeInTheDocument();

    // When closed, Android back overlay stack does not consume Back
    expect(consumeAndroidBackOverlay()).toBe(false);

    const pickerTrigger = screen.getByRole('button', {
      name: 'Selecionar gêneros e tags do AniList',
    });
    await user.click(pickerTrigger);
    expect(screen.getByRole('dialog', { name: 'Gêneros e Tags do AniList' })).toBeInTheDocument();

    // Pressing Android Back consumes the press and closes the tag picker window
    expect(consumeAndroidBackOverlay()).toBe(true);
    await waitFor(() => {
      expect(
        screen.queryByRole('dialog', { name: 'Gêneros e Tags do AniList' })
      ).not.toBeInTheDocument();
    });

    // Subsequent Android Back press is no longer consumed by the closed picker
    expect(consumeAndroidBackOverlay()).toBe(false);
  });

  it('anchors the floating tag/genre popover directly below the clicked chip and clamps horizontally within container bounds', () => {
    // Mobile / full-width container -> no offset
    expect(
      computeAnchoredCardOffsetPx({
        chipLeft: 120,
        containerLeft: 16,
        containerWidth: 380,
        cardWidth: 380,
      })
    ).toBe(0);

    // Chip on far left -> 0px offset
    expect(
      computeAnchoredCardOffsetPx({
        chipLeft: 100,
        containerLeft: 100,
        containerWidth: 1150,
        cardWidth: 380,
      })
    ).toBe(0);

    // Chip on the right half -> aligns card directly beneath chip left edge
    expect(
      computeAnchoredCardOffsetPx({
        chipLeft: 750,
        containerLeft: 100,
        containerWidth: 1150,
        cardWidth: 380,
      })
    ).toBe(650);

    // Chip near the far right edge -> clamps flush inside container (1150 - 380 = 770)
    expect(
      computeAnchoredCardOffsetPx({
        chipLeft: 1050,
        containerLeft: 100,
        containerWidth: 1150,
        cardWidth: 380,
      })
    ).toBe(770);

    // Desktop row-1 chip on the right -> floats right below row 1 (chipBottom - containerTop + 8)
    expect(
      computeAnchoredCardPosition({
        chipLeft: 750,
        chipBottom: 238,
        chipHeight: 28,
        containerLeft: 100,
        containerTop: 200,
        containerWidth: 1150,
        cardWidth: 380,
        isMobile: false,
      })
    ).toEqual({ left: 650, top: 46 });

    // Mobile -> full-width (left 0) while still anchoring vertically beneath the tapped chip row
    expect(
      computeAnchoredCardPosition({
        chipLeft: 180,
        chipBottom: 274,
        chipHeight: 28,
        containerLeft: 16,
        containerTop: 200,
        containerWidth: 360,
        cardWidth: 360,
        isMobile: true,
      })
    ).toEqual({ left: 0, top: 82 });

    // Unmeasured DOM (chipHeight 0) -> top falls back to null for CSS positioning
    expect(
      computeAnchoredCardPosition({
        chipLeft: 0,
        chipBottom: 0,
        chipHeight: 0,
        containerLeft: 0,
        containerTop: 0,
        containerWidth: 0,
        cardWidth: 380,
      })
    ).toEqual({ left: 0, top: null });
  });

  it('renders the tag detail card as a floating popover and dismisses it on outside pointerdown, Escape, and Android Back', async () => {
    const user = userEvent.setup();
    fetchDiscoverCatalogCachedMock.mockResolvedValue(
      makePageResponse({ hasNextPage: false, nextAniListPage: null })
    );

    render(
      <AniListDiscoverPanel
        active
        favorites={[]}
        onOpenItem={() => {}}
        onToggleFavorite={() => {}}
      />
    );

    expect(await screen.findByText('Sousou no Frieren')).toBeInTheDocument();

    // Pick Isekai tag
    await user.click(
      screen.getByRole('button', { name: 'Selecionar gêneros e tags do AniList' })
    );
    const searchInput = screen.getByLabelText('Buscar gênero ou tag do AniList');
    await user.type(searchInput, 'isekai');
    await user.click(await screen.findByRole('button', { name: /^Isekai/i }));
    await user.keyboard('{Escape}');

    const isekaiTrigger = screen.getByRole('button', {
      name: /Definir porcentagem mínima da tag Isekai/i,
    });

    // Open floating editor -> positioned absolutely as floating overlay
    await user.click(isekaiTrigger);
    const editor = screen.getByTestId('per-tag-rank-editor');
    expect(editor.className).toMatch(/\babsolute\b/);
    expect(editor.className).toMatch(/\bz-30\b/);

    // Escape closes the floating popover
    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('per-tag-rank-editor')).not.toBeInTheDocument();

    // Re-open -> clicking outside (e.g. sort tab in toolbar) dismisses it
    await user.click(isekaiTrigger);
    expect(screen.getByTestId('per-tag-rank-editor')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Em Alta' }));
    expect(screen.queryByTestId('per-tag-rank-editor')).not.toBeInTheDocument();

    // Re-open -> Android system Back consumes and closes the floating popover
    await user.click(isekaiTrigger);
    expect(screen.getByTestId('per-tag-rank-editor')).toBeInTheDocument();
    expect(consumeAndroidBackOverlay()).toBe(true);
    await waitFor(() => {
      expect(screen.queryByTestId('per-tag-rank-editor')).not.toBeInTheDocument();
    });
    expect(consumeAndroidBackOverlay()).toBe(false);
  });

  it('batches multi-tag selections while AniListTagPicker is open and fires a single request on close (0 calls on no-op)', async () => {
    const user = userEvent.setup();
    fetchDiscoverCatalogCachedMock.mockResolvedValue(
      makePageResponse({ hasNextPage: false, nextAniListPage: null })
    );

    render(
      <AniListDiscoverPanel
        active
        favorites={[]}
        onOpenItem={() => {}}
        onToggleFavorite={() => {}}
      />
    );

    expect(await screen.findByText('Sousou no Frieren')).toBeInTheDocument();
    expect(fetchDiscoverCatalogCachedMock).toHaveBeenCalledTimes(1);

    // Open picker and toggle multiple genres/tags slowly (> 500ms) — must NOT trigger background requests while open!
    await user.click(
      screen.getByRole('button', { name: 'Selecionar gêneros e tags do AniList' })
    );
    expect(screen.getByRole('button', { name: 'Fechar' })).toBeInTheDocument();

    await user.click(await screen.findByRole('button', { name: /^Ação/i }));
    // Footer button updates to "Aplicar" when pending changes exist while open
    expect(screen.getByRole('button', { name: 'Aplicar' })).toBeInTheDocument();

    const searchInput = screen.getByLabelText('Buscar gênero ou tag do AniList');
    await user.type(searchInput, 'isekai');
    await user.click(await screen.findByRole('button', { name: /^Isekai/i }));
    await user.clear(searchInput);
    await user.type(searchInput, 'bruxas');
    const witchBtn = await screen.findByRole('button', { name: /^Bruxas/i });
    await user.click(witchBtn);
    await user.click(witchBtn); // exclude Witch

    // Wait past the normal 450ms debounce while picker stays open -> still 0 extra requests!
    await new Promise((r) => setTimeout(r, 520));
    expect(fetchDiscoverCatalogCachedMock).toHaveBeenCalledTimes(1);

    // Clicking "Aplicar" closes the picker and fires ONE single batched request immediately
    await user.click(screen.getByRole('button', { name: 'Aplicar' }));
    await waitFor(() => expect(fetchDiscoverCatalogCachedMock).toHaveBeenCalledTimes(2));
    expect(fetchDiscoverCatalogCachedMock.mock.calls[1][0]).toMatchObject({
      genres: ['Action'],
      tags: ['Isekai'],
      excludeTags: ['Witch'],
    });

    // Opening the picker, toggling Fantasia 3x (include -> exclude -> none) back to identical state,
    // and closing must fire 0 redundant requests!
    await user.click(
      screen.getByRole('button', { name: 'Selecionar gêneros e tags do AniList' })
    );
    const fantasyBtn = await screen.findByRole('button', { name: /^Fantasia/i });
    await user.click(fantasyBtn);
    await user.click(fantasyBtn);
    await user.click(fantasyBtn);
    await user.keyboard('{Escape}');
    await new Promise((r) => setTimeout(r, 520));
    expect(fetchDiscoverCatalogCachedMock).toHaveBeenCalledTimes(2);
  });

  it('displays live countdown on AniList 429 rate-limit error and auto-retries once when countdown reaches 0', async () => {
    const rateErr = new Error(
      'Limite temporário da API do AniList atingido. Aguarde 1s e tente novamente.'
    ) as Error & { retryAfterSeconds?: number };
    rateErr.retryAfterSeconds = 1;

    fetchDiscoverCatalogCachedMock
      .mockRejectedValueOnce(rateErr)
      .mockResolvedValueOnce(makePageResponse({ hasNextPage: false, nextAniListPage: null }));

    render(
      <AniListDiscoverPanel
        active
        favorites={[]}
        onOpenItem={() => {}}
        onToggleFavorite={() => {}}
      />
    );

    expect(
      await screen.findByText(/Tentando novamente em 1s/i)
    ).toBeInTheDocument();

    // After ~1s countdown expires, panel automatically retries without forceRefresh and renders items
    expect(await screen.findByText('Sousou no Frieren', {}, { timeout: 3000 })).toBeInTheDocument();
    expect(fetchDiscoverCatalogCachedMock).toHaveBeenCalledTimes(2);
    expect(fetchDiscoverCatalogCachedMock.mock.calls[1][1]).toMatchObject({
      forceRefresh: false,
    });
  });

  it('does not double-fire when a prior 429 countdown expires while the tag picker is open and user applies new filters', async () => {
    const user = userEvent.setup();
    const rateErr = new Error(
      'Limite temporário da API do AniList atingido. Aguarde 1s e tente novamente.'
    ) as Error & { retryAfterSeconds?: number };
    rateErr.retryAfterSeconds = 1;

    fetchDiscoverCatalogCachedMock
      .mockRejectedValueOnce(rateErr)
      .mockResolvedValue(makePageResponse({ hasNextPage: false, nextAniListPage: null }));

    render(
      <AniListDiscoverPanel
        active
        favorites={[]}
        onOpenItem={() => {}}
        onToggleFavorite={() => {}}
      />
    );

    expect(await screen.findByText(/Tentando novamente em 1s/i)).toBeInTheDocument();
    expect(fetchDiscoverCatalogCachedMock).toHaveBeenCalledTimes(1);

    // Open picker while 1s countdown is running, wait for countdown to hit 0, pick Ação, then click Aplicar
    await user.click(
      screen.getByRole('button', { name: 'Selecionar gêneros e tags do AniList' })
    );
    await new Promise((r) => setTimeout(r, 1150));
    await user.click(await screen.findByRole('button', { name: /^Ação/i }));
    await user.click(screen.getByRole('button', { name: 'Aplicar' }));

    expect(await screen.findByText('Sousou no Frieren')).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 200));
    // Must be exactly 2 total calls (1 initial 429 + 1 single Aplicar call — NEVER a duplicate retry!)
    expect(fetchDiscoverCatalogCachedMock).toHaveBeenCalledTimes(2);
  });
});
