export type AudioType = 'DUB' | 'LEG' | null;
export type MediaKind = 'episode' | 'anime' | 'series' | 'movie';
export type CatalogSourceId = 'thetvdb' | 'livechart' | 'anilist' | 'server';
export type LiveChartScheduleMode = 'streams' | 'dub' | 'jp';
/** Which dub language the calendar's DUB tag and "Com Dub" filter mean ('any' = any language). */
export type CalendarDubLanguage = 'pt-br' | 'en' | 'es-419' | 'any';
export type CalendarLayout = 'grid' | 'timeline';

export type AniListSortOption =
  | 'TRENDING_DESC'
  | 'POPULARITY_DESC'
  | 'SCORE_DESC'
  | 'FAVOURITES_DESC'
  | 'START_DATE_DESC';

export type AniListSeason = 'WINTER' | 'SPRING' | 'SUMMER' | 'FALL';
export type AniListFormat = 'TV' | 'MOVIE' | 'OVA' | 'ONA' | 'SPECIAL';
export type AniListStatus = 'RELEASING' | 'FINISHED' | 'NOT_YET_RELEASED';
export type AniListCountry = 'JP' | 'CN' | 'KR';
export type DiscoverAudioFilter = 'ALL' | 'DUB' | 'LEG';

export interface ProviderAvailabilityInfo {
  available: boolean;
  hasLeg: boolean;
  hasDub: boolean;
  legUrl?: string;
  dubUrl?: string;
  providerNames: string[];
  matchedTitle?: string;
  unreleased?: boolean;
  /** Ainda não conferido nos provedores; a tela do catálogo confere e atualiza o card. */
  unverified?: boolean;
  /** As páginas são de outra temporada, porque a lista não conhece a do próprio título. */
  isOfOtherSeason?: boolean;
  /** Encontrado em um provedor, sem perguntar ao outro se ele tem o áudio que falta. */
  mayHaveOtherAudio?: boolean;
}

export interface AniListDiscoverFilters {
  sort?: AniListSortOption;
  genre?: string;
  genres?: string[];
  excludeGenres?: string[];
  tag?: string;
  tags?: string[];
  excludeTags?: string[];
  minimumTagRank?: number;
  tagMinRanks?: Record<string, number>;
  excludeTagMinRanks?: Record<string, number>;
  season?: AniListSeason | '';
  year?: string;
  format?: AniListFormat | '';
  status?: AniListStatus | '';
  country?: AniListCountry | '';
  audio?: DiscoverAudioFilter;
  onlyAvailable?: boolean;
  search?: string;
  page?: number;
}

export interface AniListTagItem {
  name: string;
  label: string;
  category: string;
  description?: string;
}

export interface DiscoverTaxonomyResponse {
  genres: Array<{ value: string; label: string }>;
  tags: AniListTagItem[];
  sourceMode: 'live' | 'fallback';
  fetchedAt: string;
}

export type CatalogArchiveCategory =
  | 'animes'
  | 'movies'
  | 'series'
  | 'dublado'
  | 'legendado'
  | 'donghua'
  | 'cartoon'
  | 'live-action';

export type StreamFormat = 'hls' | 'mp4' | 'unknown';
export type VlcPlatform = 'windows' | 'mac' | 'linux';

export interface ExternalMediaIds {
  tvdbId?: number;
  tvdbSlug?: string;
  livechartId?: number;
  imdbId?: string;
  tmdbId?: number;
  malId?: number;
  aniListId?: number;
}

export interface CatalogSourceCredentials {
  tvdbApiKey?: string;
  tvdbPin?: string;
}

export type CatalogMetadataFieldRuleId =
  | 'title'
  | 'synopsis'
  | 'artwork'
  | 'seasonsAndEpisodes'
  | 'details'
  | 'specials'
  | 'episodeTitles';

export type CatalogMetadataSourceId =
  | 'thetvdb'
  | 'anilist'
  | 'myanimelist'
  | 'livechart'
  | 'providers';

