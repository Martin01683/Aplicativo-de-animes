import {
  QualityId,
  QualitySource,
  Resolution,
  type QualityDefinition,
  type QualityIdValue,
  type QualitySourceValue,
  type QualitySpec,
  type ResolutionValue,
} from './types.ts';

export const BYTES_PER_MIB = 1024 * 1024;
export const BYTES_PER_GIB = 1024 * 1024 * 1024;

export const QUALITY_CATALOG: readonly QualitySpec[] = [
  { id: QualityId.Unknown, name: 'Unknown', source: QualitySource.Unknown, resolution: Resolution.Unknown },
  { id: QualityId.SDTV, name: 'SDTV', source: QualitySource.Television, resolution: Resolution.R480p },
  { id: QualityId.DVD, name: 'DVD', source: QualitySource.DVD, resolution: Resolution.R480p },
  { id: QualityId.WEBRip480p, name: 'WEBRip-480p', source: QualitySource.WebRip, resolution: Resolution.R480p },
  { id: QualityId.WEBDL480p, name: 'WEBDL-480p', source: QualitySource.Web, resolution: Resolution.R480p },
  { id: QualityId.Bluray480p, name: 'Bluray-480p', source: QualitySource.Bluray, resolution: Resolution.R480p },
  { id: QualityId.Bluray576p, name: 'Bluray-576p', source: QualitySource.Bluray, resolution: Resolution.R576p },
  { id: QualityId.HDTV720p, name: 'HDTV-720p', source: QualitySource.Television, resolution: Resolution.R720p },
  { id: QualityId.WEBRip720p, name: 'WEBRip-720p', source: QualitySource.WebRip, resolution: Resolution.R720p },
  { id: QualityId.WEBDL720p, name: 'WEBDL-720p', source: QualitySource.Web, resolution: Resolution.R720p },
  { id: QualityId.Bluray720p, name: 'Bluray-720p', source: QualitySource.Bluray, resolution: Resolution.R720p },
  { id: QualityId.Bluray1080p, name: 'Bluray-1080p', source: QualitySource.Bluray, resolution: Resolution.R1080p },
  { id: QualityId.HDTV1080p, name: 'HDTV-1080p', source: QualitySource.Television, resolution: Resolution.R1080p },
  { id: QualityId.WEBRip1080p, name: 'WEBRip-1080p', source: QualitySource.WebRip, resolution: Resolution.R1080p },
  { id: QualityId.WEBDL1080p, name: 'WEBDL-1080p', source: QualitySource.Web, resolution: Resolution.R1080p },
  { id: QualityId.RAWHD, name: 'Raw-HD', source: QualitySource.TelevisionRaw, resolution: Resolution.R1080p },
  { id: QualityId.HDTV2160p, name: 'HDTV-2160p', source: QualitySource.Television, resolution: Resolution.R2160p },
  { id: QualityId.WEBRip2160p, name: 'WEBRip-2160p', source: QualitySource.WebRip, resolution: Resolution.R2160p },
  { id: QualityId.WEBDL2160p, name: 'WEBDL-2160p', source: QualitySource.Web, resolution: Resolution.R2160p },
  { id: QualityId.Bluray2160p, name: 'Bluray-2160p', source: QualitySource.Bluray, resolution: Resolution.R2160p },
  { id: QualityId.Bluray1080pRemux, name: 'Bluray-1080p Remux', source: QualitySource.BlurayRaw, resolution: Resolution.R1080p },
  { id: QualityId.Bluray2160pRemux, name: 'Bluray-2160p Remux', source: QualitySource.BlurayRaw, resolution: Resolution.R2160p },
];

const QUALITY_BY_ID = new Map<number, QualitySpec>(QUALITY_CATALOG.map((q) => [q.id, q]));

