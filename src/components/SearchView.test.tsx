import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { CatalogMediaItem, SearchResultItem } from '../lib/types';
import { Header } from './Header';
import { SearchView } from './SearchView';

const noop = () => {};

function renderHeader(overrides: Partial<Parameters<typeof Header>[0]> = {}) {
  return render(
    <Header
      activeSection="library"
      onSelectSection={noop}
      onGoHome={noop}
      alerts={[]}
      unreadCount={0}
      checkingAlerts={false}
      lastEpisodeCheckAt={null}
      notificationPermission="default"
      quietHoursActive={false}
      quietHoursEnd={8}
      onCheckAlerts={noop}
      onMarkAllRead={noop}
      onMarkAlertRead={noop}
      onDismissAlert={noop}
      onClearReadAlerts={noop}
      onOpenAlert={noop}
      onOpenAlertAnime={noop}
      onRequestPushNotifications={noop}
      onSendTestNotification={noop}
      onOpenNotificationSettings={noop}
      onOpenUpdateSettings={noop}
      hasAppUpdate={false}
      latestRelease={null}
      onOpenSettings={noop}
      searchOpen={false}
      onOpenSearch={noop}
      {...overrides}
    />
  );
}

describe('Header search icon & dedicated SearchView', () => {
  it('renders a magnifying-glass search trigger in Header and calls onOpenSearch when clicked', async () => {
    const user = userEvent.setup();
    const onOpenSearch = vi.fn();
    renderHeader({ onOpenSearch, searchOpen: false });

    const searchBtn = screen.getByRole('button', { name: 'Buscar animes' });
    expect(searchBtn).toHaveAttribute('aria-pressed', 'false');
    await user.click(searchBtn);
    expect(onOpenSearch).toHaveBeenCalledTimes(1);
  });

  it('defaults Somente disponíveis to checked, exposes Aleatório and recent searches, and uses type="text" to avoid Android double-X', async () => {
    const user = userEvent.setup();
    const onSearch = vi.fn();
    const onChangeOnlyAvailable = vi.fn();
    const onOpenRandom = vi.fn();
    const onRemoveRecentSearch = vi.fn();

    render(
      <SearchView
        query=""
        onlyAvailable={true}
        results={null}
        searching={false}
        hasNextPage={false}
        searchPage={1}
        searchTotalPages={1}
        loadingMore={false}
        loadingRandom={false}
        recentSearches={['Frieren', 'Dandadan']}
        favorites={[]}
        onSearch={onSearch}
        onChangeOnlyAvailable={onChangeOnlyAvailable}
        onLoadMore={noop}
        onClearSearch={noop}
        onClose={noop}
        onOpenRandom={onOpenRandom}
        onRemoveRecentSearch={onRemoveRecentSearch}
        onClearRecentSearches={noop}
        onOpenItem={noop}
        onToggleFavorite={noop}
      />
    );

    const input = screen.getByLabelText('Buscar animes');
    expect(input).toHaveAttribute('type', 'text');
    expect(input).toHaveAttribute('enterkeyhint', 'search');

    const switchBtn = screen.getByTestId('search-only-available-switch');
    expect(switchBtn).toHaveAttribute('role', 'switch');
    expect(switchBtn).toHaveAttribute('aria-checked', 'true');
    expect(switchBtn).toHaveTextContent('Somente disponíveis');

    // Aleatório button is accessible right inside the dedicated search view
    await user.click(screen.getByRole('button', { name: 'Abrir título aleatório' }));
    expect(onOpenRandom).toHaveBeenCalledTimes(1);

    // Clicking a recent search triggers immediate search
    await user.click(screen.getByRole('button', { name: 'Frieren' }));
    expect(onSearch).toHaveBeenCalledWith('Frieren', { onlyAvailable: true, recordHistory: true });

    // Toggling Somente disponíveis passes false and current input
    await user.click(switchBtn);
    expect(onChangeOnlyAvailable).toHaveBeenCalledWith(false, 'Frieren');

    // Removing a recent search calls onRemoveRecentSearch
    await user.click(screen.getByRole('button', { name: 'Remover busca recente Dandadan' }));
    expect(onRemoveRecentSearch).toHaveBeenCalledWith('Dandadan');
  });

  it('offers one-click "Incluir títulos indisponíveis" when onlyAvailable yields 0 results, and allows opening & favoriting unavailable titles', async () => {
    const user = userEvent.setup();
    const onChangeOnlyAvailable = vi.fn();
    const onOpenItem = vi.fn();
    const onToggleFavorite = vi.fn();

    const { rerender } = render(
      <SearchView
        query="Witch Hat Atelier"
        onlyAvailable={true}
        results={[]}
        searching={false}
        hasNextPage={false}
        searchPage={1}
        searchTotalPages={1}
        loadingMore={false}
        loadingRandom={false}
        recentSearches={[]}
        favorites={[]}
        onSearch={noop}
        onChangeOnlyAvailable={onChangeOnlyAvailable}
        onLoadMore={noop}
        onClearSearch={noop}
        onClose={noop}
        onOpenRandom={noop}
        onRemoveRecentSearch={noop}
        onClearRecentSearches={noop}
        onOpenItem={onOpenItem}
        onToggleFavorite={onToggleFavorite}
      />
    );

    await user.click(screen.getByTestId('search-include-unavailable-cta'));
    expect(onChangeOnlyAvailable).toHaveBeenCalledWith(false, 'Witch Hat Atelier');

    const unavailableResult: SearchResultItem = {
      id: 'anilist-146984',
      title: 'Tongari Boushi no Atelier',
      englishTitle: 'Witch Hat Atelier',
      url: 'anisync://anime/anilist/146984--tongari-boushi-no-atelier',
      kind: 'anime',
      poster: 'https://img/wha.jpg',
      year: '2026',
      audioType: null,
      catalogSource: 'anilist',
      anilistStatus: 'NOT_YET_RELEASED',
      externalIds: { aniListId: 146984 },
      providerAvailability: {
        available: false,
        hasLeg: false,
        hasDub: false,
        providerNames: [],
        unreleased: true,
      },
    };
    const availableResult: SearchResultItem = {
      id: 'anilist-154587',
      title: 'Sousou no Frieren',
      url: 'https://topanimes.net/animes/sousou-no-frieren/',
      kind: 'anime',
      poster: 'https://img/frieren.jpg',
      year: '2023',
      rating: '9.1',
      audioType: 'DUB',
      sourceServerName: 'TopAnimes',
      providerAvailability: {
        available: true,
        hasLeg: true,
        hasDub: true,
        providerNames: ['TopAnimes'],
      },
    };

    rerender(
      <SearchView
        query="Witch Hat Atelier"
        onlyAvailable={false}
        results={[unavailableResult, availableResult]}
        searching={false}
        hasNextPage={false}
        searchPage={1}
        searchTotalPages={1}
        loadingMore={false}
        loadingRandom={false}
        recentSearches={[]}
        favorites={[]}
        onSearch={noop}
        onChangeOnlyAvailable={onChangeOnlyAvailable}
        onLoadMore={noop}
        onClearSearch={noop}
        onClose={noop}
        onOpenRandom={noop}
        onRemoveRecentSearch={noop}
        onClearRecentSearches={noop}
        onOpenItem={onOpenItem}
        onToggleFavorite={onToggleFavorite}
      />
    );

    // A card is a work, not a page of a provider: it does not name the site it came from.
    expect(screen.queryByText(/TopAnimes/)).toBeNull();

    expect(screen.getByText('Em breve')).toBeInTheDocument();
    expect(screen.getByText('DUB · LEG')).toBeInTheDocument();

    // Favoriting the unavailable anime preserves providerAvailability.available === false
    await user.click(
      screen.getByRole('button', { name: 'Favoritar Tongari Boushi no Atelier' })
    );
    expect(onToggleFavorite).toHaveBeenCalledTimes(1);
    const favoritedPayload = onToggleFavorite.mock.calls[0][0] as CatalogMediaItem;
    expect(favoritedPayload.url).toBe('anisync://anime/anilist/146984--tongari-boushi-no-atelier');
    expect(favoritedPayload.providerAvailability?.available).toBe(false);
    expect(favoritedPayload.anilistStatus).toBe('NOT_YET_RELEASED');

    // Opening the unavailable anime calls onOpenItem with its anisync:// URI and seed
    await user.click(screen.getByText('Tongari Boushi no Atelier'));
    expect(onOpenItem).toHaveBeenCalledWith(
      'anisync://anime/anilist/146984--tongari-boushi-no-atelier',
      'anime',
      expect.objectContaining({
        title: 'Tongari Boushi no Atelier',
        externalIds: { aniListId: 146984 },
      })
    );
  });

  it('removes the legacy fixed search bar from CatalogView in favor of the Header trigger + SearchView', () => {
    const dir = dirname(fileURLToPath(import.meta.url));
    const catalogViewSrc = readFileSync(resolve(dir, 'CatalogView.tsx'), 'utf8');
    expect(catalogViewSrc).not.toContain('catalog-search-input');
    expect(catalogViewSrc).not.toContain('showGlobalSearchBar');
  });
});
