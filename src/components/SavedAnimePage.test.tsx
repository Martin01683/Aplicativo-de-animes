import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { expect, it, vi } from 'vitest';
import type { AnimeDetails, AnimeEpisodeLink } from '../lib/types';
import { AnimeDetailView } from './AnimeDetailView';

// A series page saved on the device shows at once, and tells so only if it could not be updated.

vi.mock('../lib/apiClient', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/apiClient')>()),
  apiFetch: vi.fn().mockImplementation(async () => new Response('{}', { status: 200 })),
}));

const YESTERDAY = new Date();
YESTERDAY.setDate(YESTERDAY.getDate() - 1);
YESTERDAY.setHours(21, 10, 0, 0);

const episode = (n: number, availableOnServer: boolean): AnimeEpisodeLink => ({
  title: `Título ${n}`,
  url: `https://www.hinatasoul.com/videos/${n}`,
  numberLabel: `EP ${n}`,
  seasonNumber: 1,
  episodeNumber: n,
  date: '01/01/2026',
  availableOnServer,
});

const anime: AnimeDetails = {
  title: 'Naruto',
  url: 'https://www.hinatasoul.com/animes/naruto',
  kind: 'anime',
  poster: '',
  backdrop: '',
  audioType: 'LEG',
  synopsis: 'Um ninja.',
  genres: ['Ação'],
  episodes: [episode(1, true), episode(2, false)],
};

const view = (props: Partial<ComponentProps<typeof AnimeDetailView>>) => (
  <AnimeDetailView
    anime={anime}
    isFavorite={false}
    watchedUrls={new Set()}
    onToggleFavorite={vi.fn()}
    onToggleEpisodesWatched={vi.fn()}
    onOpenEpisode={vi.fn()}
    onBack={vi.fn()}
    {...props}
  />
);

it('only shows that it is loading, as any page does, while the newest episodes are looked for', () => {
  render(
    view({ loadingStage: 'quick', savedPage: { savedAt: YESTERDAY.getTime(), failed: false } })
  );
  expect(screen.getByText('Verificando servidores e episódios disponíveis...')).toBeInTheDocument();
  expect(screen.queryByText(/salva/)).not.toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(screen.getByText('Verificando...')).toBeInTheDocument();
  expect(screen.queryByText(/indisponíve/)).not.toBeInTheDocument();
});

it('warns that the seasons may be wrong when the official list could not be had', async () => {
  const onCheckAgain = vi.fn();
  const withoutList = { ...anime, officialEpisodesFailed: true };
  const { rerender } = render(view({ anime: withoutList, loadingStage: 'ready', onCheckAgain }));
  expect(screen.getByRole('alert')).toHaveTextContent(
    'A lista oficial de episódios não respondeu agora. As temporadas e os números podem estar errados.'
  );
  await userEvent.setup().click(screen.getByRole('button', { name: 'Procurar de novo' }));
  expect(onCheckAgain).toHaveBeenCalledTimes(1);

  rerender(view({ anime: withoutList, loadingStage: 'quick', onCheckAgain }));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('warns that the official names are of another day when they could not be asked for', () => {
  const onCheckAgain = vi.fn();
  const withLastList = { ...anime, officialEpisodesSavedAt: YESTERDAY.getTime() };
  const { rerender } = render(view({ anime: withLastList, loadingStage: 'ready', onCheckAgain }));
  expect(screen.getByRole('alert')).toHaveTextContent(
    'O TheTVDB não respondeu agora. Os nomes e as datas oficiais dos episódios foram salvos ontem às 21:10.'
  );
  expect(screen.getByRole('button', { name: 'Procurar de novo' })).toBeInTheDocument();

  rerender(view({ anime: withLastList, loadingStage: 'quick', onCheckAgain }));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('warns that the newest episode may be missing when they could not be looked for', async () => {
  const onCheckAgain = vi.fn();
  render(
    view({ loadingStage: 'ready', savedPage: { savedAt: YESTERDAY.getTime(), failed: true }, onCheckAgain })
  );
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Não foi possível procurar episódios novos. Esta lista foi salva ontem às 21:10 e pode não ter o mais recente.'
  );
  await userEvent.setup().click(screen.getByRole('button', { name: 'Procurar de novo' }));
  expect(onCheckAgain).toHaveBeenCalledTimes(1);
});