export type CatalogMetadataServiceId = Exclude<CatalogMetadataSourceId, 'providers'>;

export interface CatalogPreferences {
  metadataPriorities?: Partial<
    Record<
      'generalInfo' | 'genres' | 'ratings' | 'tags' | 'calendar',
      CatalogMetadataSourceId[]
    >
  >;
  metadataDisabledCapabilities?: Partial<
    Record<
      CatalogMetadataSourceId,
      Array<'generalInfo' | 'genres' | 'ratings' | 'tags' | 'calendar'>
    >
  >;
  metadataGlobalDisabledSources?: CatalogMetadataServiceId[];
  metadataFieldRules?: Partial<
    Record<
      CatalogMetadataFieldRuleId,
      {
        order: CatalogMetadataSourceId[];
        disabledSources?: CatalogMetadataServiceId[];
      }
    >
  >;
}

export interface ScheduleNotice {
  message: string;
  originalMessage?: string;
  timestampSec?: number;
  sentiment?: 'negative' | 'neutral' | 'positive';
  translationSource?: 'deepl' | 'google' | 'original';
  sourceUrl?: string;
  /** Whose schedule the notice and its times are about ("TV (JP)", "Crunchyroll"). */
  serviceName?: string;
  /** Episode the notice is about, as LiveChart counts it ("EP 13"). */
  episodeLabel?: string;
  /** When that episode airs (Unix s): after `timestampSec` when the notice put it off. */
  episodeAiringAt?: number;
}

/** A LiveChart scheduling note of one day of the calendar ("Sem episódio", "Programa especial"). */
export interface CalendarDayNotice extends ScheduleNotice {
  livechartId: number;
  /** Anime the notice is about, as LiveChart names it. */
  title: string;
  /** Its romanized title, the one on the calendar's cards. */
  romanizedTitle?: string;
  /** Opens the anime in the app. */
  url: string;
  hasDub: boolean;
  hasSub: boolean;
  isJapaneseBroadcast: boolean;
}

export interface ScheduleReleaseInfo {
  livechartId: number;
  /** LiveChart release schedule the card shows (`/anime/<livechartId>/schedules/<scheduleId>`). */
  scheduleId?: number;
  releaseLabel: string;
  hasDub: boolean;
  hasSub: boolean;
  isJapaneseBroadcast: boolean;
  serviceName?: string;
  serviceUrl?: string;
  totalEpisodes?: number;
  englishTitle?: string;
  nativeTitle?: string;
  format?: string;
  scheduleNotice?: ScheduleNotice;
}

export interface CatalogMediaItem {
  id: string;
  title: string;
  episodeLabel?: string;
  uncensored?: boolean;
  url: string;
  kind: MediaKind;
  poster: string;
  audioType: AudioType;
  quality?: string;
  rating?: string;
  year?: string;
  isHiatus?: boolean;
  statusBadge?: string;
  catalogSource?: CatalogSourceId;
  sourceServerName?: string;
  externalIds?: ExternalMediaIds;
  mediaFormat?: string;
  synopsis?: string;
  genres?: string[];
  airingAt?: number;
  scheduleMeta?: ScheduleReleaseInfo;
  englishTitle?: string;
  alternativeTitles?: string[];
  anilistStatus?: AniListStatus;
  episodesCount?: number;
  providerAvailability?: ProviderAvailabilityInfo;
  providerTitle?: string;
  providerPoster?: string;
  /** The image of the next source, for when `poster` does not load. */
  fallbackPoster?: string;
  metadataPriorityKey?: string;
  /** Only when TheTVDB says what the seasons are ("Metadados e Prioridades"). */
  work?: SearchResultWork;
  /** In the A–Z index, the name that the sites have, when the title begins with another letter. */
  indexedAs?: string;
}

