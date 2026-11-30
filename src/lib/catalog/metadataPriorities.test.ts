import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLivePriorityViewModel,
  hasCustomMetadataPriorities,
  hasHigherPrioritySource,
  METADATA_PRIORITY_RULES,
  reorderPriorityChain,
  resolveActivePriorityRules,
  sanitizeMetadataPriorityOverrides,
  serializeMetadataPrioritiesKey,
  shouldSourceOverrideDomain,
  type MetadataPriorityRule,
} from './metadataPriorities.ts';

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

test('buildLivePriorityViewModel reflects live providers, custom TVDB key, and test states', () => {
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
  assert.equal(
    anilistSvc.summary,
    'Suporte: Informações gerais · Gêneros · Notas · Tags e spoilers · Catálogo (Descobrir)'
  );
  assert.equal(/fallback/i.test(anilistSvc.summary), false);

  const vmNoProviders = buildLivePriorityViewModel({
    enabledProviderNames: [],
  });
  const providersStep = vmNoProviders.chains[0].steps.find((s) => s.sourceId === 'providers');
  assert.equal(providersStep?.inactive, true);
  assert.equal(providersStep?.detail, 'nenhum ativo');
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

  const vm = buildLivePriorityViewModel({
    enabledProviderNames: ['TopAnimes'],
    rules: customRules,
  });
  const anilistSvc = vm.services.find((s) => s.id === 'anilist');
  assert.ok(anilistSvc);
  assert.equal(anilistSvc.summary, 'Suporte: Informações gerais · Gêneros');
  assert.equal(anilistSvc.roles[0].isPrimary, true);
  assert.equal(anilistSvc.roles[1].isPrimary, false);
});
