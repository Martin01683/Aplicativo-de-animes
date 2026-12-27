import { describe, expect, it } from 'vitest';
import {
  buildNativePlayerMenuModel,
  type NativeMenuAudioCard,
  type NativeMenuBuildInput,
  type NativeMenuModel,
  type NativeMenuState,
  type NativeMenuStateServer,
  type NativeMenuStateTrack,
} from './nativePlayerMenu';
import type { PlayerOption } from './types';

const EP = 'https://topanimes.net/episodio/frieren-28';

const opt = (o: Partial<PlayerOption> & Pick<PlayerOption, 'nume' | 'label'>): PlayerOption => ({
  embedUrl: `https://example.invalid/${o.nume}`,
  providerKind: 'other',
  ...o,
});

const OPTIONS: PlayerOption[] = [
  opt({ nume: 'topanimes:DUB:1', label: 'TopAnimes [DUB] · Aniplay', sourceId: 'topanimes', sourceName: 'TopAnimes', audioType: 'DUB', qualityLabel: '1080p' }),
  opt({ nume: 'topanimes:DUB:2', label: 'TopAnimes [DUB] · KojimaCDN', sourceId: 'topanimes', sourceName: 'TopAnimes', audioType: 'DUB', qualityLabel: '720p' }),
  opt({
    nume: 'topanimes:LEG:1',
    label: 'TopAnimes [LEG] · KojimaCDN',
    sourceId: 'topanimes',
    sourceName: 'TopAnimes',
    audioType: 'LEG',
    qualityLabel: '1080p',
    directSubtitles: [{ label: 'Português (Brasil)', url: 'sub://pt.vtt', isDefault: true, language: 'pt-BR', format: 'vtt' }],
  }),
  opt({ nume: 'hinata:LEG:1', label: 'Hinata Soul [LEG] · Mixdrop', sourceId: 'hinatasoul', sourceName: 'Hinata Soul', audioType: 'LEG', qualityLabel: '720p' }),
  opt({
    nume: 'torrent:judas:1',
    label: "[Judas] Frieren: Beyond Journey's End - S01E28 (1080p HEVC 10bit)",
    embedUrl: 'magnet:?xt=urn:btih:judas123',
    providerKind: 'torrent',
    sourceKind: 'torrent',
    sourceName: 'Nyaa',
    isMultiAudio: true,
    audioTracks: [
      { id: 'pt-BR', label: 'Português (BR)', language: 'pt-BR', isDefault: true },
      { id: 'ja', label: 'Japonês', language: 'ja' },
      { id: 'en', label: 'Inglês', language: 'en' },
      { id: 'es', label: 'Espanhol', language: 'es' },
    ],
    directSubtitles: [
      { label: 'Português (Brasil)', url: 'sub://pt.ass', isDefault: true, language: 'pt-BR', format: 'ass' },
      { label: 'Português (Brasil) [Placas]', url: 'sub://pt-signs.ass', isDefault: false, language: 'pt-BR', format: 'ass', kind: 'signs' },
      { label: 'English (Full)', url: 'sub://en.ass', isDefault: false, language: 'en', format: 'ass' },
    ],
    torrentMeta: { resolution: '1080p', sizeLabel: '1,4 GB', seeders: 148, container: 'mkv' },
  }),
  opt({
    nume: 'torrent:erai:2',
    label: '[Erai-raws] Sousou no Frieren - Episode 28 [720p][HEVC]',
    embedUrl: 'magnet:?xt=urn:btih:erai456',
    providerKind: 'torrent',
    sourceKind: 'torrent',
    sourceName: 'Nyaa',
    audioType: 'LEG',
    torrentMeta: { resolution: '720p', sizeLabel: '680 MB', seeders: 2 },
  }),
  opt({ nume: 'animesonline:LEG:1', label: 'AnimesOnline [LEG] · Streamtape', sourceId: 'animesonline', sourceName: 'AnimesOnline', audioType: 'LEG', unavailable: true, unavailableReason: 'Servidor fora do ar' }),
];

