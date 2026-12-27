import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { LibraryListsView } from './LibraryListsView';
import { LiveChartCalendar } from './LiveChartCalendar';
import type { LibraryTabId } from '../lib/libraryLists';
import type { OfflineDownloadRecord } from '../lib/offlineDownloads';
import type {
  CalendarDayNotice,
  CalendarDaySection,
  CatalogMediaItem,
  FavoriteAlertEntry,
  LiveChartScheduleMode,
  WatchHistoryEntry,
} from '../lib/types';

afterEach(() => {
  cleanup();
});

function LibraryHarness() {
  const [activeTab, setActiveTab] = useState<LibraryTabId>('pending');
  const favorites: CatalogMediaItem[] = [
    {
      id: 'fav-frieren',
      title: 'Sousou no Frieren',
      url: 'https://topanimes.net/animes/sousou-no-frieren/',
      kind: 'anime',
      poster: '',
      audioType: 'LEG',
    },
    {
      id: 'fav-bleach',
      title: 'Bleach Dublado',
      url: 'https://topanimes.net/animes/bleach-dublado/',
      kind: 'anime',
      poster: '',
      audioType: 'DUB',
    },
  ];
  const history: WatchHistoryEntry[] = [
    {
      url: 'https://topanimes.net/episodio/frieren-ep-1/',
      seriesUrl: 'https://topanimes.net/animes/sousou-no-frieren/',
      seriesTitle: 'Sousou no Frieren',
      title: 'Episódio 1',
      poster: '',
      kind: 'episode',
      watchedAt: '2026-11-30T10:00:00Z',
      positionSec: 300,
      durationSec: 1440,
      completed: false,
    },
    {
      url: 'https://topanimes.net/episodio/one-piece-ep-1000/',
      seriesUrl: 'https://topanimes.net/animes/one-piece/',
      seriesTitle: 'One Piece',
      title: 'Episódio 1000',
      poster: '',
      kind: 'episode',
      watchedAt: '2026-11-29T10:00:00Z',
      positionSec: 1440,
      durationSec: 1440,
      completed: true,
    },
  ];
  const offlineDownloads: OfflineDownloadRecord[] = [
    {
      id: 'dl-1',
      episodeUrl: 'https://topanimes.net/episodio/frieren-ep-2/',
      canonicalUrl: 'https://topanimes.net/episodio/frieren-ep-2/',
      title: 'Não Precisava Ser Magia',
      seriesTitle: 'Sousou no Frieren',
      seriesUrl: 'https://topanimes.net/animes/sousou-no-frieren/',
      episodeLabel: 'EP 2',
      seasonNumber: 1,
      episodeNumber: 2,
      status: 'completed',
      progress: 100,
      sizeBytes: 120_000_000,
      downloadedBytes: 120_000_000,
      totalBytes: 120_000_000,
      format: 'mp4',
      storageKind: 'web-idb',
      subtitles: [],
      savedAt: 1000,
    },
    {
      id: 'dl-2',
      episodeUrl: 'https://topanimes.net/episodio/dandadan-ep-1/',
      canonicalUrl: 'https://topanimes.net/episodio/dandadan-ep-1/',
      title: 'Episódio 1',
      seriesTitle: 'Dandadan',
      seriesUrl: 'https://topanimes.net/animes/dandadan/',
      episodeLabel: 'EP 1',
      seasonNumber: 1,
      episodeNumber: 1,
      status: 'completed',
      progress: 100,
      sizeBytes: 90_000_000,
      downloadedBytes: 90_000_000,
      totalBytes: 90_000_000,
      format: 'mp4',
      storageKind: 'web-idb',
      subtitles: [],
      savedAt: 2000,
    },
  ];

  return (
    <LibraryListsView
      activeTab={activeTab}
      onChangeTab={setActiveTab}
      favorites={favorites}
      history={history}
      alerts={[]}
      offlineDownloads={offlineDownloads}
      onOpenDownloadSettings={vi.fn()}
      onOpenSeedingSettings={vi.fn()}
      onOpenItem={vi.fn()}
      onClearHistory={vi.fn()}
      onRemoveHistoryEntry={vi.fn()}
      onOpenOfflineEpisode={vi.fn()}
      onCancelOfflineDownload={vi.fn()}
      onDeleteOfflineDownload={vi.fn()}
      onDeleteOfflineDownloadsBatch={vi.fn()}
      onClearOfflineQueue={vi.fn()}
      onDeleteAllOfflineDownloads={vi.fn()}
      onSelectSection={vi.fn()}
      renderFavoriteCard={(fav) => <div key={fav.id}>{fav.title}</div>}
      renderHistoryCard={(entry) => (
        <div key={entry.url}>
          {entry.seriesTitle} — {entry.title}
        </div>
      )}
    />
  );
}

