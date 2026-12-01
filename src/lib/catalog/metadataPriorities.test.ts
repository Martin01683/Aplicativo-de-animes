import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  buildLivePriorityViewModel,
  getSupportedDomainsForSource,
  hasCustomMetadataPriorities,
  hasHigherPrioritySource,
  isSourceActiveForDomain,
  METADATA_PRIORITY_RULES,
  reorderPriorityChain,
  resolveActivePriorityRules,
  sanitizeMetadataDisabledCapabilities,
  sanitizeMetadataPriorityOverrides,
  serializeMetadataPrioritiesKey,
  setSourceCapabilityEnabled,
  shouldSourceOverrideDomain,
  toggleSourceCapability,
  type MetadataPriorityRule,
} from './metadataPriorities.ts';
import {
  enrichDetailsWithMyAnimeListFallback,
  enrichDetailsWithMyAnimeListRating,
} from './providers/malProvider.ts';
import { enrichDetailsWithAniListMetadata } from './providers/anilistProvider.ts';
import type { HttpFetcher } from '../httpTypes.ts';
import type { AnimeDetails } from '../types.ts';

test('catalogDiscover is removed from METADATA_PRIORITY_RULES and legacy overrides are stripped safely', () => {
  const domainIds = METADATA_PRIORITY_RULES.map((r) => r.id);
  assert.deepEqual(domainIds, ['generalInfo', 'genres', 'ratings', 'tags', 'calendar']);
  assert.equal((domainIds as string[]).includes('catalogDiscover'), false);

  const sanitizedOverrides = sanitizeMetadataPriorityOverrides({
    catalogDiscover: ['providers', 'anilist'],
    ratings: ['anilist', 'myanimelist', 'providers'],
  });
  assert.deepEqual(sanitizedOverrides, {
    ratings: ['anilist', 'myanimelist', 'providers'],
  });

  const sanitizedDisabled = sanitizeMetadataDisabledCapabilities({
    anilist: ['catalogDiscover', 'tags'],
    providers: ['generalInfo'], // non-configurable fallback cannot be disabled via service toggles
    myanimelist: ['calendar', 'ratings'], // MAL doesn't support calendar -> stripped
  });
  assert.deepEqual(sanitizedDisabled, {
    anilist: ['tags'],
    myanimelist: ['ratings'],
  });
});

test('runtime precedence helpers enforce current METADATA_PRIORITY_RULES accurately', () => {
  // General info: TheTVDB > AniList > MyAnimeList > Providers
  assert.equal(hasHigherPrioritySource('generalInfo', 'anilist', ['thetvdb']), true);
  assert.equal(hasHigherPrioritySource('generalInfo', 'anilist', ['myanimelist']), false);
  assert.equal(hasHigherPrioritySource('generalInfo', 'myanimelist', ['anilist']), true);
  assert.equal(hasHigherPrioritySource('generalInfo', 'myanimelist', ['providers']), false);

  // Genres: AniList > TheTVDB > MyAnimeList > Providers
  assert.equal(shouldSourceOverrideDomain('genres', 'anilist', 'thetvdb'), true);
  assert.equal(shouldSourceOverrideDomain('genres', 'thetvdb', 'anilist'), false);
  assert.equal(shouldSourceOverrideDomain('genres', 'myanimelist', 'thetvdb'), false);
  assert.equal(shouldSourceOverrideDomain('genres', 'myanimelist', 'providers'), true);
  assert.equal(shouldSourceOverrideDomain('genres', 'myanimelist', undefined), true);

  // Ratings: MyAnimeList > AniList > Providers
  assert.equal(shouldSourceOverrideDomain('ratings', 'myanimelist', 'anilist'), true);
  assert.equal(shouldSourceOverrideDomain('ratings', 'anilist', 'myanimelist'), false);
  assert.equal(shouldSourceOverrideDomain('ratings', 'anilist', 'providers'), true);
  assert.equal(shouldSourceOverrideDomain('ratings', 'anilist', 'provider'), true);

  // Providers-first custom generalInfo order treats 'provider' and 'providers' identically
  const providersFirst = resolveActivePriorityRules({
    generalInfo: ['providers', 'thetvdb', 'anilist', 'myanimelist'],
  });
  assert.equal(
    hasHigherPrioritySource('generalInfo', 'thetvdb', ['providers'], providersFirst),
    true
  );
  assert.equal(
    hasHigherPrioritySource('generalInfo', 'anilist', ['provider'], providersFirst),
    true
  );
});

