import type { PlayerProviderKind } from './types.ts';

const GENERIC_SERVER_LABEL_RE = /^servidor(?:\s+\d+|\s+principal)?$/i;

/**
 * Lightweight zero-dependency formatter for video server labels.
 * Kept separate from HTML parsers so UI chunks like EpisodeWorkspace
 * never pull cheerio (~300 KB) into the browser bundle.
 */
export function formatServerLabel(
  raw: string | undefined,
  fallback = 'Servidor',
  providerKind?: PlayerProviderKind
): string {
  const cleaned = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) {
    if (providerKind === 'abyss') return 'Aniplay';
    return fallback;
  }

  // Canonicalize truncated / case-variant TopAnimes labels (e.g. "ani", "anipla" -> "Aniplay")
  if (/^ani(?:p(?:l(?:a(?:y)?)?)?)?$/i.test(cleaned)) {
    return 'Aniplay';
  }
  if (
    providerKind === 'abyss' &&
    (/^(?:abyss(?:player|cdn)?)$/i.test(cleaned) || GENERIC_SERVER_LABEL_RE.test(cleaned))
  ) {
    return 'Aniplay';
  }
  if (/^zup(?:l(?:a(?:y)?)?)?$/i.test(cleaned)) {
    return 'Zuplay';
  }
  if (/^rup(?:l(?:a(?:y)?)?)?$/i.test(cleaned)) {
    return 'Ruplay';
  }
  if (/^vidstream(?:i(?:n(?:g)?)?)?$/i.test(cleaned)) {
    return 'Vidstreaming';
  }
  if (/^kojima(?:\s*cdn)?$/i.test(cleaned)) {
    return 'KojimaCDN';
  }
  if (/^oda(?:\s*cdn)?$/i.test(cleaned)) {
    return 'OdaCDN';
  }

  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}
