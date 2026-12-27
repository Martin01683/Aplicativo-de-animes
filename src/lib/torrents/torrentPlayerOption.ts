import { formatOfflineBytes } from '../offlineDownloadMeta.ts';
import { findQualityById } from '../releases/qualityDefinitions.ts';
import { LanguageId, type EvaluatedRelease } from '../releases/types.ts';
import type { AudioTrackOption, AudioType, PlayerOption } from '../types.ts';

const MULTI_SUB_ONLY_RE = /\b(?:multi(?:ple)?[-_. ]?subs?(?:titles?)?|sub[-_. ]?multi)\b/i;
const EXPLICIT_PT_DUB_RE =
  /\b(?:dublado|pt[-_. ]?br[-_. ]?dub|dub[-_. ]?pt|dual[-_. ]?audio[^a-z0-9]*pt|multi[-_. ]?audio[^a-z0-9]*pt)\b/i;

export function resolveAudioTypeForEvaluatedRelease(ev: EvaluatedRelease): AudioType {
  if (ev.profileAudioCategory === 'DUB') return 'DUB';
  if (ev.profileAudioCategory === 'LEG') return 'LEG';
  const langs = ev.parsed.languages;
  const hasPtBr =
    langs.includes(LanguageId.PortugueseBrazil) || langs.includes(LanguageId.Portuguese);
  const title = ev.candidate.title || '';
  const hasMultiSubOnly = MULTI_SUB_ONLY_RE.test(title) && !ev.parsed.isDualAudio && !ev.parsed.isMultiAudio;
  const hasExplicitPtDub = EXPLICIT_PT_DUB_RE.test(title);
  if (hasExplicitPtDub || ev.parsed.isDualAudio || ev.parsed.isMultiAudio) return 'DUB';
  return hasPtBr && !hasMultiSubOnly ? 'DUB' : 'LEG';
}

function inferAudioTracksFromParsed(ev: EvaluatedRelease): {
  audioType: AudioType;
  isMultiAudio: boolean;
  audioTracks: AudioTrackOption[];
} {
  const audioType = resolveAudioTypeForEvaluatedRelease(ev);
  const genuineMultiAudio = ev.parsed.isMultiAudio || ev.parsed.isDualAudio;

  // Never guess or fabricate individual audio languages from release titles:
  // real tracks are only shown once ffprobe inspects the actual media file.
  return { audioType, isMultiAudio: genuineMultiAudio, audioTracks: [] };
}

export function evaluatedReleaseToPlayerOption(
  ev: EvaluatedRelease,
  index = 0
): PlayerOption {
  const { candidate, parsed } = ev;
  const qualitySpec = findQualityById(parsed.qualityId);
  const resolutionLabel = parsed.resolution > 0 ? `${parsed.resolution}p` : qualitySpec?.name || '';
  const sizeLabel = candidate.sizeBytes > 0 ? formatOfflineBytes(candidate.sizeBytes) : undefined;
  const groupLabel = parsed.releaseGroup || candidate.indexerName;
  const { audioType, isMultiAudio, audioTracks } = inferAudioTracksFromParsed(ev);
  const key = candidate.infoHash || candidate.id || `rel-${index}`;
  const revisionTag = parsed.revision.isProper
    ? 'PROPER'
    : parsed.revision.isRepack
      ? 'REPACK'
      : parsed.revision.version > 1
        ? `v${parsed.revision.version}`
        : undefined;

  return {
    nume: `torrent:${candidate.indexerId}:${audioType}:${key}`,
    label: groupLabel,
    embedUrl: candidate.magnetUri || candidate.torrentUrl || `torrent://${key}`,
    providerKind: 'torrent',
    sourceId: `torrent:${candidate.indexerId}`,
    sourceName: `${candidate.indexerName} (Torrent)`,
    sourceKind: 'torrent',
    audioType,
    isMultiAudio,
    ...(audioTracks.length > 0 ? { audioTracks } : {}),
    qualityLabel: qualitySpec?.name || resolutionLabel || undefined,
    uncensored: parsed.isUncensored || undefined,
    torrentMeta: {
      infoHash: candidate.infoHash,
      magnetUri: candidate.magnetUri,
      torrentUrl: candidate.torrentUrl,
      seeders: candidate.seeders,
      leechers: candidate.leechers,
      sizeBytes: candidate.sizeBytes,
      sizeLabel,
      resolution: resolutionLabel || undefined,
      container: parsed.container || 'mkv',
      releaseGroup: parsed.releaseGroup || undefined,
      releaseTitle: candidate.title || undefined,
      ...(parsed.videoCodec ? { videoCodec: parsed.videoCodec } : {}),
      ...(parsed.bitDepth ? { bitDepth: parsed.bitDepth } : {}),
      ...(revisionTag ? { revisionTag } : {}),
      customFormatScore: ev.customFormatScore,
      matchedFormatNames: ev.matchedFormats.map((m) => m.name),
      qualityId: parsed.qualityId,
      qualityLabel: qualitySpec?.name,
      meetsCutoff: ev.meetsCutoff,
      isSeasonPack: parsed.isSeasonPack,
      indexerId: candidate.indexerId,
      indexerName: candidate.indexerName,
      ...(ev.profileId ? { profileId: ev.profileId } : {}),
      ...(ev.profileName ? { profileName: ev.profileName } : {}),
    },
  };
}