test('buildLivePriorityViewModel reflects live providers, custom TVDB key, test states, and per-service capabilities', () => {
  const vm = buildLivePriorityViewModel({
    enabledProviderNames: ['TopAnimes', 'HinataSoul'],
    hasCustomTvdbKey: true,
    serviceTestResults: {
      anilist: { ok: true, message: 'OK' },
      myanimelist: { ok: false, message: 'Timeout' },
    },
  });

  assert.equal(vm.chains.length, METADATA_PRIORITY_RULES.length);
  assert.equal(vm.hasCustomPriorities, false);
  assert.equal(vm.activeServicesCount, 4);
  assert.equal(vm.totalServicesCount, 4);

  const infoChain = vm.chains.find((c) => c.id === 'generalInfo');
  assert.ok(infoChain);
  assert.equal(infoChain.isReorderable, true);
  assert.equal(infoChain.isCustomized, false);
  assert.deepEqual(
    infoChain.steps.map((s) => `${s.rank}:${s.sourceId}:${s.roleLabel}`),
    [
      '1:thetvdb:Principal',
      '2:anilist:1º fallback',
      '3:myanimelist:2º fallback',
      '4:providers:3º fallback',
    ]
  );
  assert.equal(infoChain.steps[0].detail, 'chave própria');
  assert.equal(infoChain.steps[1].testStatus, 'ok');
  assert.equal(infoChain.steps[2].testStatus, 'error');
  assert.equal(infoChain.steps[3].label, 'Provedores com suporte');
  assert.equal(infoChain.steps[3].detail, undefined);
  assert.equal(infoChain.steps[3].inactive, false);

  const tagsChain = vm.chains.find((c) => c.id === 'tags');
  assert.equal(tagsChain?.isReorderable, false);

  const anilistSvc = vm.services.find((s) => s.id === 'anilist');
  assert.ok(anilistSvc);
  assert.deepEqual(
    anilistSvc.capabilities.map((c) => c.domainId),
    ['generalInfo', 'genres', 'ratings', 'tags']
  );
  assert.equal(anilistSvc.activeCapabilitiesCount, 4);
  assert.equal(anilistSvc.totalCapabilitiesCount, 4);
  assert.equal(
    anilistSvc.summary,
    'Suporte ativo: Informações gerais · Gêneros · Notas · Tags e spoilers'
  );

  const tvdbSvc = vm.services.find((s) => s.id === 'thetvdb');
  assert.deepEqual(
    tvdbSvc?.capabilities.map((c) => c.domainId),
    ['generalInfo', 'genres', 'calendar']
  );

  const malSvc = vm.services.find((s) => s.id === 'myanimelist');
  assert.deepEqual(
    malSvc?.capabilities.map((c) => c.domainId),
    ['generalInfo', 'genres', 'ratings']
  );

  const livechartSvc = vm.services.find((s) => s.id === 'livechart');
  assert.deepEqual(
    livechartSvc?.capabilities.map((c) => c.domainId),
    ['calendar']
  );

  const vmNoProviders = buildLivePriorityViewModel({
    enabledProviderNames: [],
  });
  const providersStep = vmNoProviders.chains[0].steps.find((s) => s.sourceId === 'providers');
  assert.equal(providersStep?.inactive, true);
  assert.equal(providersStep?.detail, 'nenhum ativo');
});

