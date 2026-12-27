import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { groupEpisodeServersByAudio } from '../lib/episodeServers';
import type { AudioType, PlayerOption } from '../lib/types';
import { PlayerTracksPanel } from './PlayerTracksPanel';

// The Filtrar button is always in its place: with nothing to filter, its list says why, so
// whoever looks for the Dublado/Legendado filter is not left wondering where it went.

const server = (nume: string, label: string, audioType: AudioType): PlayerOption => ({
  nume,
  label,
  embedUrl: `https://example.com/embed/${nume}`,
  providerKind: 'kojima',
  audioType,
});

function renderPanel(options: PlayerOption[], section: 'audio' | 'subs' = 'audio') {
  const noop = () => {};
  render(
    <PlayerTracksPanel
      section={section}
      canGoBack={false}
      onBackToMain={noop}
      onClose={noop}
      groupedServers={groupEpisodeServersByAudio(options, { activeOptionNume: options[0]?.nume })}
      embeddedAudioTracks={[]}
      activeEmbeddedAudioId={null}
      onSelectEmbeddedAudio={noop}
      onSelectServer={noop}
      subEntries={[]}
      activeSubId=""
      onSelectSubtitle={noop}
      useNativeVlc={false}
      onUploadLocalSubtitle={noop}
      capDelay={0}
      onChangeCapDelay={noop}
      capScale={1}
      onChangeCapScale={noop}
      capColor="#ffffff"
      onChangeCapColor={noop}
      colorPresets={['#ffffff']}
    />,
  );
}

const SUBBED = [
  server('1', 'KojimaCDN', 'LEG'),
  server('2', 'Zuplay', 'LEG'),
  server('3', 'Ruplay', 'LEG'),
];

describe('PlayerTracksPanel Filtrar button', () => {
  it('stays when every server is subtitled, and its list says why', () => {
    renderPanel(SUBBED);
    fireEvent.click(document.querySelector('[data-audio-filter-trigger]') as Element);
    expect(
      screen.getByText('Nada para filtrar: todos os 3 servidores deste episódio são legendados.'),
    ).toBeInTheDocument();
    expect(document.querySelector('[data-audio-filter-chip]')).toBeNull();
  });

  it('lists Dublado and Legendado when the episode has both', () => {
    renderPanel([...SUBBED, server('4', 'Aniplay', 'DUB')]);
    fireEvent.click(document.querySelector('[data-audio-filter-trigger]') as Element);
    expect(document.querySelector('[data-audio-filter-chip="PT"]')).toHaveTextContent('Dublado');
    expect(document.querySelector('[data-audio-filter-chip="JP"]')).toHaveTextContent('Legendado');
    expect(screen.queryByText(/^Nada para filtrar/)).toBeNull();
  });

  it('stays on the subtitles tab with no subtitles, and its list says why', () => {
    renderPanel(SUBBED, 'subs');
    fireEvent.click(document.querySelector('[data-sub-filter-trigger]') as Element);
    expect(
      screen.getByText('Nada para filtrar: este episódio não tem legendas.'),
    ).toBeInTheDocument();
  });

  it('shows only a single spinner in the active torrent card while audio tracks are loading', () => {
    const noop = () => {};
    const varyg: PlayerOption = {
      nume: 'torrent:nyaa:DUB:varyg',
      label: 'VARYG',
      embedUrl: 'magnet:?xt=urn:btih:varyg123',
      providerKind: 'torrent',
      sourceKind: 'torrent',
      sourceId: 'torrent:nyaa',
      sourceName: 'Nyaa (Torrent)',
      isMultiAudio: true,
      torrentMeta: {
        resolution: '1080p',
        container: 'mkv',
        sizeLabel: '1,60 GB',
        seeders: 41,
      },
    };

    const { container } = render(
      <PlayerTracksPanel
        section="audio"
        canGoBack={false}
        onBackToMain={noop}
        onClose={noop}
        groupedServers={groupEpisodeServersByAudio([varyg], { activeOptionNume: varyg.nume })}
        embeddedAudioTracks={[]}
        activeEmbeddedAudioId={null}
        loadingAudioTracks={true}
        onSelectEmbeddedAudio={noop}
        onSelectServer={noop}
        subEntries={[]}
        activeSubId="off"
        onSelectSubtitle={noop}
        useNativeVlc={false}
        onUploadLocalSubtitle={noop}
        capDelay={0}
        onChangeCapDelay={noop}
        capScale={1}
        onChangeCapScale={noop}
        capColor="#ffffff"
        onChangeCapColor={noop}
        colorPresets={['#ffffff']}
      />,
    );

    const card = container.querySelector(`[data-player-server-card="${varyg.nume}"]`)!;
    expect(card).not.toBeNull();
    const loadingStrip = card.querySelector('[data-audio-tracks-loading="true"]');
    expect(loadingStrip).not.toBeNull();
    expect(loadingStrip).toHaveTextContent('Carregando faixas de áudio...');
    // Only the spinner inside the "Carregando faixas de áudio..." row (no duplicate top-right spinner)
    expect(card.querySelectorAll('.animate-spin')).toHaveLength(1);
    expect(loadingStrip?.querySelectorAll('.animate-spin')).toHaveLength(1);
  });
});
