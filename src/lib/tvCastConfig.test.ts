import { describe, expect, it } from 'vitest';
import type { PlayerOption, StreamQuality, SubtitleTrack } from './types';
import {
  buildCastActiveConfigSummary,
  buildCastSubtitleChoices,
  normalizeCastQualityOptions,
  resolveCastAudioTone,
  selectTvCastServerOptions,
  sortOrganizedServerOptionsByQuality,
} from './tvCastConfig';
import { groupEpisodeServersByAudio } from './episodeServers';
import { OFFLINE_LOCAL_SERVER_NUME } from './offlineDownloads';

describe('tvCastConfig helpers', () => {
  it('offers the same servers as the player on the "Transmitir para TV" screen, Aniplay included', () => {
    const options: PlayerOption[] = [
      {
        nume: 'topanimes:LEG:1',
        label: 'TopAnimes [LEG] · Aniplay',
        embedUrl: 'https://short.icu/AbCdEf',
        providerKind: 'abyss',
      },
      {
        nume: 'topanimes:LEG:2',
        label: 'TopAnimes [LEG] · Zuplay',
        embedUrl: 'https://csst.online/embed/video/123',
        providerKind: 'zuplay',
      },
      {
        nume: OFFLINE_LOCAL_SERVER_NUME,
        label: 'Offline (Salvo)',
        embedUrl: 'blob:local',
        directStreamUrl: 'blob:local',
        providerKind: 'direct',
      },
    ];

    expect(selectTvCastServerOptions(options).map((o) => o.nume)).toEqual([
      'topanimes:LEG:1',
      'topanimes:LEG:2',
    ]);
  });

  it('normalizes and sorts quality options highest resolution first while keeping Automático first for HLS masters', () => {
    const streams: StreamQuality[] = [
      { label: 'SD', height: 480, url: 'https://cdn.example/480.mp4', format: 'mp4' },
      { label: 'Full HD', height: 0, url: 'https://cdn.example/1080.mp4', format: 'mp4' },
      { label: '720p', height: 720, url: 'https://cdn.example/720.mp4', format: 'mp4' },
      { label: 'Full HD duplicate', height: 1080, url: 'https://cdn.example/1080.mp4', format: 'mp4' },
    ];

    const multi = normalizeCastQualityOptions({
      streams,
      hlsParsedVariants: { masterUrl: '', variants: [] },
      payload: null,
    });
    expect(multi.map((q) => ({ label: q.label, height: q.height, readOnly: q.readOnly }))).toEqual([
      { label: '1080p', height: 1080, readOnly: undefined },
      { label: '720p', height: 720, readOnly: undefined },
      { label: '480p', height: 480, readOnly: undefined },
    ]);

    const hlsMasterUrl = 'https://cdn.example/master.m3u8';
    const hls = normalizeCastQualityOptions({
      streams: [{ label: 'HLS Auto', height: 0, url: hlsMasterUrl, format: 'hls' }],
      hlsParsedVariants: {
        masterUrl: hlsMasterUrl,
        variants: [
          { label: '720p', height: 720, url: 'https://cdn.example/720.m3u8', format: 'hls' },
          { label: '1080p', height: 1080, url: 'https://cdn.example/1080.m3u8', format: 'hls' },
        ],
      },
      payload: null,
    });
    expect(hls.map((q) => q.label)).toEqual(['Automático', '1080p', '720p']);
    expect(hls[0].readOnly).toBeUndefined();

    const single = normalizeCastQualityOptions({
      streams: [{ label: 'Full HD', height: 0, url: 'https://cdn.example/single.mp4', format: 'mp4' }],
      hlsParsedVariants: { masterUrl: '', variants: [] },
      payload: null,
    });
    expect(single).toHaveLength(1);
    expect(single[0].label).toBe('1080p');
    expect(single[0].height).toBe(1080);
    expect(single[0].readOnly).toBe(true);
  });

  it('builds subtitle choices with PT-BR priority, Placas/Sinais first, and kind/format badges', () => {
    const subs: SubtitleTrack[] = [
      {
        label: 'English',
        language: 'en',
        url: 'https://cdn.example/en.vtt',
        isDefault: false,
      },
      {
        label: 'Português (BR)',
        language: 'pt-BR',
        url: 'https://cdn.example/pt-full.srt',
        isDefault: true,
      },
      {
        label: 'Português (BR) - Signs & Songs',
        language: 'pt-BR',
        url: 'https://cdn.example/pt-signs.ass',
        isDefault: false,
      },
    ];

    const choices = buildCastSubtitleChoices({
      subtitles: subs,
      activeServerName: 'KojimaCDN',
    });

    expect(choices[0]).toMatchObject({ id: 'off', label: 'Desativada', disabled: true });
    expect(choices.slice(1).map((c) => c.label)).toEqual([
      'Português (BR) - Signs & Songs',
      'Português (BR)',
      'English',
    ]);
    expect(choices[1]).toMatchObject({
      isPriorityLanguage: true,
      kind: 'signs',
      kindBadgeLabel: 'Placas / Sinais',
      formatBadge: 'ASS',
    });
    expect(choices[2]).toMatchObject({
      isPriorityLanguage: true,
      kind: 'full',
      kindBadgeLabel: 'Completa',
      formatBadge: 'SRT',
    });
    expect(choices[3]).toMatchObject({
      isPriorityLanguage: false,
      kind: 'full',
      kindBadgeLabel: 'Completa',
      formatBadge: 'VTT',
    });
  });

  it('maps audio tones consistently and sorts provider servers by highest known quality', () => {
    expect(resolveCastAudioTone('DUB')).toBe('emerald');
    expect(resolveCastAudioTone('Português (Dublado)')).toBe('emerald');
    expect(resolveCastAudioTone('LEG')).toBe('sky');
    expect(resolveCastAudioTone('Japonês (Legendado)')).toBe('sky');
    expect(resolveCastAudioTone('MULTI')).toBe('amber');
    expect(resolveCastAudioTone('Áudio padrão')).toBe('slate');

    const options: PlayerOption[] = [
      {
        nume: '1',
        label: 'Zuplay',
        embedUrl: 'https://ex/1',
        providerKind: 'zuplay',
        sourceId: 'topanimes',
        sourceName: 'TopAnimes',
        audioType: 'LEG',
        qualityLabel: '720p',
      },
      {
        nume: '2',
        label: 'KojimaCDN',
        embedUrl: 'https://ex/2',
        providerKind: 'kojima',
        sourceId: 'topanimes',
        sourceName: 'TopAnimes',
        audioType: 'LEG',
        qualityLabel: '1080p',
      },
      {
        nume: '3',
        label: 'Ruplay',
        embedUrl: 'https://ex/3',
        providerKind: 'other',
        sourceId: 'topanimes',
        sourceName: 'TopAnimes',
        audioType: 'LEG',
      },
    ];
    const grouped = groupEpisodeServersByAudio(options, { activeOptionNume: '2' });
    const sorted = sortOrganizedServerOptionsByQuality(grouped.groups[0].providers[0].options);
    expect(sorted.map((item) => item.display.serverName)).toEqual(['KojimaCDN', 'Zuplay', 'Ruplay']);
  });

  it('builds a clean active cast config summary stripping raw provider prefixes', () => {
    const summary = buildCastActiveConfigSummary({
      activeServerOption: {
        nume: '4',
        label: 'Hinata Soul [LEG] - Full HD / HD / SD',
        embedUrl: 'https://hinata/4',
        providerKind: 'hinatasoul',
        sourceId: 'hinatasoul',
        sourceName: 'Hinata Soul',
        audioType: 'LEG',
        qualityLabel: '1080p',
      },
      activeQualityLabel: '1080p',
      activeAudioLabel: 'Japonês (Legendado)',
      activeSubtitle: null,
      subtitleEmptyHint: 'Legenda embutida no vídeo (hardsub)',
    });

    expect(summary).toEqual({
      serverLabel: 'Full HD / HD / SD',
      providerLabel: 'Hinata Soul',
      qualityLabel: '1080p',
      audioLabel: 'Japonês (Legendado)',
      audioTone: 'sky',
      subtitleLabel: 'Embutida',
    });
  });
});