export interface DiscoverCatalogResponse {
  items: CatalogMediaItem[];
  currentPage: number;
  nextAniListPage: number | null;
  hasNextPage: boolean;
  totalAniListItems?: number;
  indexedTitlesCount: number;
  indexSourceMode: 'live' | 'cache' | 'passive';
  onlyAvailable: boolean;
  fetchedAt: string;
}

export interface CalendarDaySection {
  id: string;
  label: string;
  dateIso?: string;
  dateLabel?: string;
  isToday: boolean;
  items: CatalogMediaItem[];
  notices?: CalendarDayNotice[];
}

export interface WeeklyCalendarResponse {
  days: CalendarDaySection[];
  sourceMode: 'live' | 'snapshot';
  scheduleMode?: LiveChartScheduleMode;
  /** Dub language the DUB tags were checked against (absent: not checked, any language). */
  dubLanguage?: CalendarDubLanguage;
  /**
   * A LiveChart page this calendar needed failed to load, so some DUB tags (or, in Dublados,
   * Streaming cards) are missing: worth asking again soon rather than keeping it.
   */
  dubCheckIncomplete?: boolean;
  fetchedAt: string;
  catalogSources?: CatalogSourceId[];
}

export interface GlossaryResponse {
  term: string;
  type: string;
  items: CatalogMediaItem[];
  currentPage: number;
  totalPages: number;
  sourceMode: 'live' | 'fallback';
}

export interface CatalogFilterOption {
  label: string;
  slug: string;
  url: string;
}

export interface CatalogFilters {
  genres: CatalogFilterOption[];
  years: CatalogFilterOption[];
  types: CatalogFilterOption[];
}

export interface SliderMovieItem {
  id: string;
  title: string;
  url: string;
  backdrop: string;
  /** The image of the next source, for when `backdrop` does not load. */
  fallbackBackdrop?: string;
  year?: string;
  kind?: MediaKind;
  rating?: string;
  catalogSource?: CatalogSourceId;
  externalIds?: ExternalMediaIds;
}

export interface HomeCatalog {
  calendar: CatalogMediaItem[];
  releases: CatalogMediaItem[];
  animes: CatalogMediaItem[];
  movies: CatalogMediaItem[];
  series?: CatalogMediaItem[];
  sourcesUsed?: CatalogSourceId[];
  sourceMode: 'live' | 'snapshot';
  fetchedAt: string;
}

export interface PaginatedCatalogResponse {
  items: CatalogMediaItem[];
  featured?: CatalogMediaItem[];
  sliderMovies?: SliderMovieItem[];
  filters?: CatalogFilters;
  currentPage: number;
  totalPages: number;
  catalogSource?: CatalogSourceId | 'all';
  sourceMode?: 'live' | 'snapshot';
}

/**
 * The work on TheTVDB that a search result belongs to. Sites and AniList give every season a page or
 * an entry of its own, TheTVDB keeps them together in one series.
 */
export interface SearchResultWork {
  /** `anime:424536` or `movie:8904`. */
  key: string;
  /** The name of the whole work. */
  title: string;
  /** The season, and the part of it, that the result is about. */
  season?: number;
  part?: number;
  /** An OVA, a special or a short of the series, not one of its seasons. */
  isExtra?: boolean;
}

export interface SearchResultItem {
  id: string;
  title: string;
  url: string;
  kind: MediaKind;
  poster: string;
  year?: string;
  rating?: string;
  excerpt?: string;
  audioType: AudioType;
  statusBadge?: string;
  catalogSource?: CatalogSourceId;
  sourceServerName?: string;
  externalIds?: ExternalMediaIds;
  mediaFormat?: string;
  englishTitle?: string;
  alternativeTitles?: string[];
  genres?: string[];
  anilistStatus?: AniListStatus;
  episodesCount?: number;
  providerAvailability?: ProviderAvailabilityInfo;
  /** Only when TheTVDB says what the seasons are ("Metadados e Prioridades"). */
  work?: SearchResultWork;
}

