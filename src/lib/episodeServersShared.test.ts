import { describe, expect, it } from 'vitest';
import { matchPendingAudioTrack, resolveEpisodeFallbackAudio } from './episodeServers';

describe('resolveEpisodeFallbackAudio', () => {
  it('prefers the episode audio, then the series audio, then the page metadata', () => {
    expect(
      resolveEpisodeFallbackAudio({
        episodeAudioType: 'LEG',
        seriesAudioType: 'DUB',
        url: 'https://topanimes.net/episodio/x-dublado-1',
      })
    ).toBe('LEG');
    expect(
      resolveEpisodeFallbackAudio({ seriesAudioType: 'DUB', url: 'https://topanimes.net/episodio/x-1' })
    ).toBe('DUB');
    expect(resolveEpisodeFallbackAudio({ url: 'https://topanimes.net/episodio/x-dublado-1' })).toBe('DUB');
    expect(resolveEpisodeFallbackAudio({ url: 'https://topanimes.net/episodio/x-1' })).toBe('LEG');
  });
});

describe('matchPendingAudioTrack', () => {
  const tracks = [
    { id: '1', label: 'Japonês', language: 'jpn' },
    { id: '2', label: 'Português (Brasil)', language: 'por' },
  ];

  it('matches by id first, then by language key', () => {
    expect(matchPendingAudioTrack(tracks, { trackId: '1' })?.id).toBe('1');
    expect(matchPendingAudioTrack(tracks, { trackId: 'pt-BR', languageKey: 'PT' })?.id).toBe('2');
    expect(matchPendingAudioTrack(tracks, { languageKey: 'EN' })).toBeUndefined();
  });
});
