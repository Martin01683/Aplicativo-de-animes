import { describe, expect, it } from 'vitest';
import {
  nextPlayerBarTier,
  playerBarTierFlags,
  resolveQualityBadge,
  subtitleBarLabel,
  type PlayerBarWidths,
} from './playerBarLayout';

describe('resolveQualityBadge', () => {
  it('names 2160p and above 4K', () => {
    expect(resolveQualityBadge('2160p')).toBe('4K');
    expect(resolveQualityBadge('4320p')).toBe('4K');
    expect(resolveQualityBadge('4K')).toBe('4K');
    expect(resolveQualityBadge('UHD')).toBe('4K');
  });

  it('names 1440p 2K', () => {
    expect(resolveQualityBadge('1440p')).toBe('2K');
    expect(resolveQualityBadge('QHD')).toBe('2K');
    expect(resolveQualityBadge('2K')).toBe('2K');
  });

  it('names 720p to 1080p HD', () => {
    expect(resolveQualityBadge('720p')).toBe('HD');
    expect(resolveQualityBadge('1080p')).toBe('HD');
    expect(resolveQualityBadge('FHD')).toBe('HD');
    expect(resolveQualityBadge('Full HD')).toBe('HD');
    expect(resolveQualityBadge('HD')).toBe('HD');
    expect(resolveQualityBadge('WEBDL-1080p')).toBe('HD');
  });

  it('names everything below 720p SD', () => {
    expect(resolveQualityBadge('576p')).toBe('SD');
    expect(resolveQualityBadge('480p')).toBe('SD');
    expect(resolveQualityBadge('360p')).toBe('SD');
    expect(resolveQualityBadge('SDTV')).toBe('SD');
    expect(resolveQualityBadge('DVD')).toBe('SD');
    expect(resolveQualityBadge('SD')).toBe('SD');
  });

  it('uses the resolution playing in Auto', () => {
    expect(resolveQualityBadge('Auto (720p)')).toBe('HD');
    expect(resolveQualityBadge('Automático · 1080p')).toBe('HD');
  });

  it('has no badge when the resolution is unknown', () => {
    expect(resolveQualityBadge('Auto')).toBeNull();
    expect(resolveQualityBadge('HLS')).toBeNull();
    expect(resolveQualityBadge('Unknown')).toBeNull();
    expect(resolveQualityBadge('')).toBeNull();
    expect(resolveQualityBadge(undefined)).toBeNull();
  });
});

describe('subtitleBarLabel', () => {
  it('shows the language of the subtitle that is on', () => {
    expect(subtitleBarLabel('pt-BR')).toBe('PT');
    expect(subtitleBarLabel('Português (Brasil)')).toBe('PT');
    expect(subtitleBarLabel('English')).toBe('EN');
  });

  it('shows nothing for an unknown language', () => {
    expect(subtitleBarLabel('Legenda 1')).toBe('');
    expect(subtitleBarLabel(undefined)).toBe('');
  });
});

describe('playerBarTierFlags', () => {
  it('drops the labels, then -5s/+5s, then sends Qualidade, Legendas and Áudio to the gear', () => {
    const all = { showLabels: true, seekButtons: true, quality: true, subtitles: true, audio: true };
    expect(playerBarTierFlags('labels')).toEqual(all);
    expect(playerBarTierFlags('icons')).toEqual({ ...all, showLabels: false });
    expect(playerBarTierFlags('no-seek-buttons')).toEqual({
      ...all,
      showLabels: false,
      seekButtons: false,
    });
    expect(playerBarTierFlags('quality-in-gear')).toEqual({
      showLabels: false,
      seekButtons: false,
      quality: false,
      subtitles: true,
      audio: true,
    });
    expect(playerBarTierFlags('subtitles-in-gear')).toEqual({
      showLabels: false,
      seekButtons: false,
      quality: false,
      subtitles: false,
      audio: true,
    });
    expect(playerBarTierFlags('audio-in-gear')).toEqual({
      showLabels: false,
      seekButtons: false,
      quality: false,
      subtitles: false,
      audio: false,
    });
  });
});

describe('nextPlayerBarTier', () => {
  const widths: PlayerBarWidths = {
    gap: 2,
    seekButtons: 112,
    episodes: { icon: 26, label: 84 },
    quality: { icon: 28, label: 46 },
    subtitles: { icon: 28, label: 50 },
    audio: { icon: 28, label: 56 },
  };

  it('steps one level down while the bar overflows', () => {
    expect(nextPlayerBarTier('labels', -1, widths)).toBe('icons');
    expect(nextPlayerBarTier('icons', -10, widths)).toBe('no-seek-buttons');
    expect(nextPlayerBarTier('no-seek-buttons', -10, widths)).toBe('quality-in-gear');
    expect(nextPlayerBarTier('quality-in-gear', -3, widths)).toBe('subtitles-in-gear');
    expect(nextPlayerBarTier('subtitles-in-gear', -3, widths)).toBe('audio-in-gear');
    expect(nextPlayerBarTier('audio-in-gear', -50, widths)).toBe('audio-in-gear');
  });

  it('steps one level up only when the bigger level fits', () => {
    // Labels cost (84-26)+(46-28)+(50-28)+(56-28) = 126 px more than icons.
    expect(nextPlayerBarTier('icons', 125, widths)).toBe('icons');
    expect(nextPlayerBarTier('icons', 130, widths)).toBe('labels');
    // Bringing a button back costs its icon and a gap.
    expect(nextPlayerBarTier('quality-in-gear', 20, widths)).toBe('quality-in-gear');
    expect(nextPlayerBarTier('quality-in-gear', 40, widths)).toBe('no-seek-buttons');
    // The -5s/+5s buttons come back only with room for both.
    expect(nextPlayerBarTier('no-seek-buttons', 100, widths)).toBe('no-seek-buttons');
    expect(nextPlayerBarTier('no-seek-buttons', 120, widths)).toBe('icons');
    // Where the bar never shows them (a phone), they cost nothing.
    expect(nextPlayerBarTier('no-seek-buttons', 5, { ...widths, seekButtons: 0 })).toBe('icons');
    expect(nextPlayerBarTier('audio-in-gear', 40, widths)).toBe('subtitles-in-gear');
  });

  it('stays where it is when it fits without room for more', () => {
    expect(nextPlayerBarTier('labels', 0, widths)).toBe('labels');
    expect(nextPlayerBarTier('subtitles-in-gear', 5, widths)).toBe('subtitles-in-gear');
  });

  it('skips the cost of a button the bar does not have', () => {
    const noQuality: PlayerBarWidths = { ...widths, quality: null };
    expect(nextPlayerBarTier('quality-in-gear', 3, noQuality)).toBe('no-seek-buttons');
  });

  it('never moves when nothing was measured (no layout, as in tests)', () => {
    const zero: PlayerBarWidths = {
      gap: 0,
      episodes: { icon: 0, label: 0 },
      quality: { icon: 0, label: 0 },
      subtitles: { icon: 0, label: 0 },
      audio: { icon: 0, label: 0 },
    };
    expect(nextPlayerBarTier('labels', 0, zero)).toBe('labels');
  });
});
