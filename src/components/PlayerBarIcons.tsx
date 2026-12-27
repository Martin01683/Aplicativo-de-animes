import type { QualityBadge } from '../lib/playerBarLayout';

interface IconProps {
  className?: string;
}

/**
 * The app's subtitles icon (the same drawing as the Android player's): a rounded screen with two
 * lines of text, without the letters CC. Drawn like the lucide icons around it.
 */
export function SubtitlesIcon({ className }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <path d="M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z" />
      <path d="M7 13h4M15 13h2M7 16h2M13 16h4" />
    </svg>
  );
}

/**
 * The compact Quality button's badge: 4K, 2K, HD or SD in a thin white rounded outline, in the
 * same weight as the bar's icons.
 */
export function QualityBadgeIcon({ badge, className }: IconProps & { badge: QualityBadge }) {
  return (
    <svg
      viewBox="0 0 26 18"
      fill="none"
      className={className}
      aria-hidden="true"
      focusable="false"
      data-quality-badge={badge}
    >
      <rect x="1" y="1" width="24" height="16" rx="3.5" stroke="currentColor" strokeWidth={1.5} />
      <text
        x="13"
        y="9.4"
        textAnchor="middle"
        dominantBaseline="central"
        fill="currentColor"
        fontSize="9.5"
        fontWeight={700}
        fontFamily="ui-sans-serif, system-ui, sans-serif"
        letterSpacing="0.3"
      >
        {badge}
      </text>
    </svg>
  );
}
