import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AnimeDetailView } from './AnimeDetailView';
import { LibraryListsView } from './LibraryListsView';
import { SettingsModal } from './SettingsModal';
import { DEFAULT_APP_SETTINGS } from '../lib/settings';
import { canonicalEpisodeProgressKey } from '../lib/playbackProgress';
import type { AnimeDetails, AnimeEpisodeLink, WatchHistoryEntry } from '../lib/types';

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({}), { status: 200 }))
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function makeEpisode(overrides: Partial<AnimeEpisodeLink> & { episodeNumber: number }): AnimeEpisodeLink {
  const season = overrides.seasonNumber ?? 1;
  const ep = overrides.episodeNumber;
  return {
    numberLabel: season === 0 ? `ESP ${ep}` : `EP ${ep}`,
    seasonNumber: season,
    title: `Episódio ${ep}`,
    url: `https://topanimes.net/episodio/nia-liston-${season}x${ep}/`,
    availableOnServer: true,
    ...overrides,
  };
}

describe('AnimeDetailView seasons, badges, schedule notices, and episode synopses', () => {
  it('says which episode a schedule notice is about, in the numbers of the page, and its new date', () => {
    const at = (year: number, month: number, day: number) =>
      Math.floor(new Date(year, month, day, 9, 25, 0).getTime() / 1000);
    const page = (episodes: AnimeEpisodeLink[], episodeLabel: string): AnimeDetails => ({
      title: 'Diamond no Ace',
      url: `https://topanimes.net/animes/diamond-no-ace-${episodeLabel.replace(' ', '-')}/`,
      kind: 'anime',
      poster: '',
      backdrop: '',
      audioType: 'LEG',
      synopsis: '',
      genres: [],
      episodes,
      scheduleNotices: [
        {
          message: 'Sem episódio',
          originalMessage: 'No episode',
          timestampSec: at(2026, 11, 29),
          sentiment: 'negative',
          translationSource: 'deepl',
          serviceName: 'TV (JP)',
          episodeLabel,
          episodeAiringAt: at(2027, 0, 5),
        },
      ],
    });
    const show = (anime: AnimeDetails) => {
      const { container, unmount } = render(
        <AnimeDetailView
          anime={anime}
          isFavorite={false}
          watchedUrls={new Set()}
          onToggleFavorite={vi.fn()}
          onToggleEpisodesWatched={vi.fn()}
          onOpenEpisode={vi.fn()}
          onBack={vi.fn()}
        />
      );
      const text = container.querySelector('[data-schedule-notice-item="true"]')?.textContent || '';
      unmount();
      return text;
    };

    const firstSeason = show(
      page(
        [
          makeEpisode({ episodeNumber: 12, airingAt: at(2026, 11, 22) }),
          makeEpisode({ episodeNumber: 13, airingAt: at(2027, 0, 5), availableOnServer: false }),
        ],
        'EP 13'
      )
    );
    expect(firstSeason).toMatch(/^EP 13/);
    expect(firstSeason).toContain('09:25: Sem episódio');
    expect(firstSeason).toContain('Nova data: 05 jan, 09:25');
    expect(firstSeason).toContain('TV (JP) · LiveChart · Traduzido via DeepL');

    // LiveChart counts "Part 2" from one; the page follows TheTVDB's season 4.
    const secondPart = show(
      page(
        [
          makeEpisode({ seasonNumber: 4, episodeNumber: 23, airingAt: at(2026, 11, 22) }),
          makeEpisode({ seasonNumber: 4, episodeNumber: 24, airingAt: at(2027, 0, 5), availableOnServer: false }),
        ],
        'EP 11'
      )
    );
    expect(secondPart).toMatch(/^T4 · EP 24/);
    expect(secondPart).not.toContain('EP 11');
  });

  it('counts all seasons including Specials, shows watched/total badge without parentheses, and renders schedule notices & episode synopses', async () => {
    const user = userEvent.setup();
    const regularEpisodes = Array.from({ length: 12 }, (_, idx) =>
      makeEpisode({
        seasonNumber: 1,
        episodeNumber: idx + 1,
        title: `Episódio ${idx + 1} — Título ${idx + 1}`,
        titleLocalized: true,
        overview:
          idx === 0
            ? 'Nia acorda no corpo de uma nobre fragilizada e decide treinar artes marciais novamente.'
            : undefined,
        overviewLocalized: idx === 0 ? true : undefined,
      })
    );
    const specialEpisodes = Array.from({ length: 3 }, (_, idx) =>
      makeEpisode({
        seasonNumber: 0,
        episodeNumber: idx + 1,
        title: `Especial ${idx + 1}`,
        titleLocalized: true,
      })
    );

    const niaListon: AnimeDetails = {
      title: 'Nia Liston: The Merciless Maiden',
      url: 'https://topanimes.net/animes/nia-liston/',
      kind: 'anime',
      poster: '',
      backdrop: '',
      audioType: 'LEG',
      synopsis: 'Uma guerreira lendária renasce em um corpo nobre.',
      genres: ['Ação', 'Fantasia'],
      episodes: [...regularEpisodes, ...specialEpisodes],
      scheduleNotices: [
        {
          message: 'Episódio de recapitulação no Japão',
          originalMessage: 'Recap episode in Japan',
          timestampSec: Math.floor(new Date(2026, 11, 5, 11, 30, 0).getTime() / 1000),
          sentiment: 'negative',
          translationSource: 'deepl',
        },
      ],
    };

    const { container } = render(
      <AnimeDetailView
        anime={niaListon}
        isFavorite={false}
        watchedUrls={new Set([regularEpisodes[0].url, regularEpisodes[1].url])}
        onToggleFavorite={vi.fn()}
        onToggleEpisodesWatched={vi.fn()}
        onOpenEpisode={vi.fn()}
        onBack={vi.fn()}
      />
    );

    // 1. All season groups (including Specials) are counted in Todas as temporadas (2) and Mark All
    expect(
      screen.getByRole('tab', { name: /^Todas as temporadas \(2\) 15 eps$/ })
    ).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^Temporada 1 12$/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^Especiais 3$/ })).toBeInTheDocument();
    expect(screen.getByText(/Marcar tudo como visto/i)).toBeInTheDocument();

    // 2. Season 1 badge and top summary display watched/total without parentheses
    const s1Badge = container.querySelector('[data-season-badge="1"]');
    expect(s1Badge).toHaveTextContent('2/12');
    expect(s1Badge?.textContent).not.toContain('(');
    expect(screen.getByText(/2\/15 vistos/)).toBeInTheDocument();

    // 3. Schedule notice banner renders translated PT-BR notice with local HH:mm time and translation caption
    const noticesBanner = container.querySelector('[data-schedule-notices="true"]');
    expect(noticesBanner).not.toBeNull();
    expect(noticesBanner).toHaveTextContent('11:30: Episódio de recapitulação no Japão');
    expect(noticesBanner).toHaveTextContent('LiveChart · Traduzido via DeepL');

    // 4. Selecting Season 1 keeps the episode synopsis hidden by default (anti-spoiler) until clicked
    await user.click(screen.getByRole('tab', { name: /^Temporada 1 12$/ }));
    expect(screen.getByText(/Título 1$/)).toBeInTheDocument();
    expect(container.querySelector('[data-episode-synopsis="true"]')).toBeNull();
    expect(screen.queryByText(/Nia acorda no corpo/)).toBeNull();

    const revealBtn = screen.getByRole('button', { name: /Ver sinopse/i });
    expect(revealBtn).toHaveAttribute('aria-expanded', 'false');
    await user.click(revealBtn);

    const epSynopsis = container.querySelector('[data-episode-synopsis="true"]');
    expect(epSynopsis).not.toBeNull();
    expect(epSynopsis).toHaveTextContent(
      'Nia acorda no corpo de uma nobre fragilizada e decide treinar artes marciais novamente.'
    );
    expect(screen.getByRole('button', { name: /Ocultar sinopse/i })).toHaveAttribute(
      'aria-expanded',
      'true'
    );

    // 5. Mobile season dropdown stays synced and switches active season
    const seasonSelect = screen.getByRole('combobox', {
      name: /Selecionar temporada do anime/i,
    });
    expect(seasonSelect).toHaveValue('1');
    expect(
      within(seasonSelect).getByRole('option', {
        name: /^Todas as temporadas \(2\) · 15 eps$/,
      })
    ).toBeInTheDocument();
    await user.selectOptions(seasonSelect, '0');
    expect(seasonSelect).toHaveValue('0');
    expect(screen.getByText(/Especial 1/)).toBeInTheDocument();
  });

  it('keeps episode synopses hidden by default behind a toggle on both playable and unavailable cards', async () => {
    const user = userEvent.setup();
    const onOpenEpisode = vi.fn();
    const playableOverview =
      'Após chegar à antiga capital cercada por névoa, o grupo investiga desaparecimentos misteriosos ligados a uma relíquia selada há séculos.';
    const upcomingOverview =
      'O guardião desperta e revela o segredo por trás da relíquia no confronto decisivo.';
    const anime: AnimeDetails = {
      title: 'Teste Sinopse',
      url: 'https://topanimes.net/animes/teste-sinopse/',
      kind: 'anime',
      poster: '',
      backdrop: '',
      audioType: 'LEG',
      synopsis: 'Sinopse do anime.',
      genres: ['Aventura'],
      episodes: [
        makeEpisode({
          seasonNumber: 1,
          episodeNumber: 1,
          title: 'Episódio 1 — A Relíquia',
          titleLocalized: true,
          overview: playableOverview,
          overviewLocalized: true,
          availableOnServer: true,
        }),
        makeEpisode({
          seasonNumber: 1,
          episodeNumber: 2,
          title: 'Episódio 2 — O Guardião',
          titleLocalized: true,
          overview: upcomingOverview,
          overviewLocalized: true,
          availableOnServer: false,
        }),
      ],
    };

    const { container } = render(
      <AnimeDetailView
        anime={anime}
        isFavorite={false}
        watchedUrls={new Set()}
        onToggleFavorite={vi.fn()}
        onToggleEpisodesWatched={vi.fn()}
        onOpenEpisode={onOpenEpisode}
        onBack={vi.fn()}
      />
    );

    // Neither synopsis is rendered initially
    expect(container.querySelectorAll('[data-episode-synopsis="true"]')).toHaveLength(0);
    expect(screen.queryByText(playableOverview)).toBeNull();
    expect(screen.queryByText(upcomingOverview)).toBeNull();

    const toggleButtons = screen.getAllByRole('button', { name: /Ver sinopse/i });
    expect(toggleButtons).toHaveLength(2);

    // Reveal playable card synopsis without opening the episode player
    await user.click(toggleButtons[0]);
    expect(onOpenEpisode).not.toHaveBeenCalled();
    expect(screen.getByText(playableOverview)).toBeInTheDocument();
    expect(screen.queryByText(upcomingOverview)).toBeNull();

    // Collapse playable card synopsis back
    await user.click(screen.getByRole('button', { name: /Ocultar sinopse/i }));
    expect(screen.queryByText(playableOverview)).toBeNull();

    // Reveal unavailable card synopsis and collapse again
    const unavailableToggle = screen.getAllByRole('button', { name: /Ver sinopse/i })[1];
    await user.click(unavailableToggle);
    expect(screen.getByText(upcomingOverview)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Ocultar sinopse/i }));
    expect(screen.queryByText(upcomingOverview)).toBeNull();
  });

  it('uses total season and anime episode counts without parentheses when some episodes are still unavailable', () => {
    const futureDate = '2099-12-31';
    const season1 = Array.from({ length: 12 }, (_, idx) =>
      makeEpisode({
        seasonNumber: 1,
        episodeNumber: idx + 1,
        availableOnServer: true,
      })
    );
    const season2 = Array.from({ length: 12 }, (_, idx) =>
      makeEpisode({
        seasonNumber: 2,
        episodeNumber: idx + 1,
        availableOnServer: idx < 9,
        date: idx < 9 ? '2026-10-01' : futureDate,
      })
    );
    const anime: AnimeDetails = {
      title: 'Exemplo Duas Temporadas',
      url: 'https://topanimes.net/animes/exemplo-duas-temporadas/',
      kind: 'anime',
      poster: '',
      backdrop: '',
      audioType: 'LEG',
      synopsis: 'Sinopse.',
      genres: ['Ação'],
      episodes: [...season1, ...season2],
    };

    const { container } = render(
      <AnimeDetailView
        anime={anime}
        isFavorite={false}
        watchedUrls={new Set([season1[0].url, season1[1].url, season1[2].url])}
        onToggleFavorite={vi.fn()}
        onToggleEpisodesWatched={vi.fn()}
        onOpenEpisode={vi.fn()}
        onBack={vi.fn()}
      />
    );

    expect(screen.getByText(/3\/24 vistos/)).toBeInTheDocument();
    expect(screen.queryByText(/3\/21/)).toBeNull();
    expect(screen.queryByText(/\(24\)/)).toBeNull();

    const s1Badge = container.querySelector('[data-season-badge="1"]');
    const s2Badge = container.querySelector('[data-season-badge="2"]');
    expect(s1Badge).toHaveTextContent('3/12');
    expect(s1Badge?.textContent).not.toContain('(');
    expect(s2Badge).toHaveTextContent('0/12');
    expect(s2Badge?.textContent).not.toContain('(');

    // Schedule disclaimer appears above the season selector dropdown
    const disclaimer = container.querySelector('[data-schedule-disclaimer="true"]');
    const seasonSelect = container.querySelector('[data-testid="anime-season-select"]');
    expect(disclaimer).not.toBeNull();
    expect(seasonSelect).not.toBeNull();
    expect(
      Boolean(
        disclaimer &&
          seasonSelect &&
          disclaimer.compareDocumentPosition(seasonSelect) & Node.DOCUMENT_POSITION_FOLLOWING
      )
    ).toBe(true);
  });

  it('opens pre-download audio/quality selector on Baixar and displays audio badge on saved episode pills', async () => {
    const user = userEvent.setup();
    const onStartOfflineDownload = vi.fn();
    const legEp1 = makeEpisode({
      seasonNumber: 1,
      episodeNumber: 1,
      url: 'https://topanimes.net/episodio/solo-ep-1/',
      audioType: 'LEG',
    });
    const legEp2 = makeEpisode({
      seasonNumber: 1,
      episodeNumber: 2,
      url: 'https://topanimes.net/episodio/solo-ep-2/',
      audioType: 'LEG',
    });
    const dubEp1 = makeEpisode({
      seasonNumber: 1,
      episodeNumber: 1,
      url: 'https://topanimes.net/episodio/solo-dublado-ep-1/',
      audioType: 'DUB',
    });
    const dubEp2 = makeEpisode({
      seasonNumber: 1,
      episodeNumber: 2,
      url: 'https://topanimes.net/episodio/solo-dublado-ep-2/',
      audioType: 'DUB',
    });
    const anime: AnimeDetails = {
      title: 'Solo Leveling',
      url: 'https://topanimes.net/animes/solo-leveling/',
      kind: 'anime',
      poster: '',
      backdrop: '',
      audioType: 'LEG',
      synopsis: 'Sinopse.',
      genres: ['Ação'],
      episodes: [legEp1, legEp2],
      audioTracks: {
        LEG: { audioType: 'LEG', episodes: [legEp1, legEp2], playableCount: 2 },
        DUB: { audioType: 'DUB', episodes: [dubEp1, dubEp2], playableCount: 2 },
      },
    };

    const { container } = render(
      <AnimeDetailView
        anime={anime}
        isFavorite={false}
        watchedUrls={new Set()}
        offlineDownloadsByKey={
          new Map([
            [
              'https://topanimes.net/episodio/solo-ep-2',
              {
                id: 'dl_ep2',
                episodeUrl: legEp2.url,
                canonicalUrl: 'https://topanimes.net/episodio/solo-ep-2',
                title: 'Episódio 2',
                seriesTitle: 'Solo Leveling',
                status: 'completed',
                progress: 100,
                downloadedBytes: 180_000_000,
                totalBytes: 180_000_000,
                sizeBytes: 180_000_000,
                format: 'mp4',
                qualityLabel: '1080p',
                serverLabel: 'TopAnimes [DUB] · KojimaCDN',
                audioType: 'DUB',
                sourceName: 'TopAnimes',
                storageKind: 'native',
                subtitles: [],
                savedAt: Date.now(),
              },
            ],
          ])
        }
        onStartOfflineDownload={onStartOfflineDownload}
        onToggleFavorite={vi.fn()}
        onToggleEpisodesWatched={vi.fn()}
        onOpenEpisode={vi.fn()}
        onBack={vi.fn()}
      />
    );

    // Saved episode pill displays compact DUB audio tag
    expect(container.querySelector('[data-detail-saved-audio="DUB"]')?.textContent).toBe('DUB');

    // Clicking Baixar on EP 1 opens DownloadOptionsModal instead of firing immediately
    const downloadBtn = screen.getByRole('button', { name: /Baixar .*EP 1.*offline/i });
    await user.click(downloadBtn);
    expect(onStartOfflineDownload).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Dublado/i }));
    await user.click(screen.getByRole('button', { name: /720p \(HD\)/i }));
    await user.click(screen.getByRole('button', { name: /Iniciar download/i }));

    expect(onStartOfflineDownload).toHaveBeenCalledTimes(1);
    expect(onStartOfflineDownload).toHaveBeenCalledWith(
      expect.objectContaining({
        episodeUrl: dubEp1.url,
        audioType: 'DUB',
        audioPreference: 'DUB',
        strictAudioPreference: true,
        maxQualityHeight: 720,
      })
    );
  });

  it('shows clear loading indicators for genres, info panel, tags, and episodes during seed and quick stages', () => {
    const bareAnime: AnimeDetails = {
      title: 'Anime Carregando',
      url: 'anisync://anime/tvdb/77777',
      kind: 'anime',
      poster: '',
      backdrop: '',
      audioType: null,
      synopsis: '',
      genres: [],
      mediaTags: [],
      episodes: [],
    };

    const { container, rerender } = render(
      <AnimeDetailView
        anime={bareAnime}
        loadingStage="seed"
        isFavorite={false}
        watchedUrls={new Set()}
        onToggleFavorite={vi.fn()}
        onToggleEpisodesWatched={vi.fn()}
        onOpenEpisode={vi.fn()}
        onBack={vi.fn()}
      />
    );

    expect(container.querySelector('[data-hero-genres-loading="true"]')).not.toBeNull();
    expect(container.querySelector('[data-anime-synopsis-loading="true"]')).not.toBeNull();
    expect(container.querySelector('[data-anime-info-loading="true"]')).not.toBeNull();
    expect(container.querySelector('[data-media-tags-loading="true"]')).not.toBeNull();
    expect(container.querySelector('[data-episodes-loading="true"]')).not.toBeNull();

    // During quick stage with still-arriving tags/episodes, keep loading states instead of empty flashes
    rerender(
      <AnimeDetailView
        anime={{ ...bareAnime, year: '2026' }}
        loadingStage="quick"
        isFavorite={false}
        watchedUrls={new Set()}
        onToggleFavorite={vi.fn()}
        onToggleEpisodesWatched={vi.fn()}
        onOpenEpisode={vi.fn()}
        onBack={vi.fn()}
      />
    );
    expect(container.querySelector('[data-media-tags-loading="true"]')).not.toBeNull();
    expect(container.querySelector('[data-episodes-loading="true"]')).not.toBeNull();
    expect(container.querySelector('[data-anime-info-updating="true"]')).not.toBeNull();

    // Once ready, all loading skeletons clear cleanly
    rerender(
      <AnimeDetailView
        anime={bareAnime}
        loadingStage="ready"
        isFavorite={false}
        watchedUrls={new Set()}
        onToggleFavorite={vi.fn()}
        onToggleEpisodesWatched={vi.fn()}
        onOpenEpisode={vi.fn()}
        onBack={vi.fn()}
      />
    );
    expect(container.querySelector('[data-hero-genres-loading="true"]')).toBeNull();
    expect(container.querySelector('[data-anime-info-loading="true"]')).toBeNull();
    expect(container.querySelector('[data-media-tags-loading="true"]')).toBeNull();
    expect(container.querySelector('[data-episodes-loading="true"]')).toBeNull();
  });

  it('keeps "Parou em" on one line by wrapping the episode actions below the meta row instead of squeezing it', () => {
    const ep = makeEpisode({
      seasonNumber: 1,
      episodeNumber: 10,
      url: 'https://topanimes.net/episodio/meta-row-ep-10/',
    });
    const anime: AnimeDetails = {
      title: 'Meta Row',
      url: 'https://topanimes.net/animes/meta-row/',
      kind: 'anime',
      poster: '',
      backdrop: '',
      audioType: 'LEG',
      synopsis: 'Sinopse.',
      genres: ['Ação'],
      episodes: [ep],
    };

    render(
      <AnimeDetailView
        anime={anime}
        isFavorite={false}
        watchedUrls={new Set()}
        progressMap={{
          [canonicalEpisodeProgressKey(ep.url)]: {
            url: ep.url,
            positionSec: 17,
            durationSec: 1440,
            completed: false,
            updatedAt: new Date().toISOString(),
          },
        }}
        onToggleFavorite={vi.fn()}
        onToggleEpisodesWatched={vi.fn()}
        onOpenEpisode={vi.fn()}
        onBack={vi.fn()}
      />
    );

    const meta = screen.getByText('Parou em 0:17').parentElement as HTMLElement;
    const row = meta.parentElement as HTMLElement;
    const actions = row.lastElementChild as HTMLElement;
    // The row wraps, so wide actions (Salvo + LEG + lixeira) drop to their own line
    expect(row.className).toMatch(/\bflex-wrap\b/);
    // The meta column is never narrower than its widest item, and items never break inside
    expect(meta.className).toMatch(/\bmin-w-min\b/);
    expect(meta.className).toMatch(/\bwhitespace-nowrap\b/);
    expect(meta.className).not.toMatch(/\bmin-w-0\b/);
    // Wrapped actions stay right-aligned
    expect(actions.className).toMatch(/\bml-auto\b/);
  });

  it('shows "Indisponível" for episodes still missing in the Dublado tab, without a subtitled fallback', () => {
    const airedSec = Math.floor(Date.now() / 1000) - 7 * 86400;
    const legEp1 = makeEpisode({
      seasonNumber: 1,
      episodeNumber: 1,
      url: 'https://topanimes.net/episodio/frieren-ep-1/',
      audioType: 'LEG',
    });
    const legEp2 = makeEpisode({
      seasonNumber: 1,
      episodeNumber: 2,
      url: 'https://topanimes.net/episodio/frieren-ep-2/',
      audioType: 'LEG',
    });
    const dubEp1 = makeEpisode({
      seasonNumber: 1,
      episodeNumber: 1,
      url: 'https://topanimes.net/episodio/frieren-dublado-ep-1/',
      audioType: 'DUB',
    });
    const dubEp2 = makeEpisode({
      seasonNumber: 1,
      episodeNumber: 2,
      url: 'https://topanimes.net/episodio/frieren-dublado-ep-2/',
      audioType: 'DUB',
      availableOnServer: false,
      airingAt: airedSec,
    });
    const anime: AnimeDetails = {
      title: 'Frieren',
      url: 'https://topanimes.net/animes/frieren/',
      kind: 'anime',
      poster: '',
      backdrop: '',
      audioType: 'DUB',
      synopsis: 'Sinopse.',
      genres: ['Fantasia'],
      episodes: [dubEp1, dubEp2],
      audioTracks: {
        LEG: { audioType: 'LEG', episodes: [legEp1, legEp2], playableCount: 2 },
        DUB: { audioType: 'DUB', episodes: [dubEp1, dubEp2], playableCount: 1 },
      },
    };

    const { container } = render(
      <AnimeDetailView
        anime={anime}
        isFavorite={false}
        watchedUrls={new Set()}
        onToggleFavorite={vi.fn()}
        onToggleEpisodesWatched={vi.fn()}
        onOpenEpisode={vi.fn()}
        onBack={vi.fn()}
      />
    );

    const unavailableRows = container.querySelectorAll<HTMLElement>(
      '[data-episode-unavailable="true"]'
    );
    expect(unavailableRows).toHaveLength(1);
    const row = unavailableRows[0];
    expect(within(row).getByText('Indisponível')).toBeInTheDocument();
    expect(screen.queryByText('Só Legendado')).toBeNull();
    expect(screen.queryByRole('button', { name: /Assistir Legendado/i })).toBeNull();
    // Already out in Legendado, so it can still be marked as watched from the Dublado tab
    expect(within(row).getByRole('button', { name: /Marcar EP 2 como visto/i })).toBeInTheDocument();
  });
});