test('toggling a single capability off promotes the next active source in real time while preserving all other capabilities and rank on re-enable', () => {
  // User disables only "Notas" (ratings) on MyAnimeList
  const disabled = toggleSourceCapability(undefined, 'myanimelist', 'ratings');
  assert.deepEqual(disabled, { myanimelist: ['ratings'] });
  assert.equal(hasCustomMetadataPriorities(undefined, disabled), true);
  assert.equal(serializeMetadataPrioritiesKey(undefined, disabled), 'off:myanimelist=ratings');

  const activeRules = resolveActivePriorityRules(undefined, disabled);
  // Ratings automatically falls back to AniList > Providers
  assert.deepEqual(
    activeRules.find((r) => r.id === 'ratings')?.order,
    ['anilist', 'providers']
  );
  // MAL stays active for generalInfo and genres!
  assert.equal(isSourceActiveForDomain('ratings', 'myanimelist', activeRules), false);
  assert.equal(isSourceActiveForDomain('ratings', 'anilist', activeRules), true);
  assert.equal(isSourceActiveForDomain('generalInfo', 'myanimelist', activeRules), true);
  assert.equal(isSourceActiveForDomain('genres', 'myanimelist', activeRules), true);
  assert.equal(shouldSourceOverrideDomain('ratings', 'myanimelist', 'anilist', activeRules), false);
  assert.equal(shouldSourceOverrideDomain('ratings', 'anilist', 'providers', activeRules), true);

  // View model immediately promotes AniList to 1º in ratings & updates service capabilities
  const vm = buildLivePriorityViewModel({
    enabledProviderNames: ['TopAnimes'],
    disabledCapabilities: disabled,
  });
  assert.equal(vm.hasCustomPriorities, true);
  assert.equal(vm.disabledCapabilitiesCount, 1);

  const ratingsChain = vm.chains.find((c) => c.id === 'ratings');
  assert.ok(ratingsChain);
  assert.equal(ratingsChain.isCustomized, true);
  assert.equal(ratingsChain.disabledCount, 1);
  assert.deepEqual(
    ratingsChain.steps.map((s) => `${s.rank}:${s.sourceId}`),
    ['1:anilist', '2:providers']
  );

  const malSvc = vm.services.find((s) => s.id === 'myanimelist');
  assert.equal(malSvc?.activeCapabilitiesCount, 2);
  assert.equal(malSvc?.totalCapabilitiesCount, 3);
  const malRatingsCap = malSvc?.capabilities.find((c) => c.domainId === 'ratings');
  assert.equal(malRatingsCap?.enabled, false);
  assert.equal(malRatingsCap?.rank, null);

  const anilistSvc = vm.services.find((s) => s.id === 'anilist');
  const anilistRatingsCap = anilistSvc?.capabilities.find((c) => c.domainId === 'ratings');
  assert.equal(anilistRatingsCap?.enabled, true);
  assert.equal(anilistRatingsCap?.rank, 1);
  assert.equal(anilistRatingsCap?.isPrimary, true);

  // Re-enabling MAL ratings restores MAL back to 1º in ratings and cleans custom flag
  const reEnabled = toggleSourceCapability(disabled, 'myanimelist', 'ratings');
  assert.deepEqual(reEnabled, {});
  assert.equal(hasCustomMetadataPriorities(undefined, reEnabled), false);
  const restoredRules = resolveActivePriorityRules(undefined, reEnabled);
  assert.deepEqual(
    restoredRules.find((r) => r.id === 'ratings')?.order,
    ['myanimelist', 'anilist', 'providers']
  );
});

test('reordering active priority steps works cleanly even when another source in the same domain is disabled', () => {
  // Disable MyAnimeList for ratings -> visible steps are [anilist, providers]
  const disabled = setSourceCapabilityEnabled(undefined, 'myanimelist', 'ratings', false);
  // Drag providers (active index 1) ahead of anilist (active index 0)
  const overrides = reorderPriorityChain(undefined, 'ratings', 1, 0, disabled);
  assert.deepEqual(overrides.ratings, ['myanimelist', 'providers', 'anilist']);

  const activeWhileDisabled = resolveActivePriorityRules(overrides, disabled);
  assert.deepEqual(
    activeWhileDisabled.find((r) => r.id === 'ratings')?.order,
    ['providers', 'anilist']
  );

  // Re-enabling MAL preserves MAL at index 0 while keeping providers > anilist
  const afterReEnable = resolveActivePriorityRules(overrides, {});
  assert.deepEqual(
    afterReEnable.find((r) => r.id === 'ratings')?.order,
    ['myanimelist', 'providers', 'anilist']
  );
});