const state = (overrides: Partial<NativeMenuState> = {}): NativeMenuState => ({
  episodeUrl: EP,
  revision: 1,
  servers: [],
  activeServerNume: '',
  failedServerNumes: [],
  streams: [],
  activeStreamIndex: 0,
  detectedHeight: 0,
  audioTracks: [],
  activeAudioTrackId: -1,
  subtitleTracks: [],
  activeSubtitleTrackId: -1,
  tracksReady: false,
  pendingSelection: null,
  ...overrides,
});

const input = (overrides: Partial<NativeMenuState>): NativeMenuBuildInput => ({
  state: state(overrides),
  options: OPTIONS,
  fallbackAudio: 'DUB',
});

const track = (id: number, label: string, language: string): NativeMenuStateTrack => ({
  id,
  label,
  language,
  sourceLabel: '',
  isLocal: false,
});

const javaServer = (nume: string, label: string, embedUrl = `https://java.invalid/${nume}`): NativeMenuStateServer => ({
  nume,
  label,
  embedUrl,
  providerKind: 'other',
});

const card = (m: NativeMenuModel, nume: string): NativeMenuAudioCard => {
  const found = m.audio.cards.find((c) => c.nume === nume);
  if (!found) throw new Error(`no card ${nume}`);
  return found;
};

const sixtyTorrentsInput = (): NativeMenuBuildInput => {
  const resolutions = ['2160p', '1080p', '720p', '480p'];
  const options = Array.from({ length: 60 }, (_, i) =>
    opt({
      nume: `torrent:t${i}:1`,
      label: `[Group${i}] Sousou no Frieren - 28 (${resolutions[i % 4]})${i % 3 === 0 ? ' [Dual Audio]' : ''}`,
      embedUrl: `magnet:?xt=urn:btih:hash${i}`,
      providerKind: 'torrent',
      sourceKind: 'torrent',
      sourceName: 'Nyaa',
      isMultiAudio: i % 3 === 0,
      audioTracks:
        i % 3 === 0
          ? [
              { id: 'pt-BR', label: 'Português (BR)', language: 'pt-BR' },
              { id: 'ja', label: 'Japonês', language: 'ja' },
            ]
          : undefined,
      directSubtitles: [{ label: 'Português (Brasil)', url: `sub://${i}.ass`, isDefault: true, language: 'pt-BR', format: 'ass' }],
      torrentMeta: { resolution: resolutions[i % 4], sizeLabel: `${1 + (i % 5)}.2 GB`, seeders: (i * 37) % 500 },
    })
  );
  return { options, fallbackAudio: 'LEG', state: state({ activeServerNume: 'torrent:t0:1' }) };
};

