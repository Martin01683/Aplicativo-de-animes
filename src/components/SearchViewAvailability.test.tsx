import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProviderAvailabilityInfo, SearchResultItem } from '../lib/types';

const verifyMock = vi.fn();
vi.mock('../lib/prefetchCache', () => ({
  verifyDiscoverItemAvailability: (...args: unknown[]) => verifyMock(...args),
}));

import { SearchView, type SearchViewProps } from './SearchView';

const NOWHERE: ProviderAvailabilityInfo = { available: false, hasLeg: false, hasDub: false, providerNames: [] };
const onHinata = (page: string): ProviderAvailabilityInfo => ({
  available: true,
  hasLeg: true,
  hasDub: false,
  legUrl: `https://www.hinatasoul.com/animes/${page}`,
  providerNames: ['Hinata Soul'],
});

/** A title that AniList has, of which it is not known whether the sites have it. */
const entry = (
  aniListId: number,
  title: string,
  availability: ProviderAvailabilityInfo = { ...NOWHERE, unverified: true }
): SearchResultItem => ({
  id: `anilist-${aniListId}`,
  title,
  alternativeTitles: [title],
  url: `anisync://anime/anilist/${aniListId}`,
  kind: 'anime',
  poster: '',
  year: '2008',
  audioType: null,
  catalogSource: 'anilist',
  externalIds: { aniListId },
  providerAvailability: availability,
});

const noop = () => {};
const view = (props: Partial<SearchViewProps>) => (
  <SearchView
    query="toradora"
    onlyAvailable={false}
    results={null}
    searching={false}
    hasNextPage={false}
    searchPage={1}
    searchTotalPages={1}
    loadingMore={false}
    loadingRandom={false}
    recentSearches={[]}
    favorites={[]}
    onSearch={noop}
    onChangeOnlyAvailable={noop}
    onLoadMore={noop}
    onClearSearch={noop}
    onClose={noop}
    onOpenRandom={noop}
    onRemoveRecentSearch={noop}
    onClearRecentSearches={noop}
    onOpenItem={noop}
    onToggleFavorite={noop}
    {...props}
  />
);
const titlesAsked = () => verifyMock.mock.calls.map(([{ titles }]) => titles[0]);

describe('SearchView: titles that may be on the sites', () => {
  beforeEach(() => {
    verifyMock.mockReset();
  });

  it('are looked for there, and open the page that is found', async () => {
    const answers = new Map<number, (availability: ProviderAvailabilityInfo) => void>();
    verifyMock.mockImplementation(({ aniListId }) => new Promise((answer) => answers.set(aniListId, answer)));
    const onOpenItem = vi.fn();
    render(view({ results: [entry(4224, 'Toradora!'), entry(9, 'Toradora SOS!'), entry(7, 'Known', NOWHERE)], onOpenItem }));

    expect(screen.getAllByText('Verificando…')).toHaveLength(2);
    expect(titlesAsked()).toEqual(['Toradora!', 'Toradora SOS!']);
    answers.get(9)?.(NOWHERE);
    await waitFor(() => expect(screen.getAllByText('Indisponível')).toHaveLength(2));
    answers.get(4224)?.(onHinata('toradora'));
    expect(await screen.findByText('LEG')).toBeInTheDocument();
    expect(screen.queryByText('Verificando…')).toBeNull();

    await userEvent.click(screen.getByRole('heading', { name: 'Toradora!' }));
    expect(onOpenItem).toHaveBeenCalledWith('https://www.hinatasoul.com/animes/toradora', 'anime', expect.anything());
  });

  it('say which are not seasons, whose series the sites may have', async () => {
    verifyMock.mockResolvedValue(NOWHERE);
    render(view({ results: [{ ...entry(110640, 'Attack on Skytree'), mediaFormat: 'Especial' }] }));
    await screen.findByText('Indisponível');
    expect(verifyMock.mock.calls[0][0]).toMatchObject({ aniListId: 110640, mediaFormat: 'Especial' });
  });

  it('a few at a time, each one only once', async () => {
    const answers: Array<() => void> = [];
    verifyMock.mockImplementation(() => new Promise((answer) => answers.push(() => answer(NOWHERE))));
    const results = [1, 2, 3, 4, 5].map((id) => entry(id, `Title ${id}`));
    const { rerender } = render(view({ results }));
    expect(titlesAsked()).toEqual(['Title 1', 'Title 2', 'Title 3']);
    // More of them came
    rerender(view({ results: [...results, entry(6, 'Title 6')] }));
    expect(titlesAsked()).toHaveLength(3);
    answers[0]();
    await waitFor(() => expect(titlesAsked()).toEqual(['Title 1', 'Title 2', 'Title 3', 'Title 4']));
  });

  it('are left alone while another search is on or the results are not on the screen', async () => {
    verifyMock.mockResolvedValue(NOWHERE);
    const results = [entry(4224, 'Toradora!')];
    const { rerender } = render(view({ results, searching: true }));
    rerender(view({ results, isHidden: true }));
    expect(verifyMock).not.toHaveBeenCalled();
    rerender(view({ results: [entry(1, 'Monster')] }));
    await screen.findByText('Indisponível');
    expect(titlesAsked()).toEqual(['Monster']);
  });
});
