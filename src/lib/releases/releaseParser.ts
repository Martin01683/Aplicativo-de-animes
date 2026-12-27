import { findQualityById, findQualityBySourceAndResolution } from './qualityDefinitions.ts';
import {
  LanguageId,
  QualityId,
  QualitySource,
  ReleaseType,
  Resolution,
  type LanguageIdValue,
  type ParsedReleaseInfo,
  type QualityIdValue,
  type QualityRevision,
  type ResolutionValue,
  type VideoCodecTag,
} from './types.ts';

const RAW_HD_RE = /\b(?:RawHD|Raw[-_. ]HD)\b/i;
const MPEG2_RE = /\bMPEG[-_. ]?2\b/i;
const PROPER_RE = /\bproper\b/i;
const REPACK_RE = /\b(?:repack\d?|rerip\d?)\b/i;
const VERSION_RE =
  /(?:\d[-._ ]?v(\d)(?:[-._ [\]]|\(|\)|$)|\[v(\d)\]|(?:repack|rerip)(\d)|(?:480|576|720|1080|2160)p[._ ]v(\d))/i;
const REAL_RE = /\bREAL\b/g;

const SOURCE_RE =
  /\b(?:(?<bluray>BluRay|Blu-Ray|HD-?DVD|BDMux|BD(?!$))|(?<webdl>WEB[-_. ]DL(?:mux)?|WEBDL|WebHD|[. ]WEB[. ](?:[xh][ .]?26[456]|AVC|HEVC|EAC3|DDP?[ .]?5[. ]1)|[. ]WEB$|(?:720|1080|2160)p[-. ]WEB[-. ]|[-. ]WEB[-. ](?:720|1080|2160)p|\s\/\sWEB\s\/)|(?<webrip>WebRip|Web-Rip|WEBMux)|(?<hdtv>HDTV)|(?<bdrip>BDRip|BDLight)|(?<brrip>BRRip)|(?<dvd>DVD|DVDRip|NTSC|PAL|xvidvd)|(?<dsr>WS[-_. ]DSR|DSR)|(?<pdtv>PDTV)|(?<sdtv>SDTV)|(?<tvrip>TVRip))(?:\b|$|[ .\]])/gi;