describe('LibraryListsView filter bars across all 4 tabs', () => {
  it('renders and applies independent local filter bars on Pendentes, Favoritos, Histórico, and Downloads', async () => {
    const user = userEvent.setup();
    render(<LibraryHarness />);

    // 1. Pendentes tab
    const pendingInput = screen.getByPlaceholderText('Filtrar nos pendentes...');
    await user.type(pendingInput, 'bleach');
    expect(screen.getByRole('heading', { name: 'Bleach' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Sousou no Frieren' })).not.toBeInTheDocument();

    // 2. Favoritos tab (independent query state)
    await user.click(screen.getByRole('tab', { name: /Favoritos/i }));
    const favInput = screen.getByPlaceholderText('Filtrar nos favoritos...');
    expect(favInput).toHaveAttribute('type', 'text');
    expect(favInput).toHaveAttribute('enterkeyhint', 'search');
    expect(favInput).toHaveValue('');
    await user.type(favInput, 'frieren');
    expect(screen.getByText('Sousou no Frieren')).toBeInTheDocument();
    expect(screen.queryByText('Bleach Dublado')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Limpar busca nos favoritos' }));
    expect(favInput).toHaveValue('');
    expect(screen.getByText('Bleach Dublado')).toBeInTheDocument();
    await user.type(favInput, 'frieren');
    expect(screen.getByText('Sousou no Frieren')).toBeInTheDocument();
    expect(screen.queryByText('Bleach Dublado')).not.toBeInTheDocument();

    // 3. Histórico tab
    await user.click(screen.getByRole('tab', { name: /Histórico/i }));
    const historyInput = screen.getByPlaceholderText('Filtrar no histórico...');
    await user.type(historyInput, 'one piece');
    expect(screen.getByText(/One Piece — Episódio 1000/)).toBeInTheDocument();
    expect(screen.queryByText(/Sousou no Frieren — Episódio 1/)).not.toBeInTheDocument();

    // 4. Downloads tab (auto-expands matching anime group to reveal matched episode)
    await user.click(screen.getByRole('tab', { name: /Downloads/i }));
    const dlInput = screen.getByPlaceholderText('Filtrar nos downloads...');
    await user.type(dlInput, 'magia');
    expect(screen.getByRole('heading', { name: 'Sousou no Frieren' })).toBeInTheDocument();
    expect(screen.getByText(/Não Precisava Ser Magia/)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Dandadan' })).not.toBeInTheDocument();
  });
  it('renders sort criterion + ascending/descending toggle on all 4 Listas tabs and reorders items live', async () => {
    const user = userEvent.setup();
    const { container } = render(<LibraryHarness />);

    // 1. Pendentes has both criterion & direction toggles
    expect(container.querySelector('[data-library-sort-toggle="pending"]')).not.toBeNull();
    expect(container.querySelector('[data-library-sort-direction="pending"]')).toHaveTextContent(
      'Decrescente'
    );

    // 2. Favoritos: default order [Sousou no Frieren, Bleach Dublado]; toggle to Ordem A–Z -> [Bleach Dublado, Sousou no Frieren], then Z–A -> reversed
    await user.click(screen.getByRole('tab', { name: /Favoritos/i }));
    const favSortBtn = container.querySelector('[data-library-sort-toggle="favorites"]') as HTMLButtonElement;
    const favDirBtn = container.querySelector('[data-library-sort-direction="favorites"]') as HTMLButtonElement;
    expect(favSortBtn).toHaveTextContent('Atividade recente');
    expect(favDirBtn).toHaveTextContent('Decrescente');

    await user.click(favSortBtn);
    expect(favSortBtn).toHaveTextContent('Ordem A–Z');
    expect(favDirBtn).toHaveTextContent('Crescente');
    const favTextsAsc = Array.from(container.querySelectorAll('section[aria-label="Favoritos"] .grid > div')).map(
      (el) => el.textContent
    );
    expect(favTextsAsc).toEqual(['Bleach Dublado', 'Sousou no Frieren']);

    await user.click(favDirBtn);
    expect(favSortBtn).toHaveTextContent('Ordem Z–A');
    expect(favDirBtn).toHaveTextContent('Decrescente');
    const favTextsDesc = Array.from(container.querySelectorAll('section[aria-label="Favoritos"] .grid > div')).map(
      (el) => el.textContent
    );
    expect(favTextsDesc).toEqual(['Sousou no Frieren', 'Bleach Dublado']);

    // 3. Histórico: toggle direction on Atividade recente (Decrescente -> Crescente reverses order)
    await user.click(screen.getByRole('tab', { name: /Histórico/i }));
    const histDirBtn = container.querySelector('[data-library-sort-direction="history"]') as HTMLButtonElement;
    await user.click(histDirBtn);
    expect(histDirBtn).toHaveTextContent('Crescente');
    const histTextsAsc = Array.from(container.querySelectorAll('section[aria-label="Histórico"] .grid > div')).map(
      (el) => el.textContent
    );
    expect(histTextsAsc[0]).toContain('One Piece');
    expect(histTextsAsc[1]).toContain('Sousou no Frieren');

    // 4. Downloads: default newest first [Dandadan (2000), Sousou no Frieren (1000)]; toggle direction -> [Sousou no Frieren, Dandadan]
    await user.click(screen.getByRole('tab', { name: /Downloads/i }));
    const dlDirBtn = container.querySelector('[data-library-sort-direction="downloads"]') as HTMLButtonElement;
    await user.click(dlDirBtn);
    expect(dlDirBtn).toHaveTextContent('Crescente');
    const dlHeadings = Array.from(
      container.querySelectorAll('[data-download-anime-group] h2')
    ).map((el) => el.textContent);
    expect(dlHeadings).toEqual(['Sousou no Frieren', 'Dandadan']);
  });

  it('renders all unwatched favorites uniformly under Não assistidos without any Novos or alert-polling UI', async () => {
    const overgearedFav: CatalogMediaItem = {
      id: 'fav-overgeared',
      title: 'Overgeared',
      url: 'https://topanimes.net/animes/overgeared-dublado/',
      kind: 'anime',
      poster: '',
      audioType: 'DUB',
      episodesCount: 10,
      anilistStatus: 'RELEASING',
    };
    const frierenFav: CatalogMediaItem = {
      id: 'fav-frieren',
      title: 'Sousou no Frieren',
      url: 'https://topanimes.net/animes/sousou-no-frieren/',
      kind: 'anime',
      poster: '',
      audioType: 'LEG',
    };
    const baselines = {
      'https://topanimes.net/animes/overgeared-dublado/': {
        lastEpisodeUrl: 'https://topanimes.net/episodio/overgeared-dublado-episodio-10/',
        lastSeasonNumber: 1,
        lastEpisodeNumber: 10,
        lastEpisodeLabel: 'Episódio 10',
        totalEpisodesCount: 10,
        updatedAt: '2026-12-02T12:55:00Z',
      },
    };
    const releases: CatalogMediaItem[] = [
      {
        id: 'rel-overgeared-10',
        title: 'Overgeared Dublado',
        episodeLabel: 'Episódio 10',
        url: 'https://topanimes.net/episodio/overgeared-dublado-episodio-10/',
        kind: 'episode',
        poster: '',
        audioType: 'DUB',
      },
    ];
    const progressMap = {
      'topanimes.net/episodio/overgeared-dublado-episodio-2': {
        url: 'https://topanimes.net/episodio/overgeared-dublado-episodio-2/',
        seriesUrl: overgearedFav.url,
        seriesTitle: overgearedFav.title,
        seasonNumber: 1,
        episodeNumber: 2,
        positionSec: 1440,
        durationSec: 1440,
        completed: true,
        updatedAt: '2026-12-02T12:56:00Z',
      },
      'topanimes.net/episodio/overgeared-dublado-episodio-3': {
        url: 'https://topanimes.net/episodio/overgeared-dublado-episodio-3/',
        seriesUrl: overgearedFav.url,
        seriesTitle: overgearedFav.title,
        seasonNumber: 1,
        episodeNumber: 3,
        positionSec: 1440,
        durationSec: 1440,
        completed: true,
        updatedAt: '2026-12-02T12:56:10Z',
      },
    };
    const genuineAlert: FavoriteAlertEntry = {
      id: 'alert-frieren-12',
      animeTitle: 'Sousou no Frieren',
      animeUrl: 'https://topanimes.net/animes/sousou-no-frieren/',
      episodeTitle: 'Sousou no Frieren — Episódio 12',
      episodeUrl: 'https://topanimes.net/episodio/sousou-no-frieren-episodio-12/',
      episodeLabel: 'Episódio 12',
      poster: '',
      detectedAt: '2026-12-02T12:55:00Z',
      read: false,
      audioType: 'LEG',
    };

    const user = userEvent.setup();
    const { container } = render(
      <LibraryListsView
        activeTab="pending"
        onChangeTab={vi.fn()}
        alerts={[genuineAlert]}
        favorites={[overgearedFav, frierenFav]}
        baselines={baselines}
        releases={releases}
        history={[]}
        progressMap={progressMap}
        offlineDownloads={[]}
        onOpenItem={vi.fn()}
        onOpenDownloadSettings={vi.fn()}
        onOpenSeedingSettings={vi.fn()}
        onClearHistory={vi.fn()}
        onRemoveHistoryEntry={vi.fn()}
        onOpenOfflineEpisode={vi.fn()}
        onCancelOfflineDownload={vi.fn()}
        onDeleteOfflineDownload={vi.fn()}
        onDeleteOfflineDownloadsBatch={vi.fn()}
        onClearOfflineQueue={vi.fn()}
        onDeleteAllOfflineDownloads={vi.fn()}
        onSelectSection={vi.fn()}
        renderFavoriteCard={(fav) => <div key={fav.id}>{fav.title}</div>}
        renderHistoryCard={(entry) => <div key={entry.url}>{entry.title}</div>}
      />
    );

    // No Novos filter, no Verificar agora button, no Última verificação text, no new_episode cards
    expect(container.querySelector('[data-pending-filter="new_episode"]')).toBeNull();
    expect(container.querySelector('[data-pending-item="new_episode"]')).toBeNull();
    expect(screen.queryByText(/Verificar agora|Verificando/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Última verificação/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Novo episódio/i)).not.toBeInTheDocument();
    expect(screen.getByText('2 itens pendentes')).toBeInTheDocument();

    const unwatchedFilterBtn = container.querySelector(
      '[data-pending-filter="unwatched"]'
    ) as HTMLButtonElement;
    expect(unwatchedFilterBtn).not.toBeNull();
    expect(unwatchedFilterBtn).toHaveTextContent('Não assistidos2');
    await user.click(unwatchedFilterBtn);

    const unwatchedCards = Array.from(container.querySelectorAll('[data-pending-item="unwatched"]'));
    expect(unwatchedCards).toHaveLength(2);

    const overgearedCard = unwatchedCards.find((el) => el.textContent?.includes('Overgeared'));
    expect(overgearedCard).not.toBeUndefined();
    expect(overgearedCard?.textContent).toContain('Favorito · Episódios restantes');
    expect(overgearedCard?.textContent).toContain('2 assistidos · 8 episódios restantes');

    const frierenCard = unwatchedCards.find((el) => el.textContent?.includes('Sousou no Frieren'));
    expect(frierenCard).not.toBeUndefined();
    expect(frierenCard?.textContent).toContain('Favorito · Não assistido');
    expect(frierenCard?.textContent).toContain('12 episódios não assistidos');
  });

  it('displays audio badges, rich technical metadata, group audio summary, and audio search in Downloads tab', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <LibraryListsView
        activeTab="downloads"
        onChangeTab={vi.fn()}
        alerts={[]}
        favorites={[]}
        baselines={{}}
        releases={[]}
        history={[]}
        progressMap={{}}
        offlineDownloads={[
          {
            id: 'dl-dub-1',
            episodeUrl: 'anisync://episode/tvdb/101/s1/e1',
            canonicalUrl: 'anisync://episode/tvdb/101/s1/e1',
            title: 'Episódio 1',
            seriesTitle: 'Solo Leveling',
            seriesUrl: 'anisync://anime/tvdb/101',
            episodeLabel: 'T1 · EP 1',
            seasonNumber: 1,
            episodeNumber: 1,
            status: 'completed',
            progress: 100,
            downloadedBytes: Math.round(183.4 * 1024 * 1024),
            totalBytes: Math.round(183.4 * 1024 * 1024),
            sizeBytes: Math.round(183.4 * 1024 * 1024),
            format: 'mp4',
            qualityLabel: '1080p (Full HD)',
            serverLabel: 'TopAnimes [DUB] · KojimaCDN',
            audioType: 'DUB',
            sourceName: 'TopAnimes',
            sourceId: 'topanimes',
            storageKind: 'native',
            subtitles: [],
            savedAt: Date.now(),
          },
          {
            id: 'dl-leg-2',
            episodeUrl: 'anisync://episode/tvdb/101/s1/e2',
            canonicalUrl: 'anisync://episode/tvdb/101/s1/e2',
            title: 'Episódio 2',
            seriesTitle: 'Solo Leveling',
            seriesUrl: 'anisync://anime/tvdb/101',
            episodeLabel: 'T1 · EP 2',
            seasonNumber: 1,
            episodeNumber: 2,
            status: 'completed',
            progress: 100,
            downloadedBytes: Math.round(150 * 1024 * 1024),
            totalBytes: Math.round(150 * 1024 * 1024),
            sizeBytes: Math.round(150 * 1024 * 1024),
            format: 'hls',
            qualityLabel: '720p',
            serverLabel: 'Hinata Soul [LEG] · Full HD',
            audioType: 'LEG',
            sourceName: 'Hinata Soul',
            sourceId: 'hinatasoul',
            storageKind: 'native',
            subtitles: [{ label: 'Português (BR)', url: 'http://127.0.0.1/s.vtt', isDefault: true }],
            savedAt: Date.now(),
          },
        ]}
        onOpenItem={vi.fn()}
        onOpenDownloadSettings={vi.fn()}
        onOpenSeedingSettings={vi.fn()}
        onClearHistory={vi.fn()}
        onRemoveHistoryEntry={vi.fn()}
        onOpenOfflineEpisode={vi.fn()}
        onCancelOfflineDownload={vi.fn()}
        onDeleteOfflineDownload={vi.fn()}
        onDeleteOfflineDownloadsBatch={vi.fn()}
        onClearOfflineQueue={vi.fn()}
        onDeleteAllOfflineDownloads={vi.fn()}
        onSelectSection={vi.fn()}
        renderFavoriteCard={(fav) => <div key={fav.id}>{fav.title}</div>}
        renderHistoryCard={(entry) => <div key={entry.url}>{entry.title}</div>}
      />
    );

    const groupToggle = container.querySelector('[data-download-anime-toggle]') as HTMLButtonElement;
    expect(groupToggle).not.toBeNull();
    expect(groupToggle.textContent).toContain('Dublado e Legendado');

    await user.click(groupToggle);

    const dubRow = container.querySelector('[data-download-episode-row="dl-dub-1"]');
    expect(dubRow?.querySelector('[data-download-audio-badge="DUB"]')?.textContent).toContain('Dublado');
    expect(dubRow?.textContent).toContain('TopAnimes · KojimaCDN');
    expect(dubRow?.textContent).toContain('MP4');

    const legRow = container.querySelector('[data-download-episode-row="dl-leg-2"]');
    expect(legRow?.querySelector('[data-download-audio-badge="LEG"]')?.textContent).toContain('Legendado');
    expect(legRow?.textContent).toContain('Legenda PT-BR');

    const filterInput = container.querySelector('[data-library-filter="downloads"]') as HTMLInputElement;
    await user.type(filterInput, 'dublado');
    expect(container.querySelector('[data-download-episode-row="dl-dub-1"]')).not.toBeNull();
    expect(container.querySelector('[data-download-episode-row="dl-leg-2"]')).toBeNull();
  });

  it('separates what is downloading, with its total speed, from the saved episodes', () => {
    const base = {
      episodeUrl: 'anisync://episode/tvdb/101/s1/e1',
      canonicalUrl: 'anisync://episode/tvdb/101/s1/e1',
      title: 'Episódio 1',
      seriesTitle: 'Solo Leveling',
      episodeLabel: 'EP 1',
      seasonNumber: 1,
      episodeNumber: 1,
      progress: 100,
      downloadedBytes: 1024,
      totalBytes: 4096,
      sizeBytes: 1024,
      format: 'mp4' as const,
      storageKind: 'native' as const,
      subtitles: [],
      savedAt: 1,
    };
    const saved = { ...base, id: 'salvo', status: 'completed' as const };
    const going = (id: string, speedBytesPerSec: number) => ({ ...base, id, status: 'downloading' as const, progress: 25, speedBytesPerSec });
    const list = (offlineDownloads: OfflineDownloadRecord[]) => (
      <LibraryListsView
        activeTab="downloads"
        onChangeTab={vi.fn()}
        alerts={[]}
        favorites={[]}
        history={[]}
        offlineDownloads={offlineDownloads}
        onOpenItem={vi.fn()}
        onOpenDownloadSettings={vi.fn()}
        onOpenSeedingSettings={vi.fn()}
        onClearHistory={vi.fn()}
        onRemoveHistoryEntry={vi.fn()}
        onOpenOfflineEpisode={vi.fn()}
        onCancelOfflineDownload={vi.fn()}
        onDeleteOfflineDownload={vi.fn()}
        onDeleteOfflineDownloadsBatch={vi.fn()}
        onClearOfflineQueue={vi.fn()}
        onDeleteAllOfflineDownloads={vi.fn()}
        onSelectSection={vi.fn()}
        renderFavoriteCard={(fav) => <div key={fav.id}>{fav.title}</div>}
        renderHistoryCard={(entry) => <div key={entry.url}>{entry.title}</div>}
      />
    );

    const { rerender } = render(list([saved, going('a', 1024 * 1024), going('b', 512 * 1024)]));
    expect(screen.getByRole('region', { name: /^Em andamento/ })).toHaveTextContent('Baixando a 1,50 MB/s');
    expect(screen.getByRole('heading', { name: 'Episódios salvos' })).toBeInTheDocument();

    rerender(list([saved]));
    expect(screen.queryByRole('region', { name: /^Em andamento/ })).toBeNull();
    // Alone, the list needs no title
    expect(screen.queryByRole('heading', { name: 'Episódios salvos' })).toBeNull();
  });

  it('keeps the "Apagar anime inteiro" button the same size and place when it asks for confirmation', async () => {
    const user = userEvent.setup();
    const onDeleteOfflineDownloadsBatch = vi.fn();
    const episode = (n: number) => ({
      id: `dl-ep-${n}`,
      episodeUrl: `anisync://episode/tvdb/101/s1/e${n}`,
      canonicalUrl: `anisync://episode/tvdb/101/s1/e${n}`,
      title: `Episódio ${n}`,
      seriesTitle: 'Solo Leveling',
      seriesUrl: 'anisync://anime/tvdb/101',
      episodeLabel: `T1 · EP ${n}`,
      seasonNumber: 1,
      episodeNumber: n,
      status: 'completed' as const,
      progress: 100,
      downloadedBytes: 1024,
      totalBytes: 1024,
      sizeBytes: 1024,
      format: 'mp4' as const,
      storageKind: 'native' as const,
      subtitles: [],
      savedAt: Date.now(),
    });
    const { container } = render(
      <LibraryListsView
        activeTab="downloads"
        onChangeTab={vi.fn()}
        alerts={[]}
        favorites={[]}
        history={[]}
        offlineDownloads={[episode(1), episode(2)]}
        onOpenItem={vi.fn()}
        onOpenDownloadSettings={vi.fn()}
        onOpenSeedingSettings={vi.fn()}
        onClearHistory={vi.fn()}
        onRemoveHistoryEntry={vi.fn()}
        onOpenOfflineEpisode={vi.fn()}
        onCancelOfflineDownload={vi.fn()}
        onDeleteOfflineDownload={vi.fn()}
        onDeleteOfflineDownloadsBatch={onDeleteOfflineDownloadsBatch}
        onClearOfflineQueue={vi.fn()}
        onDeleteAllOfflineDownloads={vi.fn()}
        onSelectSection={vi.fn()}
        renderFavoriteCard={(fav) => <div key={fav.id}>{fav.title}</div>}
        renderHistoryCard={(entry) => <div key={entry.url}>{entry.title}</div>}
      />
    );

    await user.click(container.querySelector('[data-download-anime-toggle]') as HTMLButtonElement);
    const deleteBtn = container.querySelector('[data-delete-anime-downloads]') as HTMLButtonElement;
    const labels = () =>
      Array.from(deleteBtn.querySelectorAll('[data-stable-confirm-label] > span')).map((el) => ({
        text: el.textContent,
        hidden: el.classList.contains('invisible'),
      }));

    // Os dois textos estão sempre no botão (a largura é a do maior); só troca o que aparece
    expect(labels()).toEqual([
      { text: 'Apagar anime inteiro', hidden: false },
      { text: 'Confirmar exclusão (2)?', hidden: true },
    ]);
    expect(deleteBtn).toHaveAccessibleName('Apagar anime inteiro');

    await user.click(deleteBtn);
    expect(labels()).toEqual([
      { text: 'Apagar anime inteiro', hidden: true },
      { text: 'Confirmar exclusão (2)?', hidden: false },
    ]);
    expect(deleteBtn).toHaveAccessibleName('Confirmar exclusão (2)?');
    expect(onDeleteOfflineDownloadsBatch).not.toHaveBeenCalled();

    await user.click(deleteBtn);
    expect(onDeleteOfflineDownloadsBatch).toHaveBeenCalledWith(
      ['dl-ep-1', 'dl-ep-2'],
      'Todos os downloads de Solo Leveling'
    );
  });

  it('reconciles real storage when opening Downloads tab, displays orphan files with real size, allows watching playable orphans and deleting all orphans', async () => {
    const user = userEvent.setup();
    const onRefreshOfflineDownloads = vi.fn().mockResolvedValue(undefined);
    const onOpenOfflineEpisode = vi.fn();
    const onDeleteOfflineDownload = vi.fn();

    const playableOrphan: OfflineDownloadRecord = {
      id: 'dl_orphan_video',
      episodeUrl: 'anisync://offline-orphan/dl_orphan_video',
      canonicalUrl: 'anisync://offline-orphan/dl_orphan_video',
      title: 'dl_orphan_video',
      seriesTitle: '',
      status: 'completed',
      progress: 100,
      downloadedBytes: Math.round(145 * 1024 * 1024),
      totalBytes: Math.round(145 * 1024 * 1024),
      sizeBytes: Math.round(145 * 1024 * 1024),
      format: 'mp4',
      mediaFile: 'video.mp4',
      storageKind: 'native',
      playbackUrl: 'http://127.0.0.1:45555/offline/dl_orphan_video/video.mp4',
      subtitles: [],
      savedAt: Date.now(),
      isOrphan: true,
      orphanReason: 'missing-meta',
      playable: true,
    };

    const brokenOrphan: OfflineDownloadRecord = {
      id: 'leftover_chunk.tmp',
      episodeUrl: 'anisync://offline-orphan/leftover_chunk.tmp',
      canonicalUrl: 'anisync://offline-orphan/leftover_chunk.tmp',
      title: 'leftover_chunk.tmp',
      seriesTitle: '',
      status: 'completed',
      progress: 100,
      downloadedBytes: Math.round(55 * 1024 * 1024),
      totalBytes: Math.round(55 * 1024 * 1024),
      sizeBytes: Math.round(55 * 1024 * 1024),
      format: 'unknown',
      storageKind: 'native',
      subtitles: [],
      savedAt: Date.now() - 1000,
      isOrphan: true,
      orphanReason: 'unindexed-file',
      playable: false,
    };

    const { container } = render(
      <LibraryListsView
        activeTab="downloads"
        onChangeTab={vi.fn()}
        favorites={[]}
        history={[]}
        alerts={[]}
        offlineDownloads={[playableOrphan, brokenOrphan]}
        onRefreshOfflineDownloads={onRefreshOfflineDownloads}
        onOpenItem={vi.fn()}
        onOpenDownloadSettings={vi.fn()}
        onOpenSeedingSettings={vi.fn()}
        onClearHistory={vi.fn()}
        onRemoveHistoryEntry={vi.fn()}
        onOpenOfflineEpisode={onOpenOfflineEpisode}
        onCancelOfflineDownload={vi.fn()}
        onDeleteOfflineDownload={onDeleteOfflineDownload}
        onDeleteOfflineDownloadsBatch={vi.fn()}
        onClearOfflineQueue={vi.fn()}
        onDeleteAllOfflineDownloads={vi.fn()}
        onSelectSection={vi.fn()}
        renderFavoriteCard={(fav) => <div key={fav.id}>{fav.title}</div>}
        renderHistoryCard={(entry) => <div key={entry.url}>{entry.title}</div>}
      />
    );

    // Entering Downloads tab triggers automatic storage reconciliation
    expect(onRefreshOfflineDownloads).toHaveBeenCalledTimes(1);

    // Empty state must NOT show when orphan files exist on disk
    expect(screen.queryByText(/Nenhum episódio baixado ainda/i)).not.toBeInTheDocument();

    // Storage summary card shows real disk usage (145 + 55 = 200 MB) and "Apagar todos"
    const storageCard = container.querySelector('[data-downloads-storage-card="true"]');
    expect(storageCard?.textContent).toContain('200,0 MB');
    expect(container.querySelector('[data-downloads-delete-all="true"]')).not.toBeNull();

    // Dedicated orphan section renders both items with real sizes
    const orphanSection = container.querySelector('[data-orphan-downloads-section="true"]');
    expect(orphanSection).not.toBeNull();

    const playableRow = container.querySelector('[data-orphan-download-row="dl_orphan_video"]');
    expect(playableRow?.textContent).toContain('dl_orphan_video');
    expect(playableRow?.textContent).toContain('145,0 MB');

    const playBtn = playableRow?.querySelector('button[aria-label*="Assistir"]') as HTMLButtonElement | null;
    expect(playBtn).not.toBeNull();
    await user.click(playBtn!);
    expect(onOpenOfflineEpisode).toHaveBeenCalledWith(playableOrphan);

    const brokenRow = container.querySelector('[data-orphan-download-row="leftover_chunk.tmp"]');
    expect(brokenRow?.textContent).toContain('leftover_chunk.tmp');
    expect(brokenRow?.textContent).toContain('55,0 MB');
    // Non-playable orphan must NOT show Assistir, only Excluir
    expect(brokenRow?.querySelector('button[aria-label*="Assistir"]')).toBeNull();

    const deleteBrokenBtn = brokenRow?.querySelector('button[aria-label*="Excluir"]') as HTMLButtonElement | null;
    expect(deleteBrokenBtn).not.toBeNull();
    await user.click(deleteBrokenBtn!);
    expect(onDeleteOfflineDownload).toHaveBeenCalledWith('leftover_chunk.tmp');

    // Manual storage verification button triggers reconciliation again
    const refreshBtn = container.querySelector('[data-downloads-refresh-storage="true"]') as HTMLButtonElement | null;
    expect(refreshBtn).not.toBeNull();
    await user.click(refreshBtn!);
    expect(onRefreshOfflineDownloads).toHaveBeenCalledTimes(2);
  });
});

describe("LiveChartCalendar: each day's notices from LiveChart", () => {
  const at = (year: number, month: number, day: number, hour: number, minute: number) =>
    Math.floor(new Date(year, month, day, hour, minute, 0).getTime() / 1000);
  const card = (id: number, title: string, airingAt: number): CatalogMediaItem => ({
    id: `lc-${id}`,
    title,
    url: `anisync://anime/livechart/${id}`,
    kind: 'anime',
    poster: '',
    audioType: 'LEG',
    episodeLabel: 'EP 4',
    airingAt,
    catalogSource: 'livechart',
    scheduleMeta: {
      livechartId: id,
      releaseLabel: 'Sub - Crunchyroll',
      hasDub: false,
      hasSub: true,
      isJapaneseBroadcast: false,
      serviceName: 'Crunchyroll',
    },
  });
  const notice = (livechartId: number, title: string, overrides: Partial<CalendarDayNotice> = {}): CalendarDayNotice => ({
    livechartId,
    title,
    url: `anisync://anime/livechart/${livechartId}`,
    message: 'Sem episódio',
    originalMessage: 'No episode',
    translationSource: 'deepl',
    sentiment: 'negative',
    hasDub: false,
    hasSub: true,
    isJapaneseBroadcast: false,
    ...overrides,
  });
  const RAYEARTH = notice(12737, 'Magic Knight Rayearth (2026)', {
    romanizedTitle: 'Mahou Kishi Rayearth (2026)',
    message: 'Sem episódio nas próximas 2 semanas',
    episodeLabel: 'EP 11',
    timestampSec: at(2026, 11, 23, 12, 15),
    episodeAiringAt: at(2027, 0, 6, 12, 15),
  });
  const week = (wednesday: Partial<CalendarDaySection>): CalendarDaySection[] => [
    {
      id: 'hoje',
      label: 'Hoje',
      dateIso: '2026-12-22',
      dateLabel: '22 dez',
      isToday: true,
      items: [card(1, 'Frieren', at(2026, 11, 22, 11, 0))],
    },
    {
      id: '2026-12-23',
      label: 'Quarta',
      dateIso: '2026-12-23',
      dateLabel: '23 dez',
      isToday: false,
      items: [card(2, 'Dandadan', at(2026, 11, 23, 13, 0))],
      ...wednesday,
    },
  ];
  const show = (days: CalendarDaySection[], selectedDayId: string) => {
    const onOpenItem = vi.fn();
    const view = render(
      <LiveChartCalendar
        days={days}
        selectedDayId={selectedDayId}
        scheduleMode="streams"
        loading={false}
        favorites={[]}
        onSelectDay={vi.fn()}
        onChangeScheduleMode={vi.fn()}
        onRefresh={vi.fn()}
        onOpenItem={onOpenItem}
        onToggleFavorite={vi.fn()}
      />
    );
    return { ...view, onOpenItem };
  };
  const noticesOf = (container: HTMLElement) => container.querySelector('[data-calendar-day-notices="2026-12-23"]');

  it('shows them under the day, with the episode that waits and its new date, and opens the anime', async () => {
    const user = userEvent.setup();
    const { container, onOpenItem } = show(week({ notices: [RAYEARTH] }), 'all');

    const block = noticesOf(container);
    expect(block).toHaveTextContent('Magic Knight Rayearth (2026)');
    expect(block).toHaveTextContent('EP 11');
    expect(block).toHaveTextContent('12:15: Sem episódio nas próximas 2 semanas');
    expect(block).toHaveTextContent('Nova data: 06 jan, 12:15');
    expect(block).toHaveTextContent('LiveChart · Traduzido via DeepL');
    expect(container.querySelectorAll('[data-calendar-day-notices]')).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: /Magic Knight Rayearth/ }));
    expect(onOpenItem).toHaveBeenCalledWith(
      RAYEARTH.url,
      'anime',
      expect.objectContaining({ title: 'Magic Knight Rayearth (2026)', externalIds: { livechartId: 12737 } })
    );
  });

  it('tells in the choice of day which days have notices', () => {
    show(week({ notices: [RAYEARTH, notice(3, 'KERORO☆')] }), 'hoje');
    expect(screen.getByRole('tab', { name: /Quarta.*2 avisos/ })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /Hoje.*aviso/ })).toBeNull();
    expect(screen.getByRole('option', { name: 'Quarta · 23 dez (1 anime · 2 avisos)' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Hoje · 22 dez (1 anime)' })).toBeInTheDocument();
  });

  it('shows a day that only has notices', () => {
    const { container } = show(week({ items: [], notices: [RAYEARTH] }), '2026-12-23');
    expect(noticesOf(container)).toHaveTextContent('Magic Knight Rayearth (2026)');
    expect(screen.queryByText(/Nenhum anime encontrado/)).toBeNull();
  });

  it('filters them like the cards: by either title, by audio, and by service, which they do not have', async () => {
    const user = userEvent.setup();
    const dubbed = notice(4, 'Sakamoto Days', { hasDub: true, hasSub: false });
    const days = week({ notices: [RAYEARTH, dubbed] });
    days[1].items[0].scheduleMeta!.hasDub = true;
    days[0].items[0].scheduleMeta!.serviceName = 'Netflix';
    const { container } = show(days, '2026-12-23');

    const search = screen.getByRole('textbox', { name: 'Filtrar animes no calendário' });
    await user.type(search, 'mahou kishi');
    expect(noticesOf(container)).toHaveTextContent('Magic Knight Rayearth (2026)');
    expect(noticesOf(container)).not.toHaveTextContent('Sakamoto Days');
    await user.clear(search);

    await user.click(screen.getByRole('button', { name: /Com Dub/ }));
    expect(noticesOf(container)).toHaveTextContent('Sakamoto Days');
    expect(noticesOf(container)).not.toHaveTextContent('Magic Knight Rayearth');
    await user.click(screen.getByRole('button', { name: /^Todos/ }));

    await user.click(screen.getByRole('button', { name: /^Crunchyroll/ }));
    expect(noticesOf(container)).toBeNull();
  });

  it('folds a long list', async () => {
    const user = userEvent.setup();
    const many = Array.from({ length: 5 }, (_, idx) => notice(100 + idx, `Anime ${idx + 1}`));
    const { container } = show(week({ notices: many }), '2026-12-23');
    const shown = () => noticesOf(container)!.querySelectorAll('[data-calendar-day-notice]').length;
    expect(shown()).toBe(3);
    await user.click(screen.getByRole('button', { name: 'Ver mais 2 avisos' }));
    expect(shown()).toBe(5);
    await user.click(screen.getByRole('button', { name: 'Mostrar menos avisos' }));
    expect(shown()).toBe(3);
  });
});

describe('LiveChartCalendar schedule mode vs local audio filter clarity', () => {
  const sampleDays: CalendarDaySection[] = [
    {
      id: 'hoje',
      label: 'Hoje',
      dateIso: '2026-12-01',
      dateLabel: '1 dez',
      isToday: true,
      items: [
        {
          id: 'lc-1',
          title: 'Frieren',
          url: 'anisync://anime/livechart/1',
          kind: 'anime',
          poster: '',
          audioType: 'DUB',
          episodeLabel: 'EP 10',
          airingAt: Math.floor(Date.now() / 1000) + 3600,
          catalogSource: 'livechart',
          scheduleMeta: {
            livechartId: 1,
            releaseLabel: 'Dub, Sub - Crunchyroll',
            hasDub: true,
            hasSub: true,
            isJapaneseBroadcast: false,
            serviceName: 'Crunchyroll',
          },
        },
        {
          id: 'lc-2',
          title: 'Anime JP Only',
          url: 'anisync://anime/livechart/2',
          kind: 'anime',
          poster: '',
          audioType: null,
          episodeLabel: 'EP 4',
          airingAt: Math.floor(Date.now() / 1000) + 7200,
          catalogSource: 'livechart',
          scheduleMeta: {
            livechartId: 2,
            releaseLabel: 'TV (JP)',
            hasDub: false,
            hasSub: false,
            isJapaneseBroadcast: true,
            serviceName: 'TV (JP)',
          },
        },
      ],
    },
  ];

  it('clearly distinguishes Horário exibido (schedule mode) from Filtrar lista (local audio filter with live counts)', async () => {
    const user = userEvent.setup();
    function CalendarHarness() {
      const [mode, setMode] = useState<LiveChartScheduleMode>('streams');
      return (
        <LiveChartCalendar
          days={sampleDays}
          selectedDayId="hoje"
          scheduleMode={mode}
          loading={false}
          favorites={[]}
          onSelectDay={vi.fn()}
          onChangeScheduleMode={setMode}
          onRefresh={vi.fn()}
          onOpenItem={vi.fn()}
          onToggleFavorite={vi.fn()}
        />
      );
    }

    render(<CalendarHarness />);

    // Top group clearly labeled "Horário exibido:" with dynamic hint
    expect(screen.getByText('Horário exibido:')).toBeInTheDocument();
    expect(
      screen.getByText(/Mostra o horário nos streamings oficiais/i)
    ).toBeInTheDocument();

    // Switching schedule mode updates dynamic hint text clearly
    await user.click(screen.getByRole('button', { name: 'Japão (TV)' }));
    expect(
      screen.getByText(/exibição original na TV japonesa/i)
    ).toBeInTheDocument();

    // Bottom filter group clearly labeled "Filtrar lista:" with live counts
    expect(screen.getByText('Filtrar lista:')).toBeInTheDocument();
    const dubFilterBtn = screen.getByRole('button', { name: /Com Dub\s*\(1\)/i });
    const jpFilterBtn = screen.getByRole('button', { name: /Só TV \(JP\)\s*\(1\)/i });

    await user.click(dubFilterBtn);
    expect(screen.getByRole('heading', { name: 'Frieren' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Anime JP Only' })).not.toBeInTheDocument();

    await user.click(jpFilterBtn);
    expect(screen.getByRole('heading', { name: 'Anime JP Only' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Frieren' })).not.toBeInTheDocument();
  });

  it('shows the subtitled marker in Portuguese ("LEG") on the calendar cards, next to "DUB"', () => {
    const { container } = render(
      <LiveChartCalendar
        days={sampleDays}
        selectedDayId="hoje"
        scheduleMode="streams"
        loading={false}
        favorites={[]}
        onSelectDay={vi.fn()}
        onChangeScheduleMode={vi.fn()}
        onRefresh={vi.fn()}
        onOpenItem={vi.fn()}
        onToggleFavorite={vi.fn()}
      />
    );

    const tags = Array.from(container.querySelectorAll('[data-calendar-audio-tag]')).map(
      (el) => el.textContent?.trim()
    );
    expect(tags).toEqual(['DUB', 'LEG', 'JP']);
    expect(container.textContent).not.toMatch(/\bSUB\b/);
  });

  it('adapts header badge and hides LiveChart-only schedule switcher when calendar comes from AniList', () => {
    const anilistDays: CalendarDaySection[] = [
      {
        id: '2026-12-01',
        label: 'Hoje · Terça',
        dateIso: '2026-12-01',
        dateLabel: '1 dez',
        isToday: true,
        items: [
          {
            id: 'anilist-1',
            title: 'Sousou no Frieren',
            url: 'anisync://anime/anilist/154587',
            kind: 'anime',
            poster: '',
            audioType: 'LEG',
            episodeLabel: 'EP 12',
            airingAt: Math.floor(Date.now() / 1000) + 3600,
            catalogSource: 'anilist',
            scheduleMeta: {
              livechartId: 0,
              releaseLabel: 'EP 12 · Transmissão (JP)',
              hasDub: false,
              hasSub: true,
              isJapaneseBroadcast: true,
              serviceName: 'AniList',
            },
          },
        ],
      },
    ];

    const { container } = render(
      <LiveChartCalendar
        days={anilistDays}
        selectedDayId="2026-12-01"
        scheduleMode="streams"
        loading={false}
        favorites={[]}
        onSelectDay={vi.fn()}
        onChangeScheduleMode={vi.fn()}
        onRefresh={vi.fn()}
        onOpenItem={vi.fn()}
        onToggleFavorite={vi.fn()}
      />
    );

    expect(container.querySelector('[data-calendar-source-badge="true"]')?.textContent).toBe('AniList');
    expect(screen.getByText('Horário original na TV japonesa')).toBeInTheDocument();
    expect(screen.queryByText('Horário exibido:')).not.toBeInTheDocument();
  });

  it('toggles the mobile Filtros drawer and shows a compact active summary when filters are active while collapsed', async () => {
    const user = userEvent.setup();
    render(
      <LiveChartCalendar
        days={sampleDays}
        selectedDayId="hoje"
        scheduleMode="streams"
        loading={false}
        favorites={[]}
        onSelectDay={vi.fn()}
        onChangeScheduleMode={vi.fn()}
        onRefresh={vi.fn()}
        onOpenItem={vi.fn()}
        onToggleFavorite={vi.fn()}
      />
    );

    const toggleBtn = document.querySelector(
      '[data-calendar-mobile-filters-toggle="true"]'
    ) as HTMLButtonElement;
    expect(toggleBtn).toBeTruthy();
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('false');

    await user.click(toggleBtn);
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('true');

    await user.click(screen.getByRole('button', { name: /Com Dub\s*\(1\)/i }));
    await user.click(toggleBtn);
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('false');
    expect(toggleBtn.textContent).toMatch(/1/);

    const summary = document.querySelector('[data-calendar-mobile-active-summary="true"]');
    expect(summary).toBeTruthy();
    expect(summary?.textContent).toMatch(/Com Dub/);
  });

  it('renders a mobile day dropdown synced with selectedDayId and calls onSelectDay when changed', async () => {
    const user = userEvent.setup();
    const onSelectDay = vi.fn();
    render(
      <LiveChartCalendar
        days={sampleDays}
        selectedDayId="hoje"
        scheduleMode="streams"
        loading={false}
        favorites={[]}
        onSelectDay={onSelectDay}
        onChangeScheduleMode={vi.fn()}
        onRefresh={vi.fn()}
        onOpenItem={vi.fn()}
        onToggleFavorite={vi.fn()}
      />
    );

    const daySelect = screen.getByRole('combobox', {
      name: /Selecionar dia da semana/i,
    });
    expect(daySelect).toHaveValue('hoje');

    await user.selectOptions(daySelect, 'all');
    expect(onSelectDay).toHaveBeenCalledWith('all');
  });

  it('lets the user pick the dub language DUB follows, with PT-BR selected by default', async () => {
    const user = userEvent.setup();
    const onChangeDubLanguage = vi.fn();
    render(
      <LiveChartCalendar
        days={sampleDays}
        selectedDayId="hoje"
        scheduleMode="streams"
        loading={false}
        favorites={[]}
        onSelectDay={vi.fn()}
        onChangeScheduleMode={vi.fn()}
        onRefresh={vi.fn()}
        onOpenItem={vi.fn()}
        onToggleFavorite={vi.fn()}
        onChangeDubLanguage={onChangeDubLanguage}
      />
    );

    const group = screen.getByRole('group', { name: 'Idioma da dublagem' });
    expect(within(group).getByText('Idioma da dublagem:')).toBeInTheDocument();
    expect(within(group).getAllByRole('button').map((b) => b.textContent)).toEqual([
      'PT-BR',
      'Inglês',
      'Espanhol',
      'Qualquer',
    ]);
    expect(within(group).getByRole('button', { name: 'PT-BR' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(group).getByRole('button', { name: 'Inglês' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: /Com Dub/ })).toHaveAttribute(
      'title',
      'Filtrar apenas animes com dublagem em PT-BR nesta grade (não altera os horários)'
    );

    await user.click(within(group).getByRole('button', { name: 'Inglês' }));
    expect(onChangeDubLanguage).toHaveBeenCalledWith('en');
  });

  it('shows a dub language other than PT-BR in the collapsed mobile Filtros summary', () => {
    render(
      <LiveChartCalendar
        days={sampleDays}
        selectedDayId="hoje"
        scheduleMode="streams"
        loading={false}
        favorites={[]}
        onSelectDay={vi.fn()}
        onChangeScheduleMode={vi.fn()}
        onRefresh={vi.fn()}
        onOpenItem={vi.fn()}
        onToggleFavorite={vi.fn()}
        dubLanguage="en"
        onChangeDubLanguage={vi.fn()}
      />
    );

    const group = screen.getByRole('group', { name: 'Idioma da dublagem' });
    expect(within(group).getByRole('button', { name: 'Inglês' })).toHaveAttribute('aria-pressed', 'true');
    const toggleBtn = document.querySelector('[data-calendar-mobile-filters-toggle="true"]');
    expect(toggleBtn?.textContent).toMatch(/1/);
    const summary = document.querySelector('[data-calendar-mobile-active-summary="true"]');
    expect(summary?.textContent).toMatch(/Dub: Inglês/);
  });

  it('has no Idioma da dublagem on the AniList calendar (no dub data there)', () => {
    const anilistDays: CalendarDaySection[] = [
      {
        id: '2026-12-01',
        label: 'Hoje · Terça',
        dateIso: '2026-12-01',
        dateLabel: '1 dez',
        isToday: true,
        items: [
          {
            id: 'anilist-1',
            title: 'Sousou no Frieren',
            url: 'anisync://anime/anilist/154587',
            kind: 'anime',
            poster: '',
            audioType: 'LEG',
            episodeLabel: 'EP 12',
            airingAt: Math.floor(Date.now() / 1000) + 3600,
            catalogSource: 'anilist',
          },
        ],
      },
    ];
    render(
      <LiveChartCalendar
        days={anilistDays}
        selectedDayId="2026-12-01"
        scheduleMode="streams"
        loading={false}
        favorites={[]}
        onSelectDay={vi.fn()}
        onChangeScheduleMode={vi.fn()}
        onRefresh={vi.fn()}
        onOpenItem={vi.fn()}
        onToggleFavorite={vi.fn()}
        onChangeDubLanguage={vi.fn()}
      />
    );

    expect(screen.queryByRole('group', { name: 'Idioma da dublagem' })).not.toBeInTheDocument();
  });

  describe('slow dub language check', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    const calendar = ({ loading, dubLanguage = 'pt-br' }: { loading: boolean; dubLanguage?: 'pt-br' | 'any' }) => (
      <LiveChartCalendar
        days={sampleDays}
        selectedDayId="hoje"
        scheduleMode="dub"
        loading={loading}
        favorites={[]}
        onSelectDay={vi.fn()}
        onChangeScheduleMode={vi.fn()}
        onRefresh={vi.fn()}
        onOpenItem={vi.fn()}
        onToggleFavorite={vi.fn()}
        dubLanguage={dubLanguage}
        onChangeDubLanguage={vi.fn()}
      />
    );

    it('explains a dub language check that takes more than 3 s, and drops the note when it ends', () => {
      vi.useFakeTimers();
      const { rerender } = render(calendar({ loading: true }));
      act(() => {
        vi.advanceTimersByTime(2900);
      });
      expect(screen.queryByRole('status')).not.toBeInTheDocument();

      act(() => {
        vi.advanceTimersByTime(100);
      });
      expect(screen.getByRole('status')).toHaveTextContent(
        'Conferindo o idioma das dublagens no LiveChart… Na primeira vez da semana isso pode levar cerca de meio minuto.'
      );

      rerender(calendar({ loading: false }));
      expect(screen.queryByRole('status')).not.toBeInTheDocument();
    });

    it('has no such note with "Qualquer", which checks no language', () => {
      vi.useFakeTimers();
      render(calendar({ loading: true, dubLanguage: 'any' }));
      act(() => {
        vi.advanceTimersByTime(10_000);
      });
      expect(screen.queryByRole('status')).not.toBeInTheDocument();
    });
  });
});