test('disabling all sources in a domain produces an empty active chain cleanly', () => {
  const disabled = setSourceCapabilityEnabled(undefined, 'anilist', 'tags', false);
  const vm = buildLivePriorityViewModel({
    enabledProviderNames: ['TopAnimes'],
    disabledCapabilities: disabled,
  });
  const tagsChain = vm.chains.find((c) => c.id === 'tags');
  assert.ok(tagsChain);
  assert.equal(tagsChain.steps.length, 0);
  assert.equal(tagsChain.isCustomized, true);
  assert.equal(tagsChain.isReorderable, false);
});

test('reorderPriorityChain and sanitizeMetadataPriorityOverrides update rules and auto-clean defaults', () => {
  // Move AniList (index 1) ahead of TheTVDB (index 0) in generalInfo
  const overrides1 = reorderPriorityChain(undefined, 'generalInfo', 1, 0);
  assert.deepEqual(overrides1.generalInfo, ['anilist', 'thetvdb', 'myanimelist', 'providers']);
  assert.equal(hasCustomMetadataPriorities(overrides1), true);
  assert.equal(
    serializeMetadataPrioritiesKey(overrides1),
    'generalInfo=anilist,thetvdb,myanimelist,providers'
  );

  // Runtime rules now place AniList ahead of TheTVDB
  const activeRules = resolveActivePriorityRules(overrides1);
  assert.equal(hasHigherPrioritySource('generalInfo', 'anilist', ['thetvdb'], activeRules), false);
  assert.equal(hasHigherPrioritySource('generalInfo', 'thetvdb', ['anilist'], activeRules), true);

  // View model reflects the live custom order immediately
  const vm = buildLivePriorityViewModel({
    enabledProviderNames: ['TopAnimes'],
    priorityOverrides: overrides1,
  });
  assert.equal(vm.hasCustomPriorities, true);
  const infoChain = vm.chains.find((c) => c.id === 'generalInfo');
  assert.equal(infoChain?.isCustomized, true);
  assert.deepEqual(
    infoChain?.steps.map((s) => s.sourceId),
    ['anilist', 'thetvdb', 'myanimelist', 'providers']
  );

  // Moving AniList back to index 1 cleans overrides back to empty
  const restored = reorderPriorityChain(overrides1, 'generalInfo', 0, 1);
  assert.deepEqual(restored, {});
  assert.equal(hasCustomMetadataPriorities(restored), false);
  assert.equal(serializeMetadataPrioritiesKey(restored), '');

  // Sanitizer drops unknown sources/domains and appends missing defaults
  const sanitized = sanitizeMetadataPriorityOverrides({
    ratings: ['anilist', 'invalid-source', 'anilist'],
    unknownDomain: ['anilist'],
    tags: ['thetvdb'],
  });
  assert.deepEqual(sanitized, {
    ratings: ['anilist', 'myanimelist', 'providers'],
  });
});

