import { describe, expect, it } from 'vitest';
import {
  compileSafeReleaseRegex,
  evaluateCustomFormat,
  evaluateCustomFormats,
  exportCustomFormatToJson,
  importCustomFormatsFromJson,
} from './customFormats.ts';
import { parseReleaseTitle } from './releaseParser.ts';
import {
  IndexerFlags,
  LanguageId,
  QualitySource,
  ReleaseType,
  Resolution,
  type CustomFormat,
} from './types.ts';

describe('customFormats', () => {
  it('supports inline (?i)/(?-i) regex flags safely', () => {
    const ci = compileSafeReleaseRegex('(?i)\\b(10.?bit|hi10p?)\\b');
    expect(ci).not.toBeNull();
    expect(ci!.test('Anime [10Bit]')).toBe(true);

    const cs = compileSafeReleaseRegex('(?-i)\\bDual\\b');
    expect(cs).not.toBeNull();
    expect(cs!.test('Dual Audio')).toBe(true);
    expect(cs!.test('dual audio')).toBe(false);

    expect(compileSafeReleaseRegex('[unclosed')).toBeNull();
  });

  it('implements exact grouping: OR within same implementation, AND across implementations, required & negate', () => {
    const cf: CustomFormat = {
      id: 'cf-anime-tier',
      name: 'Anime Tier 01',
      includeCustomFormatWhenRenaming: false,
      specifications: [
        // Same implementation (ReleaseGroupSpecification) non-required => OR
        {
          name: 'SubsPlease',
          implementation: 'ReleaseGroupSpecification',
          negate: false,
          required: false,
          fields: { value: '^SubsPlease$' },
        },
        {
          name: 'Erai-raws',
          implementation: 'ReleaseGroupSpecification',
          negate: false,
          required: false,
          fields: { value: '^Erai-raws$' },
        },
        // Different implementation (ResolutionSpecification) => AND with above
        {
          name: '1080p',
          implementation: 'ResolutionSpecification',
          negate: false,
          required: true,
          fields: { value: Resolution.R1080p },
        },
        // Required negated title spec => must NOT contain CAM
        {
          name: 'Not CAM',
          implementation: 'ReleaseTitleSpecification',
          negate: true,
          required: true,
          fields: { value: '\\bCAM\\b' },
        },
      ],
    };

    const good = parseReleaseTitle('[Erai-raws] Frieren - 05 [1080p][WEB-DL].mkv');
    expect(evaluateCustomFormat(cf, { parsed: good, sizeBytes: 1_500_000_000, indexerFlags: 0 })).toBe(
      true
    );

    const wrongRes = parseReleaseTitle('[Erai-raws] Frieren - 05 [720p][WEB-DL].mkv');
    expect(
      evaluateCustomFormat(cf, { parsed: wrongRes, sizeBytes: 800_000_000, indexerFlags: 0 })
    ).toBe(false);

    const hasCam = parseReleaseTitle('[SubsPlease] Frieren - 05 [1080p][CAM].mkv');
    expect(
      evaluateCustomFormat(cf, { parsed: hasCam, sizeBytes: 1_500_000_000, indexerFlags: 0 })
    ).toBe(false);

    const wrongGroup = parseReleaseTitle('[RandomGroup] Frieren - 05 [1080p][WEB-DL].mkv');
    expect(
      evaluateCustomFormat(cf, { parsed: wrongGroup, sizeBytes: 1_500_000_000, indexerFlags: 0 })
    ).toBe(false);
  });

  it('evaluates LanguageSpecification with Original language and exceptLanguage + negate', () => {
    // "Not Original Language" pattern: value = Original (-2), exceptLanguage = true, negate = false
    // Matches if release contains any language OTHER than series original language (Japanese)
    const nonOriginal: CustomFormat = {
      id: 'cf-non-orig',
      name: 'Non-Original Language',
      includeCustomFormatWhenRenaming: false,
      specifications: [
        {
          name: 'Not Original',
          implementation: 'LanguageSpecification',
          negate: false,
          required: true,
          fields: { value: LanguageId.Original, exceptLanguage: true },
        },
      ],
    };

    const jpOnly = parseReleaseTitle('[SubsPlease] Frieren - 01 [1080p][Japanese].mkv');
    expect(
      evaluateCustomFormat(nonOriginal, {
        parsed: jpOnly,
        sizeBytes: 1_000_000_000,
        indexerFlags: 0,
        originalLanguageId: LanguageId.Japanese,
      })
    ).toBe(false);

    const ptbrDub = parseReleaseTitle('[AnimeBR] Frieren - 01 [1080p][PT-BR Dublado].mkv');
    expect(
      evaluateCustomFormat(nonOriginal, {
        parsed: ptbrDub,
        sizeBytes: 1_000_000_000,
        indexerFlags: 0,
        originalLanguageId: LanguageId.Japanese,
      })
    ).toBe(true);
  });

  it('evaluates Source, IndexerFlag, ReleaseType, and Size (binary GiB: > min and <= max)', () => {
    const cf: CustomFormat = {
      id: 'cf-bd-freeleech-pack',
      name: 'BD Freeleech Pack',
      includeCustomFormatWhenRenaming: true,
      specifications: [
        {
          name: 'Bluray',
          implementation: 'SourceSpecification',
          negate: false,
          required: true,
          fields: { value: QualitySource.Bluray },
        },
        {
          name: 'Freeleech',
          implementation: 'IndexerFlagSpecification',
          negate: false,
          required: true,
          fields: { value: IndexerFlags.Freeleech },
        },
        {
          name: 'Season Pack',
          implementation: 'ReleaseTypeSpecification',
          negate: false,
          required: true,
          fields: { value: ReleaseType.SeasonPack },
        },
        {
          name: 'Size 5-25 GB',
          implementation: 'SizeSpecification',
          negate: false,
          required: true,
          fields: { min: 5, max: 25 },
        },
      ],
    };

    const parsed = parseReleaseTitle('[Judas] Dandadan (Season 1) [BD 1080p][Dual Audio]');
    const gib = 1024 * 1024 * 1024;

    expect(
      evaluateCustomFormat(cf, {
        parsed,
        sizeBytes: 12 * gib,
        indexerFlags: IndexerFlags.Freeleech | IndexerFlags.Internal,
      })
    ).toBe(true);

    // Exact boundary check: size === min*GiB must be false (strict > min)
    expect(
      evaluateCustomFormat(cf, {
        parsed,
        sizeBytes: 5 * gib,
        indexerFlags: IndexerFlags.Freeleech,
      })
    ).toBe(false);

    // Exact boundary check: size === max*GiB must be true (<= max)
    expect(
      evaluateCustomFormat(cf, {
        parsed,
        sizeBytes: 25 * gib,
        indexerFlags: IndexerFlags.Freeleech,
      })
    ).toBe(true);
  });

  it('imports and exports standard community JSON format losslessly (both object and array fields)', () => {
    const communityJson = JSON.stringify({
      name: 'Anime Dual Audio',
      includeCustomFormatWhenRenaming: true,
      specifications: [
        {
          name: 'Dual Audio',
          implementation: 'ReleaseTitleSpecification',
          negate: false,
          required: true,
          fields: {
            value: '(?i)\\b(dual[-_. ]?audio|multi[-_. ]?audio)\\b',
          },
        },
        {
          name: 'Not Dub Only',
          implementation: 'LanguageSpecification',
          negate: false,
          required: false,
          fields: [
            { name: 'value', value: LanguageId.Japanese },
            { name: 'exceptLanguage', value: false },
          ],
        },
      ],
    });

    const imported = importCustomFormatsFromJson(communityJson);
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    expect(imported.formats).toHaveLength(1);
    expect(imported.formats[0].name).toBe('Anime Dual Audio');
    expect(imported.formats[0].includeCustomFormatWhenRenaming).toBe(true);
    expect(imported.formats[0].specifications[0].fields).toEqual({
      value: '(?i)\\b(dual[-_. ]?audio|multi[-_. ]?audio)\\b',
    });
    expect(imported.formats[0].specifications[1].fields).toEqual({
      value: LanguageId.Japanese,
      exceptLanguage: false,
    });

    const exported = JSON.parse(exportCustomFormatToJson(imported.formats[0])) as Record<
      string,
      unknown
    >;
    expect(exported.id).toBeUndefined();
    expect(exported.name).toBe('Anime Dual Audio');
    expect(exported.includeCustomFormatWhenRenaming).toBe(true);
    expect(Array.isArray(exported.specifications)).toBe(true);

    // Re-importing exported JSON succeeds identically
    const roundTrip = importCustomFormatsFromJson(JSON.stringify(exported));
    expect(roundTrip.ok).toBe(true);
    if (!roundTrip.ok) return;
    expect(roundTrip.formats[0].specifications).toEqual(imported.formats[0].specifications);
  });

  it('rejects malformed JSON or unknown specification implementations with clear errors', () => {
    expect(importCustomFormatsFromJson('{bad json').ok).toBe(false);
    expect(
      importCustomFormatsFromJson(
        JSON.stringify({
          name: 'Broken',
          specifications: [
            {
              name: 'Unknown',
              implementation: 'DoesNotExistSpecification',
              negate: false,
              required: true,
              fields: { value: 'x' },
            },
          ],
        })
      ).ok
    ).toBe(false);
  });

  it('returns matched custom formats sorted alphabetically with profile scores', () => {
    const formats: CustomFormat[] = [
      {
        id: 'cf-b',
        name: 'WEB-DL',
        includeCustomFormatWhenRenaming: false,
        specifications: [
          {
            name: 'WEB',
            implementation: 'SourceSpecification',
            negate: false,
            required: true,
            fields: { value: QualitySource.Web },
          },
        ],
      },
      {
        id: 'cf-a',
        name: '1080p',
        includeCustomFormatWhenRenaming: false,
        specifications: [
          {
            name: '1080p',
            implementation: 'ResolutionSpecification',
            negate: false,
            required: true,
            fields: { value: Resolution.R1080p },
          },
        ],
      },
    ];

    const parsed = parseReleaseTitle('[SubsPlease] Frieren - 01 (1080p) [WEB].mkv');
    const res = evaluateCustomFormats(
      formats,
      { parsed, sizeBytes: 1_200_000_000, indexerFlags: 0 },
      { 'cf-a': 100, 'cf-b': 250 }
    );
    expect(res.matched.map((m) => m.name)).toEqual(['1080p', 'WEB-DL']);
    expect(res.totalScore).toBe(350);
  });
});