export const DEFAULT_QUALITY_DEFINITIONS: readonly QualityDefinition[] = [
  { qualityId: QualityId.Unknown, title: 'Unknown', weight: 1, minSize: 1, maxSize: 199.9, preferredSize: 95 },
  { qualityId: QualityId.SDTV, title: 'SDTV', weight: 2, minSize: 2, maxSize: 100, preferredSize: 95 },
  { qualityId: QualityId.WEBRip480p, title: 'WEBRip-480p', weight: 3, minSize: 2, maxSize: 100, preferredSize: 95, groupName: 'WEB 480p' },
  { qualityId: QualityId.WEBDL480p, title: 'WEBDL-480p', weight: 3, minSize: 2, maxSize: 100, preferredSize: 95, groupName: 'WEB 480p' },
  { qualityId: QualityId.DVD, title: 'DVD', weight: 4, minSize: 2, maxSize: 100, preferredSize: 95 },
  { qualityId: QualityId.Bluray480p, title: 'Bluray-480p', weight: 5, minSize: 2, maxSize: 100, preferredSize: 95 },
  { qualityId: QualityId.Bluray576p, title: 'Bluray-576p', weight: 6, minSize: 2, maxSize: 100, preferredSize: 95 },
  { qualityId: QualityId.HDTV720p, title: 'HDTV-720p', weight: 7, minSize: 3, maxSize: 125, preferredSize: 95 },
  { qualityId: QualityId.HDTV1080p, title: 'HDTV-1080p', weight: 8, minSize: 4, maxSize: 125, preferredSize: 95 },
  { qualityId: QualityId.RAWHD, title: 'Raw-HD', weight: 9, minSize: 4, maxSize: null, preferredSize: 95 },
  { qualityId: QualityId.WEBRip720p, title: 'WEBRip-720p', weight: 10, minSize: 3, maxSize: 130, preferredSize: 95, groupName: 'WEB 720p' },
  { qualityId: QualityId.WEBDL720p, title: 'WEBDL-720p', weight: 10, minSize: 3, maxSize: 130, preferredSize: 95, groupName: 'WEB 720p' },
  { qualityId: QualityId.Bluray720p, title: 'Bluray-720p', weight: 11, minSize: 4, maxSize: 130, preferredSize: 95 },
  { qualityId: QualityId.WEBRip1080p, title: 'WEBRip-1080p', weight: 12, minSize: 4, maxSize: 130, preferredSize: 95, groupName: 'WEB 1080p' },
  { qualityId: QualityId.WEBDL1080p, title: 'WEBDL-1080p', weight: 12, minSize: 4, maxSize: 130, preferredSize: 95, groupName: 'WEB 1080p' },
  { qualityId: QualityId.Bluray1080p, title: 'Bluray-1080p', weight: 13, minSize: 4, maxSize: 155, preferredSize: 95 },
  { qualityId: QualityId.Bluray1080pRemux, title: 'Bluray-1080p Remux', weight: 14, minSize: 35, maxSize: null, preferredSize: 95 },
  { qualityId: QualityId.HDTV2160p, title: 'HDTV-2160p', weight: 15, minSize: 35, maxSize: 199.9, preferredSize: 95 },
  { qualityId: QualityId.WEBRip2160p, title: 'WEBRip-2160p', weight: 16, minSize: 35, maxSize: null, preferredSize: 95, groupName: 'WEB 2160p' },
  { qualityId: QualityId.WEBDL2160p, title: 'WEBDL-2160p', weight: 16, minSize: 35, maxSize: null, preferredSize: 95, groupName: 'WEB 2160p' },
  { qualityId: QualityId.Bluray2160p, title: 'Bluray-2160p', weight: 17, minSize: 35, maxSize: null, preferredSize: 95 },
  { qualityId: QualityId.Bluray2160pRemux, title: 'Bluray-2160p Remux', weight: 18, minSize: 35, maxSize: null, preferredSize: 95 },
];

export function cloneDefaultQualityDefinitions(): QualityDefinition[] {
  return DEFAULT_QUALITY_DEFINITIONS.map((d) => ({ ...d }));
}

export function findQualityById(id: number): QualitySpec | null {
  return QUALITY_BY_ID.get(id) ?? null;
}

export function findQualityBySourceAndResolution(
  source: QualitySourceValue,
  resolution: ResolutionValue
): QualitySpec {
  const exact = QUALITY_CATALOG.find((q) => q.source === source && q.resolution === resolution);
  if (exact) return exact;
  if (source === QualitySource.DVD) return QUALITY_BY_ID.get(QualityId.DVD)!;
  if (source === QualitySource.TelevisionRaw) return QUALITY_BY_ID.get(QualityId.RAWHD)!;
  if (source === QualitySource.BlurayRaw) {
    return resolution >= Resolution.R2160p
      ? QUALITY_BY_ID.get(QualityId.Bluray2160pRemux)!
      : QUALITY_BY_ID.get(QualityId.Bluray1080pRemux)!;
  }
  return QUALITY_BY_ID.get(QualityId.Unknown)!;
}

function clampSizeMbPerMin(raw: unknown, fallback: number | null, allowNull: boolean): number | null {
  if (raw === null || raw === undefined || raw === '') {
    return allowNull ? null : (fallback ?? 0);
  }
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return fallback;
  const rounded = Math.round(n * 10) / 10;
  if (allowNull && rounded === 0) return null;
  return Math.min(2000, rounded);
}