test('changing priority rules dynamically updates both precedence checks and UI view model', () => {
  const customRules: MetadataPriorityRule[] = [
    {
      id: 'generalInfo',
      label: 'Informações gerais',
      fieldsSummary: 'Teste dinâmico',
      order: ['anilist', 'thetvdb', 'providers'],
    },
    {
      id: 'genres',
      label: 'Gêneros',
      fieldsSummary: 'Teste dinâmico',
      order: ['thetvdb', 'anilist'],
    },
  ];

  assert.equal(hasHigherPrioritySource('generalInfo', 'anilist', ['thetvdb'], customRules), false);
  assert.equal(hasHigherPrioritySource('generalInfo', 'thetvdb', ['anilist'], customRules), true);
  assert.equal(shouldSourceOverrideDomain('genres', 'thetvdb', 'anilist', customRules), true);
  assert.deepEqual(
    getSupportedDomainsForSource('anilist', customRules).map((r) => r.id),
    ['generalInfo', 'genres']
  );

  const vm = buildLivePriorityViewModel({
    enabledProviderNames: ['TopAnimes'],
    rules: customRules,
  });
  // Only services present in `customRules` appear dynamically
  assert.deepEqual(
    vm.services.map((s) => s.id),
    ['thetvdb', 'anilist']
  );
  const anilistSvc = vm.services.find((s) => s.id === 'anilist');
  assert.ok(anilistSvc);
  assert.equal(anilistSvc.summary, 'Suporte ativo: Informações gerais · Gêneros');
  assert.equal(anilistSvc.roles[0].isPrimary, true);
  assert.equal(anilistSvc.roles[1].isPrimary, false);
});

test('runtime enrichment respects disabled capabilities end-to-end (MAL ratings off -> AniList rating wins; AniList tags off -> no tags)', async () => {
  let malFetched = false;
  const mockFetcher: HttpFetcher = async (url) => {
    if (url.includes('myanimelist.net')) {
      malFetched = true;
      return {
        ok: true,
        status: 200,
        finalUrl: url,
        body: '<span itemprop="ratingValue">9.10</span><span itemprop="genre">Action</span>',
      };
    }
    return { ok: false, status: 404, finalUrl: url, body: '' };
  };

  const baseDetails: AnimeDetails = {
    title: 'Frieren',
    url: 'https://topanimes.net/animes/frieren/',
    kind: 'anime',
    poster: 'https://example.com/p.jpg',
    backdrop: 'https://example.com/b.jpg',
    synopsis: 'Sinopse base',
    genres: ['Aventura'],
    genresSource: 'thetvdb',
    enrichmentSources: ['thetvdb'],
    externalIds: { malId: 52991, aniListId: 154587 },
    audioType: 'LEG',
    episodes: [],
  };

  // Disable MAL ratings + AniList tags
  const disabled = setSourceCapabilityEnabled(
    setSourceCapabilityEnabled(undefined, 'myanimelist', 'ratings', false),
    'anilist',
    'tags',
    false
  );
  const rules = resolveActivePriorityRules(undefined, disabled);

  const afterAniList = await enrichDetailsWithAniListMetadata(mockFetcher, baseDetails, {
    priorityRules: rules,
    preloadedAniList: {
      aniListId: 154587,
      malId: 52991,
      title: 'Sousou no Frieren',
      allTitles: ['Frieren'],
      poster: 'https://al.example/p.jpg',
      backdrop: 'https://al.example/b.jpg',
      synopsis: 'AniList synopsis',
      rating: '9.1',
      genres: ['Fantasia', 'Drama'],
      mediaTags: [{ name: 'Magic', label: 'Magia', rank: 90, isSpoiler: false }],
      kind: 'anime',
    },
  });

  // AniList supplied genres & rating, but omitted mediaTags because AniList tags are OFF
  assert.deepEqual(afterAniList.genres, ['Fantasia', 'Drama']);
  assert.equal(afterAniList.genresSource, 'anilist');
  assert.equal(afterAniList.rating, '9.1');
  assert.equal(afterAniList.ratingSource, 'anilist');
  assert.equal(afterAniList.mediaTags, undefined);

  // MAL rating enrichment must skip MAL completely because MAL ratings are OFF
  const afterMalRating = await enrichDetailsWithMyAnimeListRating(mockFetcher, afterAniList, {
    priorityRules: rules,
  });
  assert.equal(malFetched, false);
  assert.equal(afterMalRating.rating, '9.1');
  assert.equal(afterMalRating.ratingSource, 'anilist');

  // MAL fallback also must not override AniList rating
  const afterMalFallback = await enrichDetailsWithMyAnimeListFallback(mockFetcher, afterMalRating, {
    priorityRules: rules,
  });
  assert.equal(afterMalFallback.rating, '9.1');
  assert.equal(afterMalFallback.ratingSource, 'anilist');
});