export interface SearchSuggestResponse {
  query: string;
  results: SearchResultItem[];
  sourceMode: 'live' | 'fallback';
}

export interface PaginatedSearchResponse {
  query: string;
  results: SearchResultItem[];
  currentPage: number;
  totalPages: number;
  onlyAvailable?: boolean;
  hasNextPage?: boolean;
  nextPage?: number | null;
  sourceMode: 'live' | 'snapshot';
}

export interface AnimeEpisodeLink {
  numberLabel: string;
  episodeNumber: number | null;
  seasonNumber?: number;
  seasonLabel?: string;
  absoluteNumber?: number;
  sceneSeasonNumber?: number;
  sceneEpisodeNumber?: number;
  sceneAbsoluteEpisodeNumber?: number;
  finaleType?: 'season' | 'series' | 'midseason';
  title: string;
  url: string;
  catalogUrl?: string;
  audioType?: AudioType;
  date?: string;
  thumb?: string;
  fallbackThumb?: string;
  overview?: string;
  durationMinutes?: number;
  rating?: string;
  availableOnServer?: boolean;
  airingAt?: number;
  hasExactAiringTime?: boolean;
  tvdbEpisodeId?: number;
  uncensored?: boolean;
  titleLocalized?: boolean;
  overviewLocalized?: boolean;
}

export interface AnimeAudioTrackData {
  audioType: 'DUB' | 'LEG';
  episodes: AnimeEpisodeLink[];
  playableCount: number;
  sourceUrl?: string;
}

export interface ExternalDatabaseLinkItem {
  source: CatalogSourceId | 'myanimelist';
  label: string;
  url: string;
}

export type MediaRatingSource = 'myanimelist' | 'anilist' | 'provider' | 'thetvdb';

export type MediaGenresSource = 'anilist' | 'thetvdb' | 'myanimelist' | 'provider';

export interface AnimeMediaTag {
  name: string;
  label: string;
  description?: string;
  category?: string;
  rank?: number;
  isSpoiler: boolean;
}

export interface AnimeDetails {
  title: string;
  alternativeTitle?: string;
  alternativeTitles?: string[];
  originalTitle?: string;
  url: string;
  kind?: MediaKind;
  catalogSource?: CatalogSourceId;
  sourceServerName?: string;
  externalIds?: ExternalMediaIds;
  enrichmentSources?: Array<CatalogSourceId | 'myanimelist' | 'providers'>;
  externalLinks?: ExternalDatabaseLinkItem[];
  poster: string;
  fallbackPoster?: string;
  backdrop: string;
  fallbackBackdrop?: string;
  synopsis: string;
  synopsisSource?: EpisodeSynopsisSource;
  synopsisLanguage?: 'pt-BR' | 'en';
  year?: string;
  rating?: string;
  ratingSource?: MediaRatingSource;
  tmdbRating?: string;
  tmdbVotes?: string;
  firstAirDate?: string;
  lastAirDate?: string;
  seasonsCount?: string;
  episodesTotalCount?: string;
  averageDuration?: string;
  status?: string;
  contentRating?: string;
  airsTime?: string;
  seasonNames?: Record<number, string>;
  studio?: string;
  network?: string;
  originalCountry?: string;
  originalLanguage?: string;
  myAnimeListUrl?: string;
  /** What the site calls it: "TV", "OVA", "Especial"… */
  siteKind?: string;
  allSeasonsUrl?: string;
  genres: string[];
  genresSource?: MediaGenresSource;
  mediaTags?: AnimeMediaTag[];
  audioType: AudioType;
  episodes: AnimeEpisodeLink[];
  audioTracks?: Partial<Record<'DUB' | 'LEG', AnimeAudioTrackData>>;
  relations?: CatalogMediaItem[];
  scheduleNotices?: ScheduleNotice[];
  /** The official list of episodes could not be had for the moment, so the seasons may be wrong. */
  officialEpisodesFailed?: boolean;
  /** When it was had, if it is not the one of now, which could not be had. */
  officialEpisodesSavedAt?: number;
}