describe('buildNativePlayerMenuModel', () => {
  it('matches the web audio panel for the same inputs', () => {
    const m = buildNativePlayerMenuModel(input({ activeServerNume: 'topanimes:DUB:1' }));
    expect(m.audio.order['quality-desc']).toEqual(['topanimes:DUB:1', 'torrent:judas:1', 'topanimes:LEG:1', 'topanimes:DUB:2', 'hinata:LEG:1', 'torrent:erai:2', 'animesonline:LEG:1']);
    expect(m.audio.order.seeds).toEqual(['topanimes:DUB:1', 'torrent:judas:1', 'torrent:erai:2', 'topanimes:LEG:1', 'topanimes:DUB:2', 'hinata:LEG:1', 'animesonline:LEG:1']);
    expect(m.audio.filterSet.allChip).toEqual({ label: 'Todos', count: 7 });
    expect(m.audio.filterSet.filters.map((f) => [f.id, f.group, f.matchCategory])).toEqual([
      ['PT', 'language', 'language'],
      ['JP', 'language', 'language'],
      ['EN', 'language', 'language'],
      ['ES', 'language', 'language'],
      ['1080P', 'quality', 'resolution'],
      ['TORRENT', 'source', 'source'],
    ]);
    expect(m.audio.filterSet.filters.slice(0, 2).map((f) => f.label)).toEqual(['Dublado', 'Legendado']);
    expect(m.audio.sortIsDropdown).toBe(true);
  });

  it('always shows the Filtrar buttons and says why when there is nothing to filter', () => {
    const mixed = buildNativePlayerMenuModel(input({ activeServerNume: 'topanimes:DUB:1' }));
    expect(mixed.audio.showFilter).toBe(true);
    expect(mixed.audio.nothingToFilter).toBe('');

    const subbed = ['KojimaCDN', 'Zuplay', 'Ruplay'].map((name, i) =>
      opt({ nume: `topanimes:LEG:${i + 1}`, label: `TopAnimes [LEG] · ${name}`, sourceId: 'topanimes', sourceName: 'TopAnimes', audioType: 'LEG', qualityLabel: '1080p' })
    );
    const m = buildNativePlayerMenuModel({ options: subbed, fallbackAudio: 'LEG', state: state({ activeServerNume: 'topanimes:LEG:1' }) });
    expect(m.audio.showFilter).toBe(true);
    expect(m.audio.nothingToFilter).toBe('Nada para filtrar: todos os 3 servidores deste episódio são legendados.');
    expect(m.subtitles.showFilter).toBe(true);
    expect(m.subtitles.nothingToFilter).toBe('Nada para filtrar: este episódio não tem legendas.');
  });

  it('turns chips into LibVLC track actions on the active card and into server actions elsewhere', () => {
    const tracks = [track(1, 'Japonês', 'jpn'), track(2, 'Português (Brasil)', 'por')];
    const onJudas = buildNativePlayerMenuModel(input({ activeServerNume: 'torrent:judas:1', audioTracks: tracks, activeAudioTrackId: 2 }));
    // The active track (2 = Português) is pinned first so it is never hidden behind "+N áudios".
    expect(card(onJudas, 'torrent:judas:1').chips.map((c) => c.action)).toEqual([
      { kind: 'audioTrack', trackId: 2 },
      { kind: 'audioTrack', trackId: 1 },
    ]);
    expect(card(onJudas, 'torrent:erai:2').chips[0].action).toEqual({
      kind: 'serverWithAudio',
      serverNume: 'torrent:erai:2',
      audioChipId: 'torrent:erai:2:jp',
      audioLanguageKey: 'JP',
    });
    expect(card(onJudas, 'torrent:judas:1').action).toEqual({ kind: 'none' });
    expect(card(onJudas, 'hinata:LEG:1').action).toEqual({ kind: 'server', serverNume: 'hinata:LEG:1' });
    expect(onJudas.main.audioLabel).toBe('PT');
  });

  it('treats a single LibVLC audio track like the web: labels, cards and filters as with no tracks', () => {
    // The web hands its menus embedded tracks only when there are two or more
    // (AnimePlayer.tsx embeddedAudioTracks); one track must not replace the server's audio.
    const sameAsWeb = (m: NativeMenuModel) => ({
      main: m.main,
      activeStrip: m.activeStrip,
      quality: m.quality,
      subtitles: m.subtitles,
      audio: {
        totalCount: m.audio.totalCount,
        order: m.audio.order,
        filterSet: m.audio.filterSet,
        showFilter: m.audio.showFilter,
        showSort: m.audio.showSort,
        sortIsDropdown: m.audio.sortIsDropdown,
        sortModes: m.audio.sortModes,
        cards: m.audio.cards.map((c) => ({
          ...c,
          chips: c.chips.map((chip) => ({ id: chip.id, label: chip.label, tone: chip.tone })),
        })),
      },
    });
    // LibVLC lists a "disable" entry (id -1) beside the real tracks, and Java sends it as it is:
    // a stream with one real track arrives as two entries.
    const disable = track(-1, 'Desativado (Mudo)', '');
    for (const activeServerNume of ['topanimes:DUB:1', 'torrent:judas:1']) {
      const withoutTracks = sameAsWeb(buildNativePlayerMenuModel(input({ activeServerNume, tracksReady: true })));
      for (const single of [
        track(0, 'Faixa 1 · idioma não informado', ''),
        track(1, 'Indefinido', 'und'),
        track(2, 'Inglês', 'eng'),
        track(3, 'Japonês', 'jpn'),
      ]) {
        for (const audioTracks of [[single], [disable, single]]) {
          const m = buildNativePlayerMenuModel(
            input({ activeServerNume, tracksReady: true, audioTracks, activeAudioTrackId: single.id })
          );
          expect(sameAsWeb(m), `${activeServerNume} with ${audioTracks.map((t) => t.label).join(' + ')}`).toEqual(
            withoutTracks
          );
        }
      }
    }
    const onDub = buildNativePlayerMenuModel(
      input({ activeServerNume: 'topanimes:DUB:1', tracksReady: true, audioTracks: [track(1, 'Indefinido', 'und')], activeAudioTrackId: 1 })
    );
    expect(onDub.main.audioLabel).toBe('DUB');
    // The case seen on the phone: "Ativo: KojimaCDN · Faixa 2 · idioma não informado" beside "PT-BR · Dublado".
    const onPhone = buildNativePlayerMenuModel(
      input({
        activeServerNume: 'topanimes:DUB:1',
        tracksReady: true,
        audioTracks: [disable, track(1, 'Faixa 2 · idioma não informado', '')],
        activeAudioTrackId: 1,
      })
    );
    expect(onPhone.main.audioLabel).toBe('DUB');
    expect(onPhone.activeStrip?.audioLabel).not.toContain('Faixa 2');
  });

  it('never offers the LibVLC "Desativado (Mudo)" entry as an audio track', () => {
    const m = buildNativePlayerMenuModel(
      input({
        activeServerNume: 'topanimes:DUB:1',
        tracksReady: true,
        audioTracks: [track(-1, 'Desativado (Mudo)', ''), track(1, 'Japonês', 'jpn'), track(2, 'Português', 'por')],
        activeAudioTrackId: 1,
      })
    );
    expect(m.audio.embeddedTracks.map((t) => t.trackId)).toEqual([1, 2]);
    expect(m.main.audioLabel).toBe('JP');
  });

  it('lists the playing server subtitles with LibVLC ids, active first and signs-first tie-break inside Portuguese', () => {
    const m = buildNativePlayerMenuModel(
      input({
        activeServerNume: 'torrent:judas:1',
        subtitleTracks: [track(3, 'English (Full)', 'eng'), track(4, 'Português (Brasil)', 'por'), track(5, 'Português (Brasil) [Placas]', 'por')],
        activeSubtitleTrackId: 4,
      })
    );
    expect(m.subtitles.priorityItems.map((s) => [s.trackId, s.kind, s.formatBadge])).toEqual([
      [4, 'full', 'ASS'],
      [5, 'signs', 'ASS'],
    ]);
    expect(m.subtitles.otherItems.map((s) => s.trackId)).toEqual([3]);
    expect(m.subtitles.showFilter).toBe(true);

    const mOff = buildNativePlayerMenuModel(
      input({
        activeServerNume: 'torrent:judas:1',
        subtitleTracks: [track(3, 'English (Full)', 'eng'), track(4, 'Português (Brasil)', 'por'), track(5, 'Português (Brasil) [Placas]', 'por')],
        activeSubtitleTrackId: -1,
      })
    );
    expect(mOff.subtitles.priorityItems.map((s) => [s.trackId, s.kind, s.formatBadge])).toEqual([
      [5, 'signs', 'ASS'],
      [4, 'full', 'ASS'],
    ]);
  });

  it('builds cards from Java servers alone and marks failed ones', () => {
    const m = buildNativePlayerMenuModel({
      options: [],
      fallbackAudio: 'DUB',
      state: state({
        servers: [javaServer('topanimes:1', 'TopAnimes [DUB] · Aniplay'), javaServer('topanimes:2', 'TopAnimes [LEG] · Mixdrop')],
        activeServerNume: 'topanimes:1',
        failedServerNumes: ['topanimes:2'],
      }),
    });
    expect(m.audio.cards.map((c) => c.nume).sort()).toEqual(['topanimes:1', 'topanimes:2']);
    expect(card(m, 'topanimes:2')).toMatchObject({ unavailable: true, unavailableReason: 'Falhou agora — toque para tentar de novo' });
  });

  it("uses Java's id for a server Java holds under another id", () => {
    const m = buildNativePlayerMenuModel({
      options: OPTIONS,
      fallbackAudio: 'DUB',
      state: state({
        servers: [javaServer('topanimes:9', 'TopAnimes · Aniplay', 'https://example.invalid/topanimes:DUB:1')],
        activeServerNume: 'topanimes:9',
      }),
    });
    const numes = m.audio.cards.map((c) => c.nume);
    expect(numes).toContain('topanimes:9');
    expect(numes).not.toContain('topanimes:DUB:1');
    expect(m.main.audioSummary).toBe('TopAnimes · Aniplay');
    expect(card(m, 'topanimes:9').action).toEqual({ kind: 'none' });
  });

  it('fills the gear summaries, quality options and scale modes', () => {
    const m = buildNativePlayerMenuModel(
      input({
        activeServerNume: 'topanimes:DUB:1',
        streams: [
          { label: '1080p', url: 'https://x/1080.m3u8' },
          { label: '720p', url: 'https://x/720.m3u8' },
        ],
        activeStreamIndex: 0,
      })
    );
    expect(m.main).toMatchObject({ qualitySummary: 'Resolução manual', qualityLabel: '1080p', audioSummary: 'TopAnimes · Aniplay' });
    expect(m.quality.options).toEqual([
      { streamIndex: 0, label: '1080p', tierBadge: 'Full HD', readOnly: false },
      { streamIndex: 1, label: '720p', tierBadge: 'HD', readOnly: false },
    ]);
    expect(m.scaleModes.find((s) => s.id === 'fill')?.description).toBe('Preenche toda a tela (pode cortar bordas)');
  });

  it('resolves a pending audio choice only on the requested server once tracks are ready', () => {
    const pending = { serverNume: 'torrent:judas:1', audioChipId: 'pt-BR', audioLanguageKey: 'PT' };
    const tracks = [track(1, 'Japonês', 'jpn'), track(2, 'Português (Brasil)', 'por')];
    const base = { audioTracks: tracks, pendingSelection: pending, tracksReady: true };
    expect(buildNativePlayerMenuModel(input({ ...base, activeServerNume: 'torrent:judas:1' })).applySelection).toEqual({ audioTrackId: 2 });
    expect(buildNativePlayerMenuModel(input({ ...base, activeServerNume: 'topanimes:DUB:1' })).applySelection).toBeNull();
    expect(buildNativePlayerMenuModel(input({ ...base, activeServerNume: 'torrent:judas:1', tracksReady: false })).applySelection).toBeNull();
    expect(
      buildNativePlayerMenuModel(
        input({ ...base, activeServerNume: 'torrent:judas:1', pendingSelection: { ...pending, audioChipId: 'en', audioLanguageKey: 'EN' } })
      ).applySelection
    ).toEqual({ audioTrackId: null });
  });

  it('accepts LibVLC track id 0 for a pending audio choice', () => {
    const m = buildNativePlayerMenuModel(
      input({
        activeServerNume: 'torrent:judas:1',
        audioTracks: [track(0, 'Português (Brasil)', 'por'), track(1, 'Japonês', 'jpn')],
        pendingSelection: { serverNume: 'torrent:judas:1', audioChipId: '', audioLanguageKey: 'PT' },
        tracksReady: true,
      })
    );
    expect(m.applySelection).toEqual({ audioTrackId: 0 });
  });

  it('records the active ids it was built for', () => {
    const m = buildNativePlayerMenuModel(input({ activeServerNume: 'hinata:LEG:1', activeAudioTrackId: 7, activeSubtitleTrackId: -1, activeStreamIndex: 1 }));
    expect(m.builtFor).toEqual({ serverNume: 'hinata:LEG:1', audioTrackId: 7, subtitleTrackId: -1, streamIndex: 1 });
  });

  it('stays plain JSON below 200 KB with 60 torrents', () => {
    const m = buildNativePlayerMenuModel(sixtyTorrentsInput());
    const json = JSON.stringify(m);
    expect(json.length).toBeLessThan(200_000);
    expect(JSON.parse(json)).toStrictEqual(m);
    expect(m.audio.order.seeds).toHaveLength(60);
  });

  it('writes the Android contract fixture', async () => {
    const m = buildNativePlayerMenuModel(
      input({
        activeServerNume: 'torrent:judas:1',
        audioTracks: [track(1, 'Japonês', 'jpn'), track(2, 'Português (Brasil)', 'por')],
        activeAudioTrackId: 2,
        subtitleTracks: [track(4, 'Português (Brasil)', 'por')],
        activeSubtitleTrackId: 4,
        streams: [{ label: '1080p', url: 'https://x/1080.m3u8' }],
      })
    );
    await expect(`${JSON.stringify(m, null, 2)}\n`).toMatchFileSnapshot('../../android/app/src/test/resources/player-menu-model.json');
  });
});
