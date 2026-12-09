import assert from 'node:assert/strict';
import { test } from 'vitest';
import type { CatalogMediaItem } from '../types';
import { applyVerifiedDiscoverAvailability } from './discoverAvailability';

function makeUncheckedItem(overrides: Partial<CatalogMediaItem> = {}): CatalogMediaItem {
  return {
    id: 'anilist-4224',
    title: 'Toradora!',
    url: 'anisync://anime/anilist/4224?t=Toradora!',
    kind: 'anime',
    poster: '',
    audioType: null,
    catalogSource: 'anilist',
    anilistStatus: 'FINISHED',
    providerAvailability: {
      available: false,
      hasLeg: false,
      hasDub: false,
      providerNames: [],
      unverified: true,
    },
    ...overrides,
  };
}

test('a card found on a provider opens the provider page and shows its audio', () => {
  const updated = applyVerifiedDiscoverAvailability(
    makeUncheckedItem(),
    {
      available: true,
      hasLeg: true,
      hasDub: false,
      legUrl: 'https://www.hinatasoul.com/animes/toradora',
      providerNames: ['Hinata Soul'],
    },
    'ALL'
  );
  assert.equal(updated.url, 'https://www.hinatasoul.com/animes/toradora');
  assert.equal(updated.audioType, 'LEG');
  assert.equal(updated.statusBadge, undefined);
  assert.equal(updated.sourceServerName, 'Hinata Soul');
  assert.equal(updated.providerAvailability?.available, true);
  assert.equal(updated.providerAvailability?.unverified, undefined);

  const airing = applyVerifiedDiscoverAvailability(
    makeUncheckedItem({ anilistStatus: 'RELEASING' }),
    {
      available: true,
      hasLeg: true,
      hasDub: true,
      legUrl: 'https://topanimes.org/animes/exemplo/',
      dubUrl: 'https://topanimes.org/animes/exemplo-dublado/',
      providerNames: ['TopAnimes'],
    },
    'DUB'
  );
  assert.equal(airing.url, 'https://topanimes.org/animes/exemplo-dublado/');
  assert.equal(airing.audioType, 'DUB');
  assert.equal(airing.statusBadge, 'Em exibição');
});

test('a card not found on any provider keeps its page and shows "Indisponível"', () => {
  const item = makeUncheckedItem();
  const updated = applyVerifiedDiscoverAvailability(
    item,
    { available: false, hasLeg: false, hasDub: false, providerNames: [] },
    'ALL'
  );
  assert.equal(updated.url, item.url);
  assert.equal(updated.audioType, null);
  assert.equal(updated.statusBadge, 'Indisponível');
  assert.equal(updated.providerAvailability?.unverified, undefined);
});
