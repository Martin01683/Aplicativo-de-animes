import type {
  AudioType,
  CatalogMediaItem,
  DiscoverAudioFilter,
  ProviderAvailabilityInfo,
} from '../types.ts';

/**
 * Campos de um card do catálogo do AniList que dependem de onde o título está disponível:
 * o endereço do provedor, o selo de áudio e o selo de situação ("Indisponível", "Em breve"...).
 */
export function describeDiscoverAvailability(
  availability: ProviderAvailabilityInfo,
  audioFilter: DiscoverAudioFilter,
  anilistStatus?: string | null
): { providerUrl?: string; audioType: AudioType; statusBadge?: string } {
  const providerUrl = availability.available
    ? audioFilter === 'DUB'
      ? availability.dubUrl || availability.legUrl
      : availability.legUrl || availability.dubUrl
    : undefined;

  const audioType: AudioType = availability.available
    ? audioFilter === 'DUB' && availability.hasDub
      ? 'DUB'
      : availability.hasDub && !availability.hasLeg
        ? 'DUB'
        : availability.hasLeg
          ? 'LEG'
          : null
    : null;

  const statusBadge = availability.unreleased
    ? 'Em breve'
    : availability.unverified
      ? undefined
      : !availability.available
        ? 'Indisponível'
        : anilistStatus === 'RELEASING'
          ? 'Em exibição'
          : undefined;

  return { providerUrl, audioType, statusBadge };
}

/**
 * Atualiza um card do catálogo depois que a tela conferiu o título nos provedores: passa a abrir a
 * página do provedor quando ele foi encontrado e troca o selo "Verificando…" pelo resultado.
 */
export function applyVerifiedDiscoverAvailability(
  item: CatalogMediaItem,
  availability: ProviderAvailabilityInfo,
  audioFilter: DiscoverAudioFilter
): CatalogMediaItem {
  const settled: ProviderAvailabilityInfo = { ...availability };
  delete settled.unverified;
  delete settled.mayHaveOtherAudio;
  const fields = describeDiscoverAvailability(settled, audioFilter, item.anilistStatus);
  return {
    ...item,
    url: fields.providerUrl || item.url,
    audioType: fields.audioType,
    statusBadge: fields.statusBadge,
    sourceServerName: settled.providerNames[0] || undefined,
    providerAvailability: settled,
  };
}
