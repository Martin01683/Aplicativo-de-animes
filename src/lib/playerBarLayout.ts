import { formatLanguageShortCode } from './episodeServers';

/** The badge the compact Quality button draws for the resolution playing. */
export type QualityBadge = '4K' | '2K' | 'HD' | 'SD';

function badgeForHeight(height: number): QualityBadge | null {
  if (!Number.isFinite(height) || height <= 0) return null;
  if (height >= 2160) return '4K';
  if (height >= 1440) return '2K';
  if (height >= 720) return 'HD';
  return 'SD';
}

/**
 * Turns the quality label shown on the bar (1080p, Auto (720p), FHD, DVD...) into the badge of the
 * compact Quality button: 4K from 2160p, 2K from 1440p, HD from 720p to 1080p and SD below that.
 * Returns null when the resolution is not known (Auto, HLS, Unknown), so the bar draws the generic
 * quality icon instead.
 */
export function resolveQualityBadge(label: string | null | undefined): QualityBadge | null {
  const value = (label || '').trim();
  if (!value) return null;
  const height = value.match(/(\d{3,4})\s*p\b/i);
  if (height) return badgeForHeight(Number(height[1]));
  if (/\b(?:4k|uhd|2160)\b/i.test(value)) return '4K';
  if (/\b(?:2k|qhd|1440)\b/i.test(value)) return '2K';
  if (/\b(?:sdtv|sd|dvd(?:rip)?|ntsc|pal)\b/i.test(value)) return 'SD';
  if (/\b(?:fhd|full\s*hd|hd|hdtv|bluray|blu-ray)\b/i.test(value)) return 'HD';
  return null;
}

/**
 * The short language shown next to the Subtitles icon while a subtitle is on (PT, EN, JP...):
 * the base language only, so it stays short. Empty when the language is not known.
 */
export function subtitleBarLabel(language: string | null | undefined): string {
  const code = formatLanguageShortCode(language);
  if (!code) return '';
  return code.split('-')[0];
}

/**
 * How the player bar fits, from the widest to the narrowest. Each level is one step down from the
 * one before it: labels give way to icons first, then the -5s/+5s buttons leave (the arrow keys
 * and a double tap do the same), then Quality, Subtitles and Audio go into the gear menu, one at a
 * time and in that order.
 */
export type PlayerBarTier =
  | 'labels'
  | 'icons'
  | 'no-seek-buttons'
  | 'quality-in-gear'
  | 'subtitles-in-gear'
  | 'audio-in-gear';

export const PLAYER_BAR_TIERS: readonly PlayerBarTier[] = [
  'labels',
  'icons',
  'no-seek-buttons',
  'quality-in-gear',
  'subtitles-in-gear',
  'audio-in-gear',
];

export interface PlayerBarTierFlags {
  /** Episodes, Quality, Subtitles and Audio show their text next to (or instead of) the icon. */
  showLabels: boolean;
  /** The -5s and +5s buttons. */
  seekButtons: boolean;
  /** Which of the three buttons stay on the bar; the others are reached from the gear menu. */
  quality: boolean;
  subtitles: boolean;
  audio: boolean;
}

export function playerBarTierFlags(tier: PlayerBarTier): PlayerBarTierFlags {
  const index = PLAYER_BAR_TIERS.indexOf(tier);
  return {
    showLabels: index === 0,
    seekButtons: index < 2,
    quality: index < 3,
    subtitles: index < 4,
    audio: index < 5,
  };
}

/** The width of a bar button with its text and with its icon alone, in pixels. */
export interface PlayerBarButtonWidths {
  icon: number;
  label: number;
}

export interface PlayerBarWidths {
  /** The space between two buttons of the bar. */
  gap: number;
  /** Null when the bar has no such button (no episode list, no quality to choose). */
  episodes: PlayerBarButtonWidths | null;
  /** The -5s and +5s buttons together, with their gaps; null when not measured. */
  seekButtons?: number | null;
  quality: PlayerBarButtonWidths | null;
  subtitles: PlayerBarButtonWidths | null;
  audio: PlayerBarButtonWidths | null;
}

function labelExtra(button: PlayerBarButtonWidths | null): number {
  if (!button) return 0;
  return Math.max(0, button.label - button.icon);
}

function buttonCost(button: PlayerBarButtonWidths | null, gap: number): number {
  if (!button) return 0;
  return button.icon + gap;
}

/**
 * The extra width the bar needs to go one level up from `tier`, or null at the widest level.
 */
function costOfStepUp(tier: PlayerBarTier, widths: PlayerBarWidths): number | null {
  switch (tier) {
    case 'labels':
      return null;
    case 'icons':
      return (
        labelExtra(widths.episodes) +
        labelExtra(widths.quality) +
        labelExtra(widths.subtitles) +
        labelExtra(widths.audio)
      );
    case 'no-seek-buttons':
      return Math.max(0, widths.seekButtons ?? 0);
    case 'quality-in-gear':
      return buttonCost(widths.quality, widths.gap);
    case 'subtitles-in-gear':
      return buttonCost(widths.subtitles, widths.gap);
    case 'audio-in-gear':
      return buttonCost(widths.audio, widths.gap);
  }
}

/**
 * Picks the bar's next level from the room measured at the current one. `room` is the width left
 * free in the controls row: negative when the buttons overflow it. Steps one level down while it
 * overflows, and one level up only when the bigger level fits in the room left, so the bar does not
 * flicker between two levels. Called again after each change until it settles.
 */
export function nextPlayerBarTier(tier: PlayerBarTier, room: number, widths: PlayerBarWidths): PlayerBarTier {
  const index = PLAYER_BAR_TIERS.indexOf(tier);
  if (room < 0) {
    return PLAYER_BAR_TIERS[Math.min(index + 1, PLAYER_BAR_TIERS.length - 1)];
  }
  const cost = costOfStepUp(tier, widths);
  if (cost === null || index === 0) return tier;
  // The measured widths are rounded to whole pixels: a little slack keeps a level that fits
  // exactly from overflowing by a fraction of a pixel and stepping straight back down.
  return room >= cost + STEP_UP_SLACK_PX ? PLAYER_BAR_TIERS[index - 1] : tier;
}

const STEP_UP_SLACK_PX = 2;