export type MediaDetails = AnimeDetails;

export type PlayerProviderKind =
  | 'kojima'
  | 'zuplay'
  | 'vidstreaming'
  | 'playerjs'
  | 'hinatasoul'
  | 'abyss'
  | 'blogger'
  | 'direct'
  | 'torrent'
  | 'other';

export interface AudioTrackOption {
  id: string;
  label: string;
  language?: string;
  codec?: string;
  channels?: string;
  /** The name the file gives it. */
  title?: string;
  isDefault?: boolean;
}

export interface TorrentServerMeta {
  infoHash?: string;
  magnetUri?: string;
  torrentUrl?: string;
  seeders?: number;
  leechers?: number;
  sizeBytes?: number;
  sizeLabel?: string;
  resolution?: string;
  container?: string;
  releaseGroup?: string;
  releaseTitle?: string;
  videoCodec?: 'HEVC' | 'H.264' | 'AV1' | 'VP9';
  bitDepth?: '10bit';
  revisionTag?: string;
  customFormatScore?: number;
  matchedFormatNames?: string[];
  qualityId?: number;
  qualityLabel?: string;
  meetsCutoff?: boolean;
  isSeasonPack?: boolean;
  indexerId?: string;
  indexerName?: string;
  profileId?: string;
  profileName?: string;
}

export interface OfflineServerMeta {
  sizeBytes?: number;
  formatLabel?: string;
  originProviderName?: string;
  originServerName?: string;
  subtitleSummary?: string;
  savedAt?: number;
}

export interface PlayerOption {
  nume: string;
  label: string;
  embedUrl: string;
  providerKind: PlayerProviderKind;
  sourceId?: string;
  sourceName?: string;
  sourceKind?: string;
  audioType?: AudioType;
  isMultiAudio?: boolean;
  audioTracks?: AudioTrackOption[];
  torrentMeta?: TorrentServerMeta;
  offlineMeta?: OfflineServerMeta;
  matchedPageUrl?: string;
  directStreamUrl?: string;
  directFormat?: StreamFormat;
  directReferer?: string;
  directSubtitles?: SubtitleTrack[];
  qualityLabel?: string;
  unavailable?: boolean;
  unavailableReason?: string;
  /** O episódio do provedor que deu este servidor é a versão sem censura. */
  uncensored?: boolean;
}

export interface StreamQuality {
  label: string;
  height: number;
  url: string;
  format: StreamFormat;
  /** The file it comes from, as shown to the person ("MKV"), when it is not what `format` says. */
  container?: string;
}

export interface SubtitleTrack {
  label: string;
  url: string;
  isDefault: boolean;
  language?: string;
  format?: string;
  kind?: 'full' | 'signs' | 'sdh';
  /** The name the file gives it. */
  title?: string;
}

export interface ResolvedEmbed {
  embedUrl: string;
  provider: string;
  status: 'resolved' | 'embed-only' | 'error';
  streams: StreamQuality[];
  subtitles: SubtitleTrack[];
  audioTracks?: AudioTrackOption[];
  /** Known beforehand: a video converted while it plays does not say how long it is. */
  durationSec?: number;
  poster?: string;
  referer: string;
  preferDirect?: boolean;
  errorMessage?: string;
}

export interface EpisodeSourceReportSummary {
  sourceId: string;
  sourceName: string;
  sourceKind: string;
  status: 'found' | 'not-found' | 'error' | 'skipped';
  optionsCount: number;
  matchedTitle?: string;
  matchedUrl?: string;
  errorMessage?: string;
  durationMs: number;
}

