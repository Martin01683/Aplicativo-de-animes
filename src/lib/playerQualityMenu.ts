import {
  normalizeConcreteQualityLabel,
  parseResolutionHeightFromText,
  snapPixelHeightToStandard,
} from './serverQuality';
import type { StreamQuality } from './types';

export interface PlayerHlsLevelInput {
  index: number;
  height: number;
  label: string;
}

export interface PlayerQualityMenuOption {
  id: string;
  label: string;
  height: number;
  tierBadge?: string;
  isActive: boolean;
  readOnly?: boolean;
  hlsIndex?: number;
  streamIndex?: number;
}

export interface PlayerQualityMenuModel {
  isSingleQuality: boolean;
  autoOption: {
    isActive: boolean;
    resolvedLabel?: string;
  } | null;
  options: PlayerQualityMenuOption[];
}

export function formatQualityTierBadge(height: number): string | undefined {
  if (height >= 2160) return '4K';
  if (height >= 1440) return '2K';
  if (height >= 1080) return 'Full HD';
  if (height >= 720) return 'HD';
  if (height >= 360) return 'SD';
  return undefined;
}

function isGenericQualityText(label?: string | null): boolean {
  const clean = (label || '').trim();
  if (!clean) return true;
  return /^(?:auto(?:m[aá]tico)?|hls(?:\s*auto)?|original|direto|default|padr[aã]o|n[ií]vel\s*\d+)$/i.test(
    clean
  );
}

export function buildPlayerQualityMenuModel(params: {
  hlsLevels: readonly PlayerHlsLevelInput[];
  activeHlsLevel: number;
  sortedStreams: readonly StreamQuality[];
  selectedStreamIdx: number;
  useNativeVlc: boolean;
  effectiveDetectedHeight: number;
  activeQualityLabel: string;
}): PlayerQualityMenuModel {
  const {
    hlsLevels,
    activeHlsLevel,
    sortedStreams,
    selectedStreamIdx,
    useNativeVlc,
    effectiveDetectedHeight,
    activeQualityLabel,
  } = params;

  const detectedSnapped = snapPixelHeightToStandard(effectiveDetectedHeight);

  if (hlsLevels.length > 0 && !useNativeVlc) {
    if (hlsLevels.length === 1) {
      const only = hlsLevels[0];
      const height =
        snapPixelHeightToStandard(only.height) ||
        parseResolutionHeightFromText(only.label) ||
        detectedSnapped ||
        parseResolutionHeightFromText(activeQualityLabel);
      const label =
        height > 0
          ? `${height}p`
          : !isGenericQualityText(only.label)
            ? only.label
            : !isGenericQualityText(activeQualityLabel)
              ? activeQualityLabel
              : 'Padrão';

      return {
        isSingleQuality: true,
        autoOption: null,
        options: [
          {
            id: `hls-${only.index}`,
            label,
            height,
            tierBadge: formatQualityTierBadge(height),
            isActive: true,
            readOnly: true,
            hlsIndex: only.index,
          },
        ],
      };
    }

    const options: PlayerQualityMenuOption[] = [...hlsLevels]
      .map((lvl, idx) => {
        const height =
          snapPixelHeightToStandard(lvl.height) || parseResolutionHeightFromText(lvl.label);
        const label =
          height > 0
            ? `${height}p`
            : !isGenericQualityText(lvl.label)
              ? lvl.label
              : `Qualidade ${idx + 1}`;
        return {
          id: `hls-${lvl.index}`,
          label,
          height,
          tierBadge: formatQualityTierBadge(height),
          isActive: activeHlsLevel === lvl.index,
          hlsIndex: lvl.index,
        };
      })
      .sort((a, b) => b.height - a.height);

    const resolvedAutoLabel =
      detectedSnapped > 0
        ? `${detectedSnapped}p`
        : !isGenericQualityText(activeQualityLabel)
          ? activeQualityLabel
          : undefined;

    return {
      isSingleQuality: false,
      autoOption: {
        isActive: activeHlsLevel === -1,
        ...(resolvedAutoLabel ? { resolvedLabel: resolvedAutoLabel } : {}),
      },
      options,
    };
  }

  if (sortedStreams.length <= 1) {
    const onlyStream = sortedStreams[0];
    const height =
      snapPixelHeightToStandard(onlyStream?.height) ||
      parseResolutionHeightFromText(onlyStream?.label) ||
      parseResolutionHeightFromText(onlyStream?.url) ||
      detectedSnapped ||
      parseResolutionHeightFromText(activeQualityLabel);
    const normalized = normalizeConcreteQualityLabel(
      height,
      onlyStream?.label,
      onlyStream?.format
    );
    const label =
      height > 0
        ? `${height}p`
        : normalized.label && !isGenericQualityText(normalized.label)
          ? normalized.label
          : !isGenericQualityText(activeQualityLabel)
            ? activeQualityLabel
            : 'Padrão';

    return {
      isSingleQuality: true,
      autoOption: null,
      options: [
        {
          id: onlyStream?.url || 'single-stream',
          label,
          height,
          tierBadge: formatQualityTierBadge(height),
          isActive: true,
          readOnly: true,
          streamIndex: 0,
        },
      ],
    };
  }

  const options: PlayerQualityMenuOption[] = sortedStreams.map((stream, idx) => {
    const height =
      snapPixelHeightToStandard(stream.height) ||
      parseResolutionHeightFromText(stream.label) ||
      parseResolutionHeightFromText(stream.url);
    const normalized = normalizeConcreteQualityLabel(height, stream.label, stream.format);
    const label =
      height > 0
        ? `${height}p`
        : normalized.label || stream.label?.trim() || `Qualidade ${idx + 1}`;
    return {
      id: `${stream.url}::${idx}`,
      label,
      height,
      tierBadge: formatQualityTierBadge(height),
      isActive: selectedStreamIdx === idx,
      streamIndex: idx,
    };
  });

  return {
    isSingleQuality: false,
    autoOption: null,
    options,
  };
}
