import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  buildDefaultPriorityRules,
  buildLivePriorityViewModel,
  clearAllCustomFieldRules,
  createCustomFieldRule,
  formatGlobalDisableLockLabel,
  getDynamicCustomFieldDefinitions,
  getGlobalDisableBlockReasons,
  getSupportedDomainsForSource,
  hasCustomMetadataPriorities,
  hasHigherPrioritySource,
  isGlobalDisableBlocked,
  isLineDisableBlocked,
  isSourceActiveForDomain,
  METADATA_PRIORITY_RULES,
  METADATA_SOURCES,
  removeCustomFieldRule,
  reorderCustomFieldRule,
  reorderPriorityChain,
  resolveActivePriorityRules,
  resolveEffectiveFieldOrder,
  sanitizeMetadataConfig,
  sanitizeMetadataDisabledCapabilities,
  sanitizeMetadataPriorityOverrides,
  serializeMetadataPrioritiesKey,
  setSourceCapabilityEnabled,
  shouldSourceOverrideDomain,
  toggleCustomFieldRuleSource,
  toggleGlobalMetadataSource,
  toggleSourceCapability,
  type MetadataPriorityRule,
  type MetadataSourceRegistry,
} from './metadataPriorities.ts';
import {
  enrichDetailsWithMyAnimeListFallback,
  enrichDetailsWithMyAnimeListRating,
} from './providers/malProvider.ts';
import { enrichDetailsWithAniListMetadata } from './providers/anilistProvider.ts';
import type { HttpFetcher } from '../httpTypes.ts';
import type { AnimeDetails } from '../types.ts';

