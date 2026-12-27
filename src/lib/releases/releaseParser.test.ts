import { describe, expect, it } from 'vitest';
import { parseReleaseTitle } from './releaseParser.ts';
import { LanguageId, QualityId, QualitySource, ReleaseType, Resolution } from './types.ts';

describe('releaseParser', () => {
  it('parses standard fansub anime single episode releases accurately', () => {
    const parsed = parseReleaseTitle('[SubsPlease] Frieren - 05 (1080p) [WEB] [ABCD1234].mkv');
    expect(parsed.releaseGroup).toBe('SubsPlease');
    expect(parsed.qualityId).toBe(QualityId.WEBDL1080p);
    expect(parsed.source).toBe(QualitySource.Web);
    expect(parsed.resolution).toBe(Resolution.R1080p);
    expect(parsed.episodeNumbers).toEqual([5]);
    expect(parsed.releaseType).toBe(ReleaseType.SingleEpisode);
    expect(parsed.revision.version).toBe(1);
    expect(parsed.container).toBe('mkv');
  });

  it('parses anime v2/v3 revisions, PROPER, REPACK, and REAL flags', () => {
    const v2 = parseReleaseTitle('[Erai-raws] Solo Leveling - 08v2 [1080p][WEB-DL][Multiple Subtitle].mkv');
    expect(v2.releaseGroup).toBe('Erai-raws');
    expect(v2.episodeNumbers).toEqual([8]);
    expect(v2.revision.version).toBe(2);
    expect(v2.qualityId).toBe(QualityId.WEBDL1080p);

    const repack = parseReleaseTitle('Anime.Title.S02E04.REPACK.1080p.BluRay.x265-EMBER.mkv');
    expect(repack.seasonNumber).toBe(2);
    expect(repack.episodeNumbers).toEqual([4]);
    expect(repack.revision.version).toBe(2);
    expect(repack.revision.isRepack).toBe(true);
    expect(repack.qualityId).toBe(QualityId.Bluray1080p);
    expect(repack.releaseGroup).toBe('EMBER');

    const proper = parseReleaseTitle('Show.Name.S01E10.PROPER.720p.HDTV.x264-GROUP');
    expect(proper.revision.version).toBe(2);
    expect(proper.revision.isProper).toBe(true);
    expect(proper.qualityId).toBe(QualityId.HDTV720p);
  });

  it('parses anime BD, Remux, and 2160p qualities correctly', () => {
    const bd = parseReleaseTitle('[Judas] Dandadan (Season 1) [BD 1080p][HEVC x265 10bit][Dual-Audio][Eng-Subs]');
    expect(bd.qualityId).toBe(QualityId.Bluray1080p);
    expect(bd.source).toBe(QualitySource.Bluray);
    expect(bd.isSeasonPack).toBe(true);
    expect(bd.releaseType).toBe(ReleaseType.SeasonPack);
    expect(bd.seasonNumber).toBe(1);
    expect(bd.isDualAudio).toBe(true);
    expect(bd.releaseGroup).toBe('Judas');

    const remux = parseReleaseTitle('Frieren.S01.1080p.BluRay.REMUX.AVC.FLAC-Vodes');
    expect(remux.qualityId).toBe(QualityId.Bluray1080pRemux);
    expect(remux.source).toBe(QualitySource.BlurayRaw);
    expect(remux.isSeasonPack).toBe(true);

    const uhd = parseReleaseTitle('Akira.1988.2160p.UHD.BluRay.REMUX.HDR.HEVC-GROUP');
    expect(uhd.qualityId).toBe(QualityId.Bluray2160pRemux);
    expect(uhd.resolution).toBe(Resolution.R2160p);
  });

  it('detects season packs, multi-episode releases, and episode ranges', () => {
    const batch = parseReleaseTitle('[SubsPlease] Jujutsu Kaisen (01-24) (1080p) [Batch]');
    expect(batch.isSeasonPack).toBe(true);
    expect(batch.releaseType).toBe(ReleaseType.SeasonPack);
    expect(batch.episodeRange).toEqual({ start: 1, end: 24 });

    const multiEp = parseReleaseTitle('Attack.on.Titan.S04E28-E29.1080p.WEB-DL.H264-VARYG');
    expect(multiEp.seasonNumber).toBe(4);
    expect(multiEp.episodeNumbers).toEqual([28, 29]);
    expect(multiEp.releaseType).toBe(ReleaseType.MultiEpisode);
    expect(multiEp.isSeasonPack).toBe(false);

    const multiSeason = parseReleaseTitle('[EMBER] Mob Psycho 100 S01-S03 1080p BD 10bit Dual Audio');
    expect(multiSeason.isSeasonPack).toBe(true);
    expect(multiSeason.releaseType).toBe(ReleaseType.MultiSeasonPack);
  });

  it('detects audio/release languages including Brazilian Portuguese, Japanese, English, and Multi', () => {
    const ptbr = parseReleaseTitle('[AnimeBR] One Piece - 1100 [1080p][Dublado PT-BR][WEB-DL]');
    expect(ptbr.languages).toContain(LanguageId.PortugueseBrazil);
    expect(ptbr.episodeNumbers).toEqual([1100]);

    const porbr = parseReleaseTitle('[Erai-raws] Sousou no Frieren - 01 [1080p][POR-BR][ENG].mkv');
    expect(porbr.languages).toContain(LanguageId.PortugueseBrazil);
    expect(porbr.languages).toContain(LanguageId.English);

    const dual = parseReleaseTitle('[Golumpa] Chainsaw Man - 01 [1080p][Dual Audio][Japanese + English]');
    expect(dual.isDualAudio).toBe(true);
    expect(dual.languages).toContain(LanguageId.Japanese);
    expect(dual.languages).toContain(LanguageId.English);
  });

  it('ignores CRC hashes as release groups and handles [Group] vs -Group cleanly', () => {
    const crc = parseReleaseTitle('Random Anime - 03 (1080p) [DEADBEEF].mkv');
    expect(crc.releaseGroup).toBeNull();

    const suffix = parseReleaseTitle('Anime.Name.S01E03.1080p.WEB-DL.AAC2.0.H.264-VARYG');
    expect(suffix.releaseGroup).toBe('VARYG');
  });

  it('infers quality from container extension when no resolution or source is present and parses S2 - 11', () => {
    const fansubMkv = parseReleaseTitle(
      '[Kirinashi] Boku no Kokoro no Yabai Yatsu S2 - 11 [CB741CF1].mkv'
    );
    expect(fansubMkv.releaseGroup).toBe('Kirinashi');
    expect(fansubMkv.qualityId).toBe(QualityId.HDTV720p);
    expect(fansubMkv.resolution).toBe(Resolution.R720p);
    expect(fansubMkv.seasonNumber).toBe(2);
    expect(fansubMkv.episodeNumbers).toEqual([11]);
    expect(fansubMkv.isSeasonPack).toBe(false);
    expect(fansubMkv.releaseType).toBe(ReleaseType.SingleEpisode);

    const fansubMp4 = parseReleaseTitle('[AnimeSub] Example Show - 04.mp4');
    expect(fansubMp4.qualityId).toBe(QualityId.SDTV);

    const rawM2ts = parseReleaseTitle('[BDMV] Example Show - 01.m2ts');
    expect(rawM2ts.qualityId).toBe(QualityId.Bluray720p);

    const noExt = parseReleaseTitle('[Group] Example Show - 01');
    expect(noExt.qualityId).toBe(QualityId.Unknown);
  });

  it('extracts video codec (HEVC, H.264, AV1) and 10bit depth to differentiate sibling releases', () => {
    const hevc = parseReleaseTitle(
      '[Erai-raws] Sousou no Frieren - 01 [1080p][HEVC][10bit][Multiple Subtitle].mkv'
    );
    expect(hevc.videoCodec).toBe('HEVC');
    expect(hevc.bitDepth).toBe('10bit');

    const avc = parseReleaseTitle(
      '[VARYG] Sousou no Frieren - S01E01 (1080p WEB-DL H.264 Multi-Audio).mkv'
    );
    expect(avc.videoCodec).toBe('H.264');
    expect(avc.bitDepth).toBeNull();

    const av1 = parseReleaseTitle('[Judas] Sousou no Frieren - 01 (1080p AV1 Hi10).mkv');
    expect(av1.videoCodec).toBe('AV1');
    expect(av1.bitDepth).toBe('10bit');
  });
  it('does not take the "-kun" of a name for the group', () => {
    const groupOf = (title: string) => parseReleaseTitle(title).releaseGroup;
    const chitose = 'Chitose Is in the Ramune Bottle S01E24 1080p CR WEB-DL AAC2.0 H.264';
    expect(groupOf(`${chitose}-VARYG (Chitose-kun wa Ramune Bin no Naka, Multi-Subs)`)).toBe('VARYG');
    expect(groupOf(`${chitose} (Chitose-kun wa Ramune Bin no Naka, Multi-Subs)`)).toBeNull();
    expect(groupOf('Kaguya-sama wa Kokurasetai S01E01 1080p WEB-DL')).toBeNull();
    // It is also written inside the brackets
    expect(groupOf('Kaguya-sama S01E01 (1080p WEB-DL x264-Tsundere-Raws)')).toBe('Tsundere-Raws');
    expect(groupOf('Kaguya-sama S01E01 [1080p] [x264]-EMBER')).toBe('EMBER');
  });
});