describe('SettingsModal system section and LibraryListsView history pagination / multi-line subtitles', () => {
  it('places "Restaurar padrões" inside the backup card and removes the "Manutenção local" / "Limpar histórico" controls from Settings -> Backup e Sistema', async () => {
    const user = userEvent.setup();
    const onResetSettings = vi.fn();

    render(
      <SettingsModal
        open={true}
        focusSection="system"
        openToCategory={true}
        onClose={vi.fn()}
        settings={DEFAULT_APP_SETTINGS}
        settingsMeta={{ lastEpisodeCheckAt: null, lastAppUpdateCheckAt: null }}
        onUpdateSettings={vi.fn()}
        onResetSettings={onResetSettings}
        favoritesCount={3}
        mutedFavoritesCount={0}
        notificationPermission="granted"
        onRequestPushNotifications={vi.fn()}
        onSendTestNotification={vi.fn()}
        onUnmuteAllFavorites={vi.fn()}
        buildInfo={{
          version: '1.0.46',
          commitSha: 'eeba88a',
          builtAt: '2026-12-01T00:00:00Z',
          repository: 'Martin01683/Aplicativo-de-animes',
        }}
        isNativeAndroid={false}
        appUpdateResult={null}
        checkingAppUpdate={false}
        appUpdateError=""
        downloadingAppUpdate={false}
        apkDownloadProgress={null}
        swUpdateAvailable={false}
        onCheckAppUpdateNow={vi.fn()}
        onDownloadAppUpdate={vi.fn()}
        onCancelAppUpdate={vi.fn()}
        onDismissApkProgress={vi.fn()}
        onApplySwUpdate={vi.fn()}
        onExportBackup={vi.fn()}
        onImportBackup={vi.fn()}
      />
    );

    const backupSection = document.querySelector('[data-backup-section="true"]') as HTMLElement;
    expect(backupSection).toBeTruthy();
    expect(within(backupSection).getByRole('button', { name: /Exportar backup/i })).toBeInTheDocument();
    expect(within(backupSection).getByRole('button', { name: /Importar backup/i })).toBeInTheDocument();

    const resetBtn = within(backupSection).getByRole('button', { name: /Restaurar padrões/i });
    expect(resetBtn).toBeInTheDocument();

    expect(screen.queryByText(/Manutenção local/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Limpar histórico/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Limpar avisos/i)).not.toBeInTheDocument();

    await user.click(resetBtn);
    expect(onResetSettings).not.toHaveBeenCalled();
    const confirmBtn = within(backupSection).getByRole('button', {
      name: /Confirmar restauração\?/i,
    });
    await user.click(confirmBtn);
    expect(onResetSettings).toHaveBeenCalledTimes(1);
  });

  it('has no "Verificar novos episódios" button in Settings -> Notificações (the Central de Notificações already has one)', () => {
    render(
      <SettingsModal
        open={true}
        focusSection="notifications"
        openToCategory={true}
        onClose={vi.fn()}
        settings={DEFAULT_APP_SETTINGS}
        settingsMeta={{ lastEpisodeCheckAt: null, lastAppUpdateCheckAt: null }}
        onUpdateSettings={vi.fn()}
        onResetSettings={vi.fn()}
        favoritesCount={3}
        mutedFavoritesCount={0}
        notificationPermission="granted"
        onRequestPushNotifications={vi.fn()}
        onSendTestNotification={vi.fn()}
        onUnmuteAllFavorites={vi.fn()}
        buildInfo={{
          version: '1.0.46',
          commitSha: 'eeba88a',
          builtAt: '2026-12-01T00:00:00Z',
          repository: 'Martin01683/Aplicativo-de-animes',
        }}
        isNativeAndroid={false}
        appUpdateResult={null}
        checkingAppUpdate={false}
        appUpdateError=""
        downloadingAppUpdate={false}
        apkDownloadProgress={null}
        swUpdateAvailable={false}
        onCheckAppUpdateNow={vi.fn()}
        onDownloadAppUpdate={vi.fn()}
        onCancelAppUpdate={vi.fn()}
        onDismissApkProgress={vi.fn()}
        onApplySwUpdate={vi.fn()}
        onExportBackup={vi.fn()}
        onImportBackup={vi.fn()}
      />
    );

    const panel = document.querySelector('[data-settings-panel="notifications"]') as HTMLElement;
    expect(panel).toBeTruthy();
    expect(within(panel).getByRole('button', { name: /Enviar notificação de teste/i })).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: /Verificar novos episódios/i })).toBeNull();
  });

  it('shows the X close button in the mobile Settings header on the top-level categories screen', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();

    render(
      <SettingsModal
        open={true}
        focusSection="general"
        openToCategory={false}
        onClose={onClose}
        settings={DEFAULT_APP_SETTINGS}
        settingsMeta={{ lastEpisodeCheckAt: null, lastAppUpdateCheckAt: null }}
        onUpdateSettings={vi.fn()}
        onResetSettings={vi.fn()}
        favoritesCount={0}
        mutedFavoritesCount={0}
        notificationPermission="default"
        onRequestPushNotifications={vi.fn()}
        onSendTestNotification={vi.fn()}
        onUnmuteAllFavorites={vi.fn()}
        buildInfo={{
          version: '1.0.46',
          commitSha: 'eeba88a',
          builtAt: '2026-12-01T00:00:00Z',
          repository: 'Martin01683/Aplicativo-de-animes',
        }}
        isNativeAndroid={false}
        appUpdateResult={null}
        checkingAppUpdate={false}
        appUpdateError=""
        downloadingAppUpdate={false}
        apkDownloadProgress={null}
        swUpdateAvailable={false}
        onCheckAppUpdateNow={vi.fn()}
        onDownloadAppUpdate={vi.fn()}
        onCancelAppUpdate={vi.fn()}
        onDismissApkProgress={vi.fn()}
        onApplySwUpdate={vi.fn()}
        onExportBackup={vi.fn()}
        onImportBackup={vi.fn()}
      />
    );

    const mobileHeader = document.querySelector('[data-settings-mobile-header="true"]') as HTMLElement;
    expect(mobileHeader).toBeTruthy();
    const mobileCloseBtn = mobileHeader.querySelector(
      '[data-settings-mobile-close="true"]'
    ) as HTMLButtonElement;
    expect(mobileCloseBtn).toBeTruthy();

    await user.click(mobileCloseBtn);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes Settings directly on Android back when opened directly to a subpage via shortcut, while returning to Settings index when opened via general Settings', async () => {
    const user = userEvent.setup();
    const onCloseShortcut = vi.fn();
    let androidBackCallback: (() => void) | null = null;
    let detailOpen = false;

    const baseProps = {
      open: true,
      settings: DEFAULT_APP_SETTINGS,
      settingsMeta: { lastEpisodeCheckAt: null, lastAppUpdateCheckAt: null },
      onUpdateSettings: vi.fn(),
      onResetSettings: vi.fn(),
      favoritesCount: 0,
      mutedFavoritesCount: 0,
      notificationPermission: 'default' as const,
      onRequestPushNotifications: vi.fn(),
      onSendTestNotification: vi.fn(),
      onUnmuteAllFavorites: vi.fn(),
      buildInfo: {
        version: '2026.12.1',
        commitSha: 'eeba88a',
        builtAt: '2026-12-01T00:00:00Z',
        repository: 'Martin01683/Aplicativo-de-animes',
      },
      isNativeAndroid: true,
      appUpdateResult: null,
      checkingAppUpdate: false,
      appUpdateError: '',
      downloadingAppUpdate: false,
      apkDownloadProgress: null,
      swUpdateAvailable: false,
      onCheckAppUpdateNow: vi.fn(),
      onDownloadAppUpdate: vi.fn(),
      onCancelAppUpdate: vi.fn(),
      onDismissApkProgress: vi.fn(),
      onApplySwUpdate: vi.fn(),
      onExportBackup: vi.fn(),
      onImportBackup: vi.fn(),
      onMobileDetailStateChange: (isDetail: boolean, back: () => void) => {
        detailOpen = isDetail;
        androidBackCallback = isDetail ? back : null;
      },
    };

    // Case 1: Opened directly via shortcut from Listas > Downloads -> Downloads e Armazenamento
    const { unmount } = render(
      <SettingsModal
        {...baseProps}
        focusSection="downloads"
        openToCategory={true}
        onClose={onCloseShortcut}
      />
    );
    expect(detailOpen).toBe(true);
    expect(androidBackCallback).not.toBeNull();
    // Pressing Android Back once must return straight to the originating screen (onClose)
    androidBackCallback!();
    expect(onCloseShortcut).toHaveBeenCalledTimes(1);
    unmount();

    // Case 2: Opened normally to Settings index -> tapped Downloads -> Android Back returns to index first
    const onCloseNormal = vi.fn();
    render(
      <SettingsModal
        {...baseProps}
        focusSection="general"
        openToCategory={false}
        onClose={onCloseNormal}
      />
    );
    expect(detailOpen).toBe(false);
    const downloadsCatBtn = document.querySelector(
      '[data-settings-mobile-cat="downloads"]'
    ) as HTMLButtonElement;
    expect(downloadsCatBtn).toBeTruthy();
    await user.click(downloadsCatBtn);
    expect(detailOpen).toBe(true);
    expect(androidBackCallback).not.toBeNull();

    // First Android Back returns to Settings index without closing the modal
    androidBackCallback!();
    expect(onCloseNormal).not.toHaveBeenCalled();
  });

  it('paginates large watch history lists with "Mostrar mais" and avoids single-line truncation on Pendentes subtitles', async () => {
    const user = userEvent.setup();
    const manyHistory: WatchHistoryEntry[] = Array.from({ length: 60 }, (_, idx) => ({
      url: `https://topanimes.net/episodio/one-piece-ep-${idx + 1}/`,
      seriesUrl: 'https://topanimes.net/animes/one-piece/',
      seriesTitle: 'One Piece',
      title: `Episódio ${idx + 1}`,
      episodeNumber: idx + 1,
      poster: '',
      kind: 'episode',
      watchedAt: `2026-11-${String(Math.min(28, (idx % 28) + 1)).padStart(2, '0')}T10:00:00Z`,
      positionSec: 1440,
      durationSec: 1440,
      completed: true,
    }));

    const inProgressLongTitle: WatchHistoryEntry = {
      url: 'https://topanimes.net/episodio/uq-holder-ep-1/',
      seriesUrl: 'https://topanimes.net/animes/uq-holder/',
      seriesTitle: 'UQ Holder! Mahou Sensei Negima! 2 01',
      title: 'UQ Holder! Mahou Sensei Negima! 2 01 — EP 01',
      episodeNumber: 1,
      poster: '',
      kind: 'episode',
      watchedAt: '2026-12-01T10:00:00Z',
      positionSec: 300,
      durationSec: 1440,
      completed: false,
    };

    const { rerender } = render(
      <LibraryListsView
        activeTab="pending"
        onChangeTab={vi.fn()}
        favorites={[]}
        history={[inProgressLongTitle, ...manyHistory]}
        alerts={[]}
        offlineDownloads={[]}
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
          <div key={entry.url} data-history-card="true">
            {entry.seriesTitle} — {entry.title}
          </div>
        )}
      />
    );

    // Pendentes displays cleaned series heading and non-redundant concise episode subtitle
    expect(
      screen.getByRole('heading', { name: 'UQ Holder! Mahou Sensei Negima! 2' })
    ).toBeInTheDocument();
    expect(screen.getByText('EP 1')).toBeInTheDocument();

    // Switch to Histórico tab -> renders first 48 entries + "Mostrar mais (13 restantes)" button
    rerender(
      <LibraryListsView
        activeTab="history"
        onChangeTab={vi.fn()}
        favorites={[]}
        history={[inProgressLongTitle, ...manyHistory]}
        alerts={[]}
        offlineDownloads={[]}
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
          <div key={entry.url} data-history-card="true">
            {entry.seriesTitle} — {entry.title}
          </div>
        )}
      />
    );

    expect(document.querySelectorAll('[data-history-card="true"]').length).toBe(48);
    const loadMoreBtn = screen.getByRole('button', { name: /Mostrar mais \(13 restantes\)/i });
    await user.click(loadMoreBtn);
    expect(document.querySelectorAll('[data-history-card="true"]').length).toBe(61);
  });
});