test('default groups and custom field menus are derived dynamically from METADATA_SOURCES.capabilities', () => {
  const domainIds = METADATA_PRIORITY_RULES.map((r) => r.id);
  assert.deepEqual(domainIds, ['generalInfo', 'genres', 'ratings', 'tags', 'calendar']);
  assert.equal((domainIds as string[]).includes('catalogDiscover'), false);

  // Calendar includes LiveChart, AniList (weekly airing schedule), and TheTVDB
  const calendarRule = METADATA_PRIORITY_RULES.find((r) => r.id === 'calendar');
  assert.deepEqual(calendarRule?.order, ['livechart', 'anilist', 'thetvdb']);

  // Custom fields derived dynamically from sources with >= 2 supporting sources
  const customFields = getDynamicCustomFieldDefinitions();
  assert.deepEqual(
    customFields.map((f) => f.id),
    [
      'title',
      'synopsis',
      'artwork',
      'seasonsAndEpisodes',
      'details',
      'specials',
      'episodeTitles',
    ]
  );

  // Provedores is always present in every field it supports and canDisable === false
  assert.equal(METADATA_SOURCES.providers.canDisable, false);
  for (const field of customFields) {
    assert.equal(field.supportedSources.includes('providers'), true);
  }

  // Legacy domains & invalid sources are stripped safely
  const sanitizedOverrides = sanitizeMetadataPriorityOverrides({
    catalogDiscover: ['providers', 'anilist'],
    ratings: ['anilist', 'myanimelist', 'providers'],
  });
  assert.deepEqual(sanitizedOverrides, {
    ratings: ['anilist', 'myanimelist', 'providers'],
  });

  const sanitizedDisabled = sanitizeMetadataDisabledCapabilities({
    anilist: ['catalogDiscover', 'tags'],
    providers: ['generalInfo'], // non-disableable mandatory fallback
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

test('dynamic essential-resource locks protect AniList, Calendar, and unlock automatically when another source covers the capability', () => {
  // 1. Default state: AniList is globally locked for Catálogo e Tags, while LiveChart & TheTVDB & MAL can be toggled off
  assert.deepEqual(getGlobalDisableBlockReasons('anilist'), ['Catálogo', 'Tags']);
  assert.equal(
    formatGlobalDisableLockLabel(getGlobalDisableBlockReasons('anilist'), false),
    'Obrigatória · Catálogo e Tags'
  );
  assert.equal(
    formatGlobalDisableLockLabel(getGlobalDisableBlockReasons('anilist'), true),
    'Obrigatória · Catálogo/Tags'
  );
  assert.equal(isGlobalDisableBlocked('anilist'), true);
  assert.equal(isGlobalDisableBlocked('livechart'), false);
  assert.equal(isGlobalDisableBlocked('thetvdb'), false);
  assert.equal(isGlobalDisableBlocked('myanimelist'), false);

  // AniList is blocked in Tags (sole source), but freely removable with × in Notas, Gêneros, Informações gerais, and Calendário
  assert.equal(isLineDisableBlocked('tags', 'anilist'), true);
  assert.equal(isLineDisableBlocked('ratings', 'anilist'), false);
  assert.equal(isLineDisableBlocked('genres', 'anilist'), false);
  assert.equal(isLineDisableBlocked('generalInfo', 'anilist'), false);
  assert.equal(isLineDisableBlocked('calendar', 'anilist'), false);

  // Provedores is NEVER removable on any line
  assert.equal(isLineDisableBlocked('generalInfo', 'providers'), true);
  assert.equal(isLineDisableBlocked('ratings', 'providers'), true);

  // 2. Disabling AniList on calendar makes LiveChart the ONLY weeklyCalendar source -> LiveChart locks dynamically!
  const anilistOffCalendar = {
    metadataDisabledCapabilities: { anilist: ['calendar' as const] },
  };
  assert.deepEqual(getGlobalDisableBlockReasons('livechart', anilistOffCalendar), ['Calendário']);
  assert.equal(
    formatGlobalDisableLockLabel(getGlobalDisableBlockReasons('livechart', anilistOffCalendar)),
    'Única fonte do Calendário'
  );
  assert.equal(isGlobalDisableBlocked('livechart', anilistOffCalendar), true);
  assert.equal(isLineDisableBlocked('calendar', 'livechart', anilistOffCalendar), true);
  // Attempting to disable LiveChart globally while locked is rejected
  assert.deepEqual(toggleGlobalMetadataSource(anilistOffCalendar, 'livechart'), []);

  // 3. Disabling LiveChart globally locks AniList on calendar (so AniList's × disappears on calendar too)
  const livechartGlobalOff = { metadataGlobalDisabledSources: ['livechart' as const] };
  assert.equal(isLineDisableBlocked('calendar', 'anilist', livechartGlobalOff), true);
  assert.deepEqual(getGlobalDisableBlockReasons('anilist', livechartGlobalOff), [
    'Catálogo',
    'Tags',
    'Calendário',
  ]);

  // 4. Extensibility: adding a hypothetical extra source supporting discoverCatalog + tags unlocks AniList automatically!
  const extendedRegistry: MetadataSourceRegistry = {
    ...METADATA_SOURCES,
    kitsu: {
      id: 'thetvdb', // typed as MetadataSourceId in registry map
      label: 'Kitsu',
      shortLabel: 'Kitsu',
      configurableService: true,
      canDisable: true,
      supportsTest: true,
      capabilities: ['discoverCatalog', 'tags'],
    },
  };
  assert.deepEqual(getGlobalDisableBlockReasons('anilist', {}, extendedRegistry), []);
  assert.equal(isGlobalDisableBlocked('anilist', {}, extendedRegistry), false);
});

test('3-level precedence (Global Toggle > Custom Field Rule > Default Group) and order preservation across global toggle', () => {
  // TheTVDB is moved to last & disabled on generalInfo, yet put 1st in a custom Synopsis rule -> TheTVDB wins for synopsis!
  const config = {
    metadataPriorities: {
      generalInfo: ['anilist', 'myanimelist', 'providers', 'thetvdb'] as const,
    },
    metadataDisabledCapabilities: {
      thetvdb: ['generalInfo' as const],
    },
    metadataFieldRules: {
      synopsis: {
        order: ['thetvdb', 'anilist', 'myanimelist', 'providers'] as const,
      },
    },
  };

  assert.deepEqual(
    resolveEffectiveFieldOrder('title', {
      metadataPriorities: { generalInfo: [...config.metadataPriorities.generalInfo] },
      metadataDisabledCapabilities: config.metadataDisabledCapabilities,
      metadataFieldRules: {
        synopsis: { order: [...config.metadataFieldRules.synopsis.order] },
      },
    }),
    ['anilist', 'myanimelist', 'providers']
  );

  assert.deepEqual(
    resolveEffectiveFieldOrder('synopsis', {
      metadataPriorities: { generalInfo: [...config.metadataPriorities.generalInfo] },
      metadataDisabledCapabilities: config.metadataDisabledCapabilities,
      metadataFieldRules: {
        synopsis: { order: [...config.metadataFieldRules.synopsis.order] },
      },
    }),
    ['thetvdb', 'anilist', 'myanimelist', 'providers']
  );

  // Turning TheTVDB OFF globally overrides BOTH generalInfo AND the custom synopsis rule, while preserving its saved slot!
  const withGlobalOff = {
    metadataPriorities: { generalInfo: [...config.metadataPriorities.generalInfo] },
    metadataDisabledCapabilities: config.metadataDisabledCapabilities,
    metadataGlobalDisabledSources: ['thetvdb' as const],
    metadataFieldRules: {
      synopsis: { order: [...config.metadataFieldRules.synopsis.order] },
    },
  };
  assert.deepEqual(resolveEffectiveFieldOrder('synopsis', withGlobalOff), [
    'anilist',
    'myanimelist',
    'providers',
  ]);

  const vmOff = buildLivePriorityViewModel({
    enabledProviderNames: ['TopAnimes'],
    priorityOverrides: withGlobalOff.metadataPriorities,
    disabledCapabilities: withGlobalOff.metadataDisabledCapabilities,
    globalDisabledSources: withGlobalOff.metadataGlobalDisabledSources,
    fieldRules: withGlobalOff.metadataFieldRules,
  });
  const synopsisCard = vmOff.customRules.find((r) => r.fieldId === 'synopsis');
  assert.ok(synopsisCard);
  // TheTVDB remains at slot 0 (dimmed, rank null) while AniList takes effective 1º
  assert.equal(synopsisCard.steps[0].sourceId, 'thetvdb');
  assert.equal(synopsisCard.steps[0].isGloballyDisabled, true);
  assert.equal(synopsisCard.steps[0].rank, null);
  assert.equal(synopsisCard.steps[1].sourceId, 'anilist');
  assert.equal(synopsisCard.steps[1].rank, 1);
  assert.equal(synopsisCard.steps[1].isPrimaryActive, true);

  // Toggling TheTVDB back ON restores its original 1º slot cleanly
  const backOn = toggleGlobalMetadataSource(withGlobalOff, 'thetvdb');
  assert.deepEqual(backOn, []);
  assert.deepEqual(
    resolveEffectiveFieldOrder('synopsis', {
      ...withGlobalOff,
      metadataGlobalDisabledSources: backOn,
    }),
    ['thetvdb', 'anilist', 'myanimelist', 'providers']
  );
});

test('custom field rules inherit parent order, always include Provedores without removal, and Apagar todas leaves defaults intact', () => {
  const customGeneral = {
    metadataPriorities: {
      generalInfo: ['anilist', 'thetvdb', 'providers', 'myanimelist'] as const,
    },
  };

  // Create Synopsis rule -> inherits AniList > TheTVDB > Provedores > MyAnimeList
  const created = createCustomFieldRule(
    { metadataPriorities: { generalInfo: [...customGeneral.metadataPriorities.generalInfo] } },
    'synopsis'
  );
  assert.deepEqual(created.synopsis?.order, ['anilist', 'thetvdb', 'providers', 'myanimelist']);

  // Create Specials rule -> inherits parent order filtered to supported sources (AniList, TheTVDB, Provedores)
  const createdTwo = createCustomFieldRule(
    {
      metadataPriorities: { generalInfo: [...customGeneral.metadataPriorities.generalInfo] },
      metadataFieldRules: created,
    },
    'specials'
  );
  assert.deepEqual(createdTwo.specials?.order, ['anilist', 'thetvdb', 'providers']);

  // Provedores can be freely reordered to 1º in custom rule, but NEVER disabled
  const reordered = reorderCustomFieldRule({ metadataFieldRules: createdTwo }, 'synopsis', 2, 0);
  assert.deepEqual(reordered.synopsis?.order, ['providers', 'anilist', 'thetvdb', 'myanimelist']);
  const triedDisableProviders = toggleCustomFieldRuleSource(
    { metadataFieldRules: reordered },
    'synopsis',
    'providers'
  );
  assert.equal(triedDisableProviders.synopsis?.disabledSources, undefined);

  // External source can be disabled in custom rule and re-enabled
  const malDisabledInRule = toggleCustomFieldRuleSource(
    { metadataFieldRules: reordered },
    'synopsis',
    'myanimelist'
  );
  assert.deepEqual(malDisabledInRule.synopsis?.disabledSources, ['myanimelist']);

  // Removing single rule only deletes that field
  const afterSingleRemove = removeCustomFieldRule(malDisabledInRule, 'specials');
  assert.ok(afterSingleRemove.synopsis);
  assert.equal(afterSingleRemove.specials, undefined);

  // Clear all custom rules returns {} without touching parent overrides
  assert.deepEqual(clearAllCustomFieldRules(), {});
});

test('sanitizeMetadataConfig recovers defensively from corrupt/legacy backups with zero essential sources', () => {
  const recovered = sanitizeMetadataConfig({
    metadataGlobalDisabledSources: ['anilist', 'livechart', 'thetvdb', 'myanimelist'],
    metadataDisabledCapabilities: {
      anilist: ['tags', 'calendar'],
      livechart: ['calendar'],
      thetvdb: ['calendar'],
      providers: ['generalInfo'],
    },
    metadataFieldRules: {
      synopsis: {
        order: ['thetvdb'], // missing other supported sources -> auto-appended
        disabledSources: ['thetvdb', 'anilist', 'myanimelist'],
      },
    },
  });

  // AniList must be recovered globally (Catálogo + Tags) and on Tags
  assert.equal(recovered.metadataGlobalDisabledSources.includes('anilist'), false);
  assert.equal(recovered.metadataDisabledCapabilities.anilist?.includes('tags') ?? false, false);
  // Providers is never in disabledCapabilities
  assert.equal(recovered.metadataDisabledCapabilities.providers, undefined);
  // Weekly calendar must have >= 1 active source
  assert.ok(resolveEffectiveFieldOrder('weeklyCalendar', recovered).length >= 1);
  // Synopsis rule must still have providers active and all supported sources present
  assert.equal(recovered.metadataFieldRules.synopsis?.order.includes('providers'), true);
  assert.ok(resolveEffectiveFieldOrder('synopsis', recovered).length >= 1);
});

test('buildLivePriorityViewModel uses PT-BR labels (zero fallback/off), fastest badge, locks, and inheritance note', () => {
  const vm = buildLivePriorityViewModel({
    enabledProviderNames: ['TopAnimes', 'HinataSoul'],
    serviceTestResults: {
      thetvdb: { ok: true, statusCode: 200, latencyMs: 57, message: 'OK · HTTP 200' },
      livechart: { ok: true, statusCode: 200, latencyMs: 88, message: 'OK · HTTP 200' },
      anilist: { ok: true, statusCode: 200, latencyMs: 112, message: 'OK · HTTP 200' },
      myanimelist: { ok: false, statusCode: 504, latencyMs: 9000, message: 'Erro · Tempo esgotado (504)' },
    },
    fieldRules: {
      synopsis: { order: ['thetvdb', 'anilist', 'myanimelist', 'providers'] },
      artwork: { order: ['anilist', 'thetvdb', 'myanimelist', 'providers'] },
    },
  });

  assert.equal(vm.chains.length, METADATA_PRIORITY_RULES.length);
  assert.equal(vm.hasCustomPriorities, true);
  assert.equal(vm.activeServicesCount, 4);
  assert.equal(vm.totalServicesCount, 4);
  assert.equal(vm.customRulesCount, 2);
  assert.equal(vm.sidebarSummary, '4 fontes · 2 regras próprias');

  const infoChain = vm.chains.find((c) => c.id === 'generalInfo');
  assert.ok(infoChain);
  assert.equal(infoChain.inheritanceNote, 'Sinopse e Capas usam regra própria');
  assert.deepEqual(
    infoChain.steps.map((s) => `${s.rank}:${s.sourceId}:${s.roleLabel}`),
    [
      '1:thetvdb:Principal',
      '2:anilist:1ª reserva',
      '3:myanimelist:2ª reserva',
      '4:providers:3ª reserva',
    ]
  );
  // Zero English "fallback" in UI labels
  assert.equal(
    infoChain.steps.some((s) => /fallback/i.test(s.roleLabel)),
    false
  );
  assert.equal(infoChain.steps[0].testStatus, 'ok');
  assert.equal(infoChain.steps[2].testStatus, 'error');
  assert.equal(infoChain.steps[3].label, 'Provedores');
  assert.equal(infoChain.steps[3].canRemoveFromLine, false);

  const tvdbSvc = vm.services.find((s) => s.id === 'thetvdb');
  const anilistSvc = vm.services.find((s) => s.id === 'anilist');
  const malSvc = vm.services.find((s) => s.id === 'myanimelist');
  assert.equal(tvdbSvc?.isFastest, true);
  assert.equal(anilistSvc?.isFastest, false);
  assert.equal(anilistSvc?.globalLockLabel, 'Obrigatória · Catálogo e Tags');
  assert.equal(anilistSvc?.globalLockLabelCompact, 'Obrigatória · Catálogo/Tags');
  assert.equal(malSvc?.testStatus, 'error');
  assert.equal(malSvc?.errorMessage, 'Erro · Tempo esgotado (504)');

  // Available vs configured custom fields
  assert.deepEqual(
    vm.configuredCustomFields.map((f) => f.fieldId),
    ['synopsis', 'artwork']
  );
  assert.equal(
    vm.availableCustomFields.some((f) => f.fieldId === 'synopsis'),
    false
  );

  // Clean pre-test state has undefined testStatus (no dot before testing)
  const vmClean = buildLivePriorityViewModel({ enabledProviderNames: ['TopAnimes'] });
  assert.equal(vmClean.sidebarSummary, 'Ordem padrão · 4 fontes');
  assert.equal(
    vmClean.services.every((s) => s.testStatus === undefined && !s.isFastest),
    true
  );
});

test('toggling a single capability off promotes the next active source in real time while preserving rank on re-enable', () => {
  const disabled = toggleSourceCapability(undefined, 'myanimelist', 'ratings');
  assert.deepEqual(disabled, { myanimelist: ['ratings'] });
  assert.equal(hasCustomMetadataPriorities(undefined, disabled), true);
  assert.equal(serializeMetadataPrioritiesKey(undefined, disabled), 'off:myanimelist=ratings');

  const activeRules = resolveActivePriorityRules(undefined, disabled);
  assert.deepEqual(
    activeRules.find((r) => r.id === 'ratings')?.order,
    ['anilist', 'providers']
  );
  assert.equal(isSourceActiveForDomain('ratings', 'myanimelist', activeRules), false);
  assert.equal(isSourceActiveForDomain('ratings', 'anilist', activeRules), true);
  assert.equal(isSourceActiveForDomain('generalInfo', 'myanimelist', activeRules), true);

  const vm = buildLivePriorityViewModel({
    enabledProviderNames: ['TopAnimes'],
    disabledCapabilities: disabled,
  });
  const ratingsChain = vm.chains.find((c) => c.id === 'ratings');
  assert.ok(ratingsChain);
  assert.equal(ratingsChain.isCustomized, true);
  assert.deepEqual(
    ratingsChain.steps.map((s) => `${s.rank}:${s.sourceId}`),
    ['1:anilist', '2:providers']
  );
  assert.deepEqual(
    ratingsChain.lineDisabledSources.map((s) => s.sourceId),
    ['myanimelist']
  );

  const reEnabled = toggleSourceCapability(disabled, 'myanimelist', 'ratings');
  assert.deepEqual(reEnabled, {});
  assert.equal(hasCustomMetadataPriorities(undefined, reEnabled), false);
});

test('reordering active priority steps works cleanly even when another source in the same domain is disabled', () => {
  const disabled = setSourceCapabilityEnabled(undefined, 'myanimelist', 'ratings', false);
  const overrides = reorderPriorityChain(undefined, 'ratings', 1, 0, disabled);
  assert.deepEqual(overrides.ratings, ['myanimelist', 'providers', 'anilist']);

  const activeWhileDisabled = resolveActivePriorityRules(overrides, disabled);
  assert.deepEqual(
    activeWhileDisabled.find((r) => r.id === 'ratings')?.order,
    ['providers', 'anilist']
  );
});

test('trying to disable the sole source of an essential domain (AniList on tags) is blocked cleanly', () => {
  const disabled = setSourceCapabilityEnabled(undefined, 'anilist', 'tags', false);
  assert.deepEqual(disabled, {});
  const vm = buildLivePriorityViewModel({
    enabledProviderNames: ['TopAnimes'],
    disabledCapabilities: disabled,
  });
  const tagsChain = vm.chains.find((c) => c.id === 'tags');
  assert.ok(tagsChain);
  assert.equal(tagsChain.steps.length, 1);
  assert.equal(tagsChain.steps[0].canRemoveFromLine, false);
});

test('reorderPriorityChain and sanitizeMetadataPriorityOverrides update rules and auto-clean defaults', () => {
  const overrides1 = reorderPriorityChain(undefined, 'generalInfo', 1, 0);
  assert.deepEqual(overrides1.generalInfo, ['anilist', 'thetvdb', 'myanimelist', 'providers']);
  assert.equal(hasCustomMetadataPriorities(overrides1), true);
  assert.equal(
    serializeMetadataPrioritiesKey(overrides1),
    'generalInfo=anilist,thetvdb,myanimelist,providers'
  );

  const restored = reorderPriorityChain(overrides1, 'generalInfo', 0, 1);
  assert.deepEqual(restored, {});
  assert.equal(hasCustomMetadataPriorities(restored), false);
  assert.equal(serializeMetadataPrioritiesKey(restored), '');

  const sanitized = sanitizeMetadataPriorityOverrides({
    ratings: ['anilist', 'invalid-source', 'anilist'],
    unknownDomain: ['anilist'],
    tags: ['thetvdb'],
  });
  assert.deepEqual(sanitized, {
    ratings: ['anilist', 'myanimelist', 'providers'],
  });
});

test('buildDefaultPriorityRules reflects dynamic registry updates', () => {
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
  assert.equal(buildDefaultPriorityRules(METADATA_SOURCES).length, 5);
});

test('runtime enrichment respects disabled capabilities end-to-end (MAL ratings off -> AniList rating wins)', async () => {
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

  const disabled = setSourceCapabilityEnabled(undefined, 'myanimelist', 'ratings', false);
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

  assert.deepEqual(afterAniList.genres, ['Fantasia', 'Drama']);
  assert.equal(afterAniList.genresSource, 'anilist');
  assert.equal(afterAniList.rating, '9.1');
  assert.equal(afterAniList.ratingSource, 'anilist');
  assert.equal(afterAniList.mediaTags?.length, 1);

  const afterMalRating = await enrichDetailsWithMyAnimeListRating(mockFetcher, afterAniList, {
    priorityRules: rules,
  });
  assert.equal(malFetched, false);
  assert.equal(afterMalRating.rating, '9.1');
  assert.equal(afterMalRating.ratingSource, 'anilist');

  const afterMalFallback = await enrichDetailsWithMyAnimeListFallback(mockFetcher, afterMalRating, {
    priorityRules: rules,
  });
  assert.equal(afterMalFallback.rating, '9.1');
  assert.equal(afterMalFallback.ratingSource, 'anilist');
});