export interface EpisodeDetails {
  title: string;
  seriesTitle: string;
  seriesUrl?: string;
  url: string;
  episodeLabel?: string;
  mediaType?: 'anime' | 'series' | 'movie';
  seasonNumber?: number;
  episodeNumber?: number;
  originalTitle?: string;
  alternativeTitles?: string[];
  year?: string;
  catalogSource?: CatalogSourceId;
  externalIds?: ExternalMediaIds;
  poster: string;
  backdrop: string;
  synopsis: string;
  synopsisSource?: EpisodeSynopsisSource;
  synopsisLanguage?: 'pt-BR' | 'en';
  genres: string[];
  genresSource?: MediaGenresSource;
  mediaTags?: AnimeMediaTag[];
  prevUrl?: string;
  nextUrl?: string;
  options: PlayerOption[];
  sourceReports?: EpisodeSourceReportSummary[];
  isMovie: boolean;
  /** The catalogs had not answered yet about this film: its page has the rest. */
  isFilmPagePending?: boolean;
  sourceMode?: 'live' | 'snapshot';
}

export type EpisodeSynopsisSource =
  | 'thetvdb-pt-br'
  | 'thetvdb-deepl'
  | 'thetvdb-google-translate'
  | 'thetvdb-en'
  | 'anilist-deepl'
  | 'anilist-google-translate'
  | 'anilist-en'
  | 'myanimelist-deepl'
  | 'myanimelist-google-translate'
  | 'myanimelist-en'
  | 'provider';

export interface EpisodeSynopsisResult {
  synopsis: string;
  language: 'pt-BR' | 'en';
  source: EpisodeSynopsisSource;
  episodeTitle?: string;
  episodeImage?: string;
  tvdbEpisodeId?: number;
  tvdbSeriesId?: number;
}

export interface AnimeSynopsisResult {
  synopsis: string;
  language: 'pt-BR' | 'en';
  source: EpisodeSynopsisSource;
  poster?: string;
  backdrop?: string;
  tvdbId?: number;
  tvdbSlug?: string;
}

export interface VlcPlaylistEntry {
  title: string;
  streamUrl: string;
  referer?: string;
  userAgent?: string;
  subtitleUrl?: string;
  durationSeconds?: number;
}

export interface WatchHistoryEntry {
  url: string;
  title: string;
  seriesTitle?: string;
  seriesUrl?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  poster: string;
  kind: MediaKind;
  watchedAt: string;
  preferredServer?: string;
  positionSec?: number;
  durationSec?: number;
  completed?: boolean;
}

export interface FavoriteAlertEntry {
  id: string;
  animeUrl: string;
  animeTitle: string;
  episodeTitle: string;
  episodeLabel: string;
  episodeUrl: string;
  seasonNumber?: number;
  poster: string;
  detectedAt: string;
  read: boolean;
  audioType?: AudioType;
  sourceServerName?: string;
  alertKind?: 'episode' | 'available';
  targetKind?: MediaKind;
}

export interface FavoriteEpisodeBaseline {
  lastEpisodeUrl: string;
  lastEpisodeNumber: number | null;
  lastSeasonNumber?: number;
  lastEpisodeLabel?: string;
  lastEpisodeTitle?: string;
  poster?: string;
  audioType?: AudioType;
  sourceServerName?: string;
  totalEpisodesCount?: number;
  lastDetectedNewEpisodeAt?: string;
  awaitingAvailability?: boolean;
  updatedAt: string;
}

export type FavoriteBaselineMap = Record<string, FavoriteEpisodeBaseline>;

export interface FavoriteLatestInfo {
  episodeUrl: string;
  episodeTitle: string;
  episodeLabel: string;
  episodeNumber: number | null;
  seasonNumber?: number;
  poster?: string;
  audioType?: AudioType;
  sourceServerName?: string;
  totalEpisodesCount?: number;
  isMovie?: boolean;
  resolvedAnimeUrl?: string;
  recentEpisodes?: Array<{
    episodeUrl: string;
    episodeTitle: string;
    episodeLabel: string;
    episodeNumber: number | null;
    seasonNumber?: number;
    poster?: string;
    audioType?: AudioType;
    sourceServerName?: string;
  }>;
}