export function sanitizeQualityDefinitions(raw: unknown): QualityDefinition[] {
  const byId = new Map<number, Partial<QualityDefinition>>();
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Partial<QualityDefinition>;
      const qid = Number(rec.qualityId);
      if (Number.isInteger(qid) && QUALITY_BY_ID.has(qid)) {
        byId.set(qid, rec);
      }
    }
  }

  return DEFAULT_QUALITY_DEFINITIONS.map((def) => {
    const incoming = byId.get(def.qualityId);
    if (!incoming) return { ...def };
    const minSize = clampSizeMbPerMin(incoming.minSize, def.minSize, false) ?? def.minSize;
    const maxSize =
      incoming.maxSize === null
        ? null
        : clampSizeMbPerMin(incoming.maxSize, def.maxSize, true);
    let preferredSize =
      incoming.preferredSize === null
        ? null
        : clampSizeMbPerMin(incoming.preferredSize, def.preferredSize, true);

    if (maxSize !== null && maxSize > 0 && maxSize < minSize) {
      return {
        ...def,
        title: typeof incoming.title === 'string' && incoming.title.trim() ? incoming.title.trim() : def.title,
        minSize,
        preferredSize: preferredSize !== null ? Math.max(minSize, Math.min(maxSize, preferredSize)) : null,
        maxSize: minSize,
      };
    }

    if (preferredSize !== null) {
      if (preferredSize < minSize) preferredSize = minSize;
      if (maxSize !== null && preferredSize > maxSize) preferredSize = maxSize;
    }

    return {
      ...def,
      title: typeof incoming.title === 'string' && incoming.title.trim() ? incoming.title.trim() : def.title,
      minSize,
      preferredSize,
      maxSize,
    };
  });
}

export interface QualitySizeEvaluation {
  ok: boolean;
  mbPerMin: number | null;
  minBytes: number;
  preferredBytes: number | null;
  maxBytes: number | null;
  reasonCode?: 'below_minimum_size' | 'above_maximum_size';
  reasonMessage?: string;
}

function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes >= BYTES_PER_GIB) return `${(bytes / BYTES_PER_GIB).toFixed(2)} GiB`;
  return `${(bytes / BYTES_PER_MIB).toFixed(1)} MiB`;
}

export function evaluateQualitySizeLimit(
  def: Pick<QualityDefinition, 'minSize' | 'preferredSize' | 'maxSize'>,
  sizeBytes: number,
  runtimeMinutesPerEpisode: number,
  episodeCountInRelease = 1,
  options?: { isSpecial?: boolean }
): QualitySizeEvaluation {
  const safeEpisodes = Math.max(1, Math.floor(episodeCountInRelease || 1));
  const totalRuntime = Math.max(0, runtimeMinutesPerEpisode) * safeEpisodes;
  const minBytes = Math.round((def.minSize || 0) * BYTES_PER_MIB * totalRuntime);
  const preferredBytes =
    def.preferredSize !== null && def.preferredSize > 0
      ? Math.round(def.preferredSize * BYTES_PER_MIB * totalRuntime)
      : null;
  const maxBytes =
    def.maxSize !== null && def.maxSize > 0
      ? Math.round(def.maxSize * BYTES_PER_MIB * totalRuntime)
      : null;

  if (options?.isSpecial || !Number.isFinite(sizeBytes) || sizeBytes <= 0 || totalRuntime <= 0) {
    return {
      ok: true,
      mbPerMin: totalRuntime > 0 && sizeBytes > 0 ? sizeBytes / BYTES_PER_MIB / totalRuntime : null,
      minBytes,
      preferredBytes,
      maxBytes,
    };
  }

  const mbPerMin = sizeBytes / BYTES_PER_MIB / totalRuntime;
  const runtimeDesc =
    safeEpisodes === 1 ? `${totalRuntime} min` : `${safeEpisodes} episódios (${totalRuntime} min)`;

  if (minBytes > 0 && sizeBytes < minBytes) {
    return {
      ok: false,
      mbPerMin,
      minBytes,
      preferredBytes,
      maxBytes,
      reasonCode: 'below_minimum_size',
      reasonMessage: `${formatByteSize(sizeBytes)} está abaixo do mínimo permitido (${formatByteSize(minBytes)} para ${runtimeDesc})`,
    };
  }

  if (maxBytes !== null && sizeBytes > maxBytes) {
    return {
      ok: false,
      mbPerMin,
      minBytes,
      preferredBytes,
      maxBytes,
      reasonCode: 'above_maximum_size',
      reasonMessage: `${formatByteSize(sizeBytes)} excede o máximo permitido (${formatByteSize(maxBytes)} para ${runtimeDesc})`,
    };
  }

  return {
    ok: true,
    mbPerMin,
    minBytes,
    preferredBytes,
    maxBytes,
  };
}

export function getQualityDefinitionForId(
  definitions: readonly QualityDefinition[],
  qualityId: QualityIdValue
): QualityDefinition {
  return (
    definitions.find((d) => d.qualityId === qualityId) ??
    DEFAULT_QUALITY_DEFINITIONS.find((d) => d.qualityId === qualityId) ??
    DEFAULT_QUALITY_DEFINITIONS[0]
  );
}