const ANIME_BLURAY_RE = /(?:bd(?:720|1080|2160)|(?<=^|[-_. ([])bd(?=$|[-_. )\]])|bdrip)/i;
const ANIME_WEBDL_RE = /\[WEB\]|[[(]WEB[ ._-]/i;
const REMUX_RE = /(?:^|[_. [(]|\d{4}p-|\bHybrid-)(?:(?:BD|UHD)[-_. ]?)?Remux\b/i;
const HIGH_DEF_PDTV_RE = /hr[-_. ]ws/i;
const OTHER_SOURCE_RE = /(?<hdtv>HD[-_. ]TV)|(?<sdtv>SD[-_. ]TV)/i;

const RESOLUTION_RE =
  /\b(?:(?<R360p>360p)|(?<R480p>480p|480i|640x480|848x480)|(?<R540p>540p)|(?<R576p>576p)|(?<R720p>720p|1280x720|960p)|(?<R1080p>1080p|1920x1080|1440p|FHD|1080i|4kto1080p)|(?<R2160p>2160p|3840x2160|4k[-_. ](?:UHD|HEVC|BD|H26[56])|(?:UHD|HEVC|BD|H26[56])[-_. ]4k))\b/i;
const ALT_RESOLUTION_RE = /\bUHD\b|\[4K\]/i;
const CODEC_RE = /\b(?:(?<x264>x264)|(?<h264>h264)|(?<xvid>xvid)|(?<divx>divx))\b/i;

const CONTAINER_RE =
  /\.(mkv|mp4|m4v|webm|avi|ts|m2ts|wtv|mov|qt|wmv|asf|flv|mpg|mpeg|rm|rmvb|ogm|ogv|divx|xvid|3gp|img|iso|vob)$/i;

function getQualityForFileExtension(container: string | null): QualityIdValue {
  if (!container) return QualityId.Unknown;
  switch (container.toLowerCase()) {
    case 'mkv':
    case 'ts':
    case 'wtv':
      return QualityId.HDTV720p;
    case 'm2ts':
      return QualityId.Bluray720p;
    case 'img':
    case 'iso':
    case 'vob':
      return QualityId.DVD;
    case 'webm':
      return QualityId.Unknown;
    default:
      return QualityId.SDTV;
  }
}
const ANIME_GROUP_PREFIX_RE = /^\[([^[\]\s][^[\]]*?[^\s[\]]|[^[\]\s])\](?:_|-|\s|\.)?/;
const SUFFIX_GROUP_RE =
  /-([A-Za-zÀ-ÖØ-öø-ÿ0-9]+(?:-[A-Za-zÀ-ÖØ-öø-ÿ0-9]+)?)(?=$|[\s._)\]])/g;
const BRACKETS_RE = /\([^()]*\)|\[[^[\]]*\]/g;
/** What only the technical part of a release has: its quality, codec, source or episode. */
const TECHNICAL_RE =
  /\b(?:\d{3,4}p|S\d{1,2}(?:E\d{1,4})?|[xh][ .]?26[45]|hevc|avc|av1|web(?:-?(?:dl|rip))?|blu-?ray|bd(?:rip|remux)?|dvd(?:rip)?|hdtv)\b/i;
const INVALID_GROUP_RE =
  /^(?:[se]\d+|[0-9a-f]{8}|hdtv|sdtv|web|dl|rip|bluray|ray|480p|576p|720p|1080p|2160p|x264|x265|h264|h265|hevc|avc|av1|aac|flac|opus|dts|hd|ma|es|en|pt|br|jp|eng|sub|subs|dub|dual|audio|10bit|8bit|hi10p|bit|batch|complete|remux|proper|repack|v\d+)$/i;

const MULTI_SEASON_RE =
  /\bS(\d{1,2})\s*[-~]\s*S(\d{1,2})\b|\bS(\d{1,2})[-~](\d{1,2})\b|\bSeasons?\s*(\d{1,2})\s*[-~]\s*(\d{1,2})\b/i;
const SEASON_EP_MULTI_RE = /\bS(\d{1,2})E(\d{1,4})(?:\s*[-~&+]\s*E?(\d{1,4}))+\b/i;
const SEASON_EP_SINGLE_RE = /\bS(\d{1,2})E(\d{1,4})(?:v\d)?\b|\b(\d{1,2})x(\d{1,4})(?:v\d)?\b/i;
const SEASON_PACK_RANGE_RE =
  /(?:(?<![A-Za-z0-9])(?:\(|\[)?(?:EP?\s*)?(\d{1,4})\s*[-~]\s*(\d{1,4})(?:\)|\]|\b))/i;
const SEASON_ONLY_RE = /\b(?:S(\d{1,2})|Season\s*(\d{1,2})|(\d{1,2})(?:st|nd|rd|th)\s+Season)\b/i;
const PACK_HINT_RE = /\b(?:batch|complete(?:\s+series)?|full\s+season|season\s+pack|bd\s*box)\b/i;
const ANIME_EP_DASH_RE = /(?:^|[\s._])-\s*(\d{1,4})(?:v\d)?(?=$|[\s._[(])/;
const ANIME_EP_LABEL_RE = /\b(?:Ep(?:isode)?\.?\s*|#)(\d{1,4})(?:v\d)?\b/i;

const DUAL_AUDIO_RE = /\bdual[-_. ]?audio\b|\bmulti[-_. ]?(?:audio|áudio)\b|\bdub\s*[+/&]\s*(?:leg|sub)\b/i;
const UNCENSORED_RE = /\b(?:uncensored|sem\s+censura|at-x)\b/i;
const SPECIAL_RE = /\b(?:ova|oad|special|sp\d{1,2}|ncop|nced)\b/i;
const VIDEO_CODEC_AV1_RE = /\bav1\b/i;
const VIDEO_CODEC_HEVC_RE = /\b(?:hevc|x265|h\.?265)\b/i;
const VIDEO_CODEC_VP9_RE = /\bvp9\b/i;
const VIDEO_CODEC_H264_RE = /\b(?:avc|x264|h\.?264)\b/i;
const BIT_DEPTH_10_RE = /\b(?:10[-_. ]?bit|hi10p?)\b/i;

function parseVideoCodec(rawTitle: string): VideoCodecTag | null {
  if (VIDEO_CODEC_AV1_RE.test(rawTitle)) return 'AV1';
  if (VIDEO_CODEC_HEVC_RE.test(rawTitle)) return 'HEVC';
  if (VIDEO_CODEC_VP9_RE.test(rawTitle)) return 'VP9';
  if (VIDEO_CODEC_H264_RE.test(rawTitle)) return 'H.264';
  return null;
}

function parseBitDepth(rawTitle: string): '10bit' | null {
  return BIT_DEPTH_10_RE.test(rawTitle) ? '10bit' : null;
}

function parseResolution(normalizedName: string): ResolutionValue {
  const m = RESOLUTION_RE.exec(normalizedName);
  if (m?.groups) {
    if (m.groups.R360p) return Resolution.R360p;
    if (m.groups.R480p) return Resolution.R480p;
    if (m.groups.R540p) return Resolution.R540p;
    if (m.groups.R576p) return Resolution.R576p;
    if (m.groups.R720p) return Resolution.R720p;
    if (m.groups.R1080p) return Resolution.R1080p;
    if (m.groups.R2160p) return Resolution.R2160p;
  }
  if (ALT_RESOLUTION_RE.test(normalizedName)) return Resolution.R2160p;
  return Resolution.Unknown;
}

function parseRevision(rawName: string, normalizedName: string): QualityRevision {
  const revision: QualityRevision = {
    version: 1,
    real: 0,
    isRepack: false,
    isProper: false,
  };

  const versionMatch = VERSION_RE.exec(normalizedName);
  const parsedVer = versionMatch
    ? Number.parseInt(
        versionMatch[1] || versionMatch[2] || versionMatch[3] || versionMatch[4] || '1',
        10
      )
    : 0;
  if (parsedVer > 1) {
    revision.version = parsedVer;
  }

  if (PROPER_RE.test(normalizedName)) {
    revision.isProper = true;
    revision.version = parsedVer > 0 ? parsedVer + 1 : 2;
  }

  if (REPACK_RE.test(normalizedName)) {
    revision.isRepack = true;
    revision.version = parsedVer > 0 ? parsedVer + 1 : 2;
  }

  const realMatches = rawName.match(REAL_RE);
  if (realMatches && realMatches.length > 0) {
    revision.real = realMatches.length;
  }

  return revision;
}

function parseQualityId(
  rawName: string,
  normalizedName: string,
  resolution: ResolutionValue,
  container: string | null
): QualityIdValue {
  if (RAW_HD_RE.test(normalizedName)) return QualityId.RAWHD;

  const remuxMatch = REMUX_RE.test(normalizedName);
  const codecMatch = CODEC_RE.exec(normalizedName);

  SOURCE_RE.lastIndex = 0;
  let lastSource: RegExpExecArray | null = null;
  let nextMatch: RegExpExecArray | null;
  while ((nextMatch = SOURCE_RE.exec(normalizedName)) !== null) {
    lastSource = nextMatch;
  }

  if (lastSource?.groups) {
    const g = lastSource.groups;
    if (g.bluray) {
      if (codecMatch?.groups?.xvid || codecMatch?.groups?.divx) return QualityId.Bluray480p;
      if (resolution === Resolution.R2160p) {
        return remuxMatch ? QualityId.Bluray2160pRemux : QualityId.Bluray2160p;
      }
      if (resolution === Resolution.R1080p) {
        return remuxMatch ? QualityId.Bluray1080pRemux : QualityId.Bluray1080p;
      }
      if (resolution === Resolution.R576p) return QualityId.Bluray576p;
      if (
        resolution === Resolution.R360p ||
        resolution === Resolution.R480p ||
        resolution === Resolution.R540p
      ) {
        return QualityId.Bluray480p;
      }
      if (remuxMatch && resolution !== Resolution.R720p) return QualityId.Bluray1080pRemux;
      return QualityId.Bluray720p;
    }

    if (g.webdl) {
      if (resolution === Resolution.R2160p) return QualityId.WEBDL2160p;
      if (resolution === Resolution.R1080p) return QualityId.WEBDL1080p;
      if (resolution === Resolution.R720p) return QualityId.WEBDL720p;
      if (rawName.includes('[WEBDL]')) return QualityId.WEBDL720p;
      return QualityId.WEBDL480p;
    }

    if (g.webrip) {
      if (resolution === Resolution.R2160p) return QualityId.WEBRip2160p;
      if (resolution === Resolution.R1080p) return QualityId.WEBRip1080p;
      if (resolution === Resolution.R720p) return QualityId.WEBRip720p;
      return QualityId.WEBRip480p;
    }

    if (g.hdtv) {
      if (MPEG2_RE.test(normalizedName)) return QualityId.RAWHD;
      if (resolution === Resolution.R2160p) return QualityId.HDTV2160p;
      if (resolution === Resolution.R1080p) return QualityId.HDTV1080p;
      if (resolution === Resolution.R720p) return QualityId.HDTV720p;
      if (rawName.includes('[HDTV]')) return QualityId.HDTV720p;
      return QualityId.SDTV;
    }

    if (g.bdrip || g.brrip) {
      if (resolution === Resolution.R2160p) return QualityId.Bluray2160p;
      if (resolution === Resolution.R1080p) return QualityId.Bluray1080p;
      if (resolution === Resolution.R720p) return QualityId.Bluray720p;
      return QualityId.Bluray480p;
    }

    if (g.dvd) return QualityId.DVD;

    if (g.pdtv || g.sdtv || g.dsr || g.tvrip) {
      if (resolution === Resolution.R1080p) return QualityId.HDTV1080p;
      if (resolution === Resolution.R720p || HIGH_DEF_PDTV_RE.test(normalizedName)) {
        return QualityId.HDTV720p;
      }
      return QualityId.SDTV;
    }
  }

  if (remuxMatch && resolution !== Resolution.Unknown) {
    if (resolution === Resolution.R480p) return QualityId.Bluray480p;
    if (resolution === Resolution.R720p) return QualityId.Bluray720p;
    if (resolution === Resolution.R2160p) return QualityId.Bluray2160pRemux;
    if (resolution === Resolution.R1080p) return QualityId.Bluray1080pRemux;
  }

  if (ANIME_BLURAY_RE.test(normalizedName)) {
    if (
      resolution === Resolution.R360p ||
      resolution === Resolution.R480p ||
      resolution === Resolution.R540p ||
      resolution === Resolution.R576p
    ) {
      return QualityId.DVD;
    }
    if (resolution === Resolution.R2160p) {
      return remuxMatch ? QualityId.Bluray2160pRemux : QualityId.Bluray2160p;
    }
    if (resolution === Resolution.R1080p) {
      return remuxMatch ? QualityId.Bluray1080pRemux : QualityId.Bluray1080p;
    }
    if (remuxMatch && resolution !== Resolution.R720p) return QualityId.Bluray1080pRemux;
    return QualityId.Bluray720p;
  }

  if (ANIME_WEBDL_RE.test(normalizedName)) {
    if (
      resolution === Resolution.R360p ||
      resolution === Resolution.R480p ||
      resolution === Resolution.R540p ||
      resolution === Resolution.R576p
    ) {
      return QualityId.WEBDL480p;
    }
    if (resolution === Resolution.R2160p) return QualityId.WEBDL2160p;
    if (resolution === Resolution.R1080p) return QualityId.WEBDL1080p;
    return QualityId.WEBDL720p;
  }

  if (resolution !== Resolution.Unknown) {
    if (remuxMatch) {
      return findQualityBySourceAndResolution(QualitySource.BlurayRaw, resolution).id;
    }
    if (container === 'm2ts') {
      return findQualityBySourceAndResolution(QualitySource.Bluray, resolution).id;
    }
    if (resolution === Resolution.R2160p) return QualityId.HDTV2160p;
    if (resolution === Resolution.R1080p) return QualityId.HDTV1080p;
    if (resolution === Resolution.R720p) return QualityId.HDTV720p;
    return QualityId.SDTV;
  }

  if (codecMatch?.groups?.x264) return QualityId.SDTV;

  const otherSource = OTHER_SOURCE_RE.exec(normalizedName);
  if (otherSource?.groups?.sdtv) return QualityId.SDTV;
  if (otherSource?.groups?.hdtv) return QualityId.HDTV720p;

  return getQualityForFileExtension(container);
}

function parseReleaseGroup(rawTitle: string): string | null {
  const withoutExt = rawTitle.trim().replace(CONTAINER_RE, '').trim();
  const animePrefix = ANIME_GROUP_PREFIX_RE.exec(withoutExt);
  if (animePrefix?.[1]) {
    const candidate = animePrefix[1].trim();
    if (!INVALID_GROUP_RE.test(candidate) && !/^\d+$/.test(candidate)) {
      return candidate;
    }
  }

  // Strip trailing CRC / bracket metadata like [DEADBEEF]
  const cleaned = withoutExt.replace(/\s*\[[0-9a-f]{8}\]\s*$/i, '').trim();

  // The group closes the technical part, which may be in brackets. A name that comes before it, or in
  // the brackets after it, may also have a dash ("Chitose-kun wa Ramune Bin no Naka").
  const insideBrackets = cleaned.match(BRACKETS_RE) ?? [];
  const outside = cleaned.replace(BRACKETS_RE, (text) => (TECHNICAL_RE.test(text) ? ' 1080p ' : ' '));
  return lastGroupIn(outside) ?? insideBrackets.map(lastGroupIn).filter(Boolean).at(-1) ?? null;
}

function lastGroupIn(text: string): string | null {
  const technicalAt = text.search(TECHNICAL_RE);
  if (technicalAt < 0) return null;
  const groups = [...text.matchAll(SUFFIX_GROUP_RE)]
    .filter(({ index }) => index > technicalAt)
    .map(([, name]) => name)
    // Do not treat episode dashes or dates as groups
    .filter((name) => !/^\d+$/.test(name) && !INVALID_GROUP_RE.test(name));
  return groups.at(-1) ?? null;
}

function parseLanguages(rawTitle: string): {
  languages: LanguageIdValue[];
  isDualAudio: boolean;
  isMultiAudio: boolean;
} {
  const found = new Set<LanguageIdValue>();
  const lower = rawTitle.toLowerCase();
  const isDualAudio = DUAL_AUDIO_RE.test(rawTitle);
  const isMultiAudio = /\bmulti[-_. ]?(?:audio|áudio|lang(?:uage)?)\b/i.test(rawTitle);

  if (
    /\b(?:(?:pt|por)[-_. ]?br|portugu[eê]s[-_. ]?(?:br|brasil)|brazilian|dublado)\b/i.test(rawTitle)
  ) {
    found.add(LanguageId.PortugueseBrazil);
  } else if (/\b(?:portuguese|portugu[eê]s|por)\b/i.test(rawTitle)) {
    found.add(LanguageId.Portuguese);
  }

  if (/\b(?:japanese|jpn|jap)\b|\(ja\)/i.test(rawTitle)) {
    found.add(LanguageId.Japanese);
  }
  if (/\b(?:english|eng|ing)\b/i.test(rawTitle) && !/\beng[-_. ]?subs?\b/i.test(rawTitle)) {
    found.add(LanguageId.English);
  }
  if (/\b(?:spanish[-_. ]?latino|latino|es[-_. ]?(?:la|419))\b/i.test(rawTitle)) {
    found.add(LanguageId.SpanishLatino);
  } else if (/\b(?:spanish|español|castellano|esp|spa)\b/i.test(rawTitle)) {
    found.add(LanguageId.Spanish);
  }
  if (/\b(?:french|truefrench|vff|vfq|vf2|fra|fre)\b/i.test(rawTitle)) {
    found.add(LanguageId.French);
  }
  if (/\b(?:german|ger|deutsch)\b/i.test(rawTitle)) {
    found.add(LanguageId.German);
  }
  if (/\b(?:italian|ita)\b/i.test(rawTitle)) {
    found.add(LanguageId.Italian);
  }
  if (/\b(?:korean|kor)\b/i.test(rawTitle)) {
    found.add(LanguageId.Korean);
  }
  if (/\b(?:chinese|mandarin|cantonese)\b|\[ch[st]\]/i.test(rawTitle)) {
    found.add(LanguageId.Chinese);
  }
  if (/\b(?:russian|rus)\b/i.test(rawTitle)) {
    found.add(LanguageId.Russian);
  }
  if (/\b(?:orig|original)\b/i.test(lower)) {
    found.add(LanguageId.Original);
  }

  // Dual audio in anime almost always includes Japanese + English (unless PT-BR already found)
  if (isDualAudio && found.size === 0) {
    found.add(LanguageId.Japanese);
    found.add(LanguageId.English);
  }

  return {
    languages: found.size > 0 ? Array.from(found) : [LanguageId.Unknown],
    isDualAudio,
    isMultiAudio: isMultiAudio || isDualAudio,
  };
}

function extractSeriesTitle(rawTitle: string): string {
  let clean = rawTitle.trim().replace(CONTAINER_RE, '');
  clean = clean.replace(ANIME_GROUP_PREFIX_RE, '').trim();
  // Cut at S01E05 / S01 / Season 1 / - 05 / (01-24) / [1080p] / (1080p)
  clean = clean
    .replace(/\bS\d{1,2}(?:E\d{1,4}|-S?\d{1,2}|\b).*$/i, '')
    .replace(/\b(?:\d{1,2}(?:st|nd|rd|th)\s+Season|Seasons?\s*\d{1,2}).*$/i, '')
    .replace(/\s+-\s+\d{1,4}(?:v\d)?(?:[\s[(.]|$).*$/i, '')
    .replace(/\(\s*\d{1,4}\s*[-~]\s*\d{1,4}\s*\).*$/i, '')
    .replace(/[[(](?:1080p|720p|480p|2160p|BD|WEB|HEVC|10bit|Batch).*$/i, '')
    .replace(/[._]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return clean || rawTitle.trim();
}

export function parseReleaseTitle(rawTitle: string): ParsedReleaseInfo {
  const safeRaw = String(rawTitle || '').trim();
  const containerMatch = CONTAINER_RE.exec(safeRaw);
  const container = containerMatch ? containerMatch[1].toLowerCase() : null;
  const normalizedName = safeRaw.replace(/_/g, ' ').trim();

  const resolution = parseResolution(normalizedName);
  const revision = parseRevision(safeRaw, normalizedName);
  const qualityId = parseQualityId(safeRaw, normalizedName, resolution, container);
  const qualitySpec = findQualityById(qualityId);
  const releaseGroup = parseReleaseGroup(safeRaw);
  const { languages, isDualAudio, isMultiAudio } = parseLanguages(safeRaw);
  const isUncensored = UNCENSORED_RE.test(safeRaw);
  const isSpecial = SPECIAL_RE.test(safeRaw);
  const videoCodec = parseVideoCodec(safeRaw);
  const bitDepth = parseBitDepth(safeRaw);

  let seasonNumber: number | null = null;
  let episodeNumbers: number[] = [];
  let absoluteEpisodeNumbers: number[] = [];
  let episodeRange: { start: number; end: number } | null = null;
  let isSeasonPack = false;
  let releaseType: ParsedReleaseInfo['releaseType'] = ReleaseType.Unknown;

  const multiSeasonMatch = MULTI_SEASON_RE.exec(normalizedName);
  const multiEpMatch = SEASON_EP_MULTI_RE.exec(normalizedName);
  const singleSeasonEpMatch = SEASON_EP_SINGLE_RE.exec(normalizedName);

  if (multiSeasonMatch) {
    seasonNumber = Number.parseInt(
      multiSeasonMatch[1] || multiSeasonMatch[3] || multiSeasonMatch[5],
      10
    );
    isSeasonPack = true;
    releaseType = ReleaseType.MultiSeasonPack;
  } else if (multiEpMatch) {
    seasonNumber = Number.parseInt(multiEpMatch[1], 10);
    const start = Number.parseInt(multiEpMatch[2], 10);
    const end = Number.parseInt(multiEpMatch[3], 10);
    if (Number.isFinite(start) && Number.isFinite(end) && end >= start && end - start <= 100) {
      episodeNumbers = Array.from({ length: end - start + 1 }, (_, i) => start + i);
      episodeRange = { start, end };
      if (episodeNumbers.length >= 6 && PACK_HINT_RE.test(normalizedName)) {
        isSeasonPack = true;
        releaseType = ReleaseType.SeasonPack;
      } else {
        releaseType = ReleaseType.MultiEpisode;
      }
    }
  } else if (singleSeasonEpMatch) {
    const sRaw = singleSeasonEpMatch[1] || singleSeasonEpMatch[3];
    const eRaw = singleSeasonEpMatch[2] || singleSeasonEpMatch[4];
    seasonNumber = Number.parseInt(sRaw, 10);
    const ep = Number.parseInt(eRaw, 10);
    if (Number.isFinite(ep)) {
      episodeNumbers = [ep];
      releaseType = ReleaseType.SingleEpisode;
    }
  } else {
    // Check anime range / batch packs like (01-24) or [01-12] or Season 1 / S01
    const withoutTech = normalizedName
      .replace(/\b(?:19\d{2}|20\d{2})\b/g, ' ')
      .replace(/\b(?:360|480|540|576|720|1080|2160)p\b/gi, ' ')
      .replace(/\b\d{3,4}x\d{3,4}\b/gi, ' ')
      .replace(/\[[0-9a-f]{8}\]/gi, ' ');
    const seasonOnlyMatch = SEASON_ONLY_RE.exec(normalizedName);
    const withoutTechOrSeason = withoutTech.replace(
      /\b(?:S\d{1,2}|Season\s*\d{1,2}|\d{1,2}(?:st|nd|rd|th)\s+Season)\b/gi,
      ' '
    );
    const rangeMatch = SEASON_PACK_RANGE_RE.exec(withoutTechOrSeason);

    if (rangeMatch) {
      const start = Number.parseInt(rangeMatch[1], 10);
      const end = Number.parseInt(rangeMatch[2], 10);
      if (Number.isFinite(start) && Number.isFinite(end) && end > start && end - start <= 500) {
        episodeRange = { start, end };
        isSeasonPack = end - start >= 3 || PACK_HINT_RE.test(normalizedName);
        releaseType = isSeasonPack ? ReleaseType.SeasonPack : ReleaseType.MultiEpisode;
        if (!isSeasonPack) {
          episodeNumbers = Array.from({ length: end - start + 1 }, (_, i) => start + i);
        }
      }
    }

    if (seasonOnlyMatch) {
      seasonNumber = Number.parseInt(
        seasonOnlyMatch[1] || seasonOnlyMatch[2] || seasonOnlyMatch[3],
        10
      );
    }

    if (!isSeasonPack && episodeNumbers.length === 0) {
      const dashEp = ANIME_EP_DASH_RE.exec(withoutTech);
      const labelEp = ANIME_EP_LABEL_RE.exec(withoutTech);
      const rawEp = dashEp?.[1] || labelEp?.[1];
      if (rawEp && !PACK_HINT_RE.test(normalizedName)) {
        const ep = Number.parseInt(rawEp, 10);
        if (Number.isFinite(ep) && ep >= 0 && ep <= 5000) {
          episodeNumbers = [ep];
          if (seasonNumber === null) {
            absoluteEpisodeNumbers = [ep];
          }
          releaseType = ReleaseType.SingleEpisode;
        }
      } else if (seasonOnlyMatch || PACK_HINT_RE.test(normalizedName)) {
        isSeasonPack = true;
        if (releaseType === ReleaseType.Unknown) {
          releaseType = ReleaseType.SeasonPack;
        }
      }
    }
  }

  return {
    rawTitle: safeRaw,
    normalizedTitle: normalizedName,
    seriesTitle: extractSeriesTitle(safeRaw),
    qualityId,
    source: qualitySpec?.source ?? QualitySource.Unknown,
    resolution: resolution !== Resolution.Unknown ? resolution : (qualitySpec?.resolution ?? Resolution.Unknown),
    revision,
    releaseGroup,
    seasonNumber,
    episodeNumbers,
    absoluteEpisodeNumbers,
    episodeRange,
    isSeasonPack,
    releaseType,
    languages,
    isDualAudio,
    isMultiAudio,
    isSpecial,
    isUncensored,
    container,
    videoCodec,
    bitDepth,
  };
}
